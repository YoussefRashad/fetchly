import { lookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, SocketAddress } from 'node:net';

const deniedV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) deniedV4.addSubnet(network, prefix);
deniedV4.addAddress('168.63.129.16'); // Azure platform virtual address

// Restrict IPv6 to global unicast. This also excludes mapped addresses and NAT64 prefixes.
const unicast = new BlockList();
unicast.addSubnet('2000::', 3, 'ipv6');
const deniedV6 = new BlockList();
for (const [network, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['2620:4f:8000::', 48], ['3fff::', 20],
] as const) deniedV6.addSubnet(network, prefix, 'ipv6');

/** A globally reachable unicast address. */
export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !deniedV4.check(address);
  return isIP(address) === 6 && !address.includes('%') &&
    unicast.check(address, 'ipv6') && !deniedV6.check(address, 'ipv6');
}

const refused = () => new Error('Public request unavailable');
const hostname = (url: URL) => url.hostname.replace(/^\[|\]$/gu, '');

/** Canonicalize using the same URL parser before any network operation. */
export function publicUrl(raw: string, base?: string): URL {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 8192 ||
      /[\\\p{Cc}\p{Cf}]/u.test(raw) || /^(?:https?:)?\/\/[^/?#]*@/iu.test(raw.trim())) throw refused();
  let url: URL;
  try { url = new URL(raw, base); } catch { throw refused(); }
  if (!['https:', 'http:'].includes(url.protocol) || url.port || url.username || url.password ||
      url.href.length > 8192) throw refused();
  url.hash = '';
  const host = hostname(url);
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw refused();
  } else if (!host.includes('.') || host.length > 253 ||
      host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label)) ||
      /\.(?:local|localhost|internal|arpa|onion|lan|localdomain|home|corp|invalid|test|example)$/u.test(host)) {
    throw refused();
  }
  return url;
}

/** Do not let a slow platform lookup keep a cancelled request alive. Never cache DNS approvals. */
export async function publicAddress(url: URL, signal: AbortSignal): Promise<string> {
  const host = hostname(url);
  if (signal.aborted) throw refused();
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw refused();
    return host;
  }
  let cancel!: () => void;
  const aborted = new Promise<never>((_, reject) => { cancel = () => reject(refused()); });
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const answers = await Promise.race([lookup(host + '.', { all: true }), aborted]);
    if (!answers.length || answers.some(a => !isPublicAddress(a.address))) throw refused();
    // Prefer IPv4 on machines with partial IPv6 connectivity.
    return (answers.find(a => isIP(a.address) === 4) ?? answers[0]!).address;
  } catch {
    throw refused();
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

interface PublicGetOptions {
  signal: AbortSignal;
  range?: string;
  ifRange?: string;
  noRedirects?: boolean;
  /** Total budget through the final response headers. Body reads use the caller's signal. */
  timeoutMs?: number;
}

function getPinned(url: URL, address: string, options: PublicGetOptions, deadline: AbortSignal): Promise<IncomingMessage> {
  const secure = url.protocol === 'https:';
  const request = secure ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    if (deadline.aborted) return reject(refused());
    // Use a fresh direct socket to the verified numeric IP, with no second hostname lookup.
    const req = request({
      protocol: url.protocol, hostname: address, agent: false, path: url.pathname + url.search,
      servername: secure && !isIP(hostname(url)) ? url.hostname : undefined,
      signal: options.signal, maxHeaderSize: 16 * 1024,
      headers: {
        'Host': url.host, 'Accept-Encoding': 'identity', 'Connection': 'close',
        ...(options.range ? { Range: options.range } : {}),
        ...(options.ifRange ? { 'If-Range': options.ifRange } : {}),
      },
    }, response => {
      deadline.removeEventListener('abort', fail);
      // An abort can arrive before the consumer attaches its stream listeners.
      response.on('error', () => {});
      resolve(response);
    });
    function fail() {
      deadline.removeEventListener('abort', fail);
      req.destroy();
      reject(refused());
    }
    deadline.addEventListener('abort', fail, { once: true });
    req.once('error', fail);
    req.once('upgrade', (_, socket) => { socket.destroy(); fail(); });
    req.once('socket', socket => {
      socket.once(secure ? 'secureConnect' : 'connect', () => {
        const peer = socket.remoteAddress;
        if (deadline.aborted || !peer || !isPublicAddress(peer)) return fail();
        const family = isIP(address) === 4 ? 'ipv4' : 'ipv6';
        if (isIP(peer) !== isIP(address) || new SocketAddress({ address, family }).address !==
            new SocketAddress({ address: peer, family }).address) return fail();
        req.end();
      });
    });
  });
}

/** Caller verifies status, type and byte budget, then consumes or destroys the final stream. */
export async function publicGet(raw: string, options: PublicGetOptions): Promise<{ response: IncomingMessage; url: string }> {
  const deadline = AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 15_000)]);
  let url = publicUrl(raw);
  try {
    for (let redirects = 0; redirects <= 3; redirects++) {
      const address = await publicAddress(url, deadline);
      const response = await getPinned(url, address, options, deadline);
      const encoding = response.headers['content-encoding'];
      if (encoding && encoding.toLowerCase() !== 'identity') {
        response.destroy();
        throw refused();
      }
      if (![301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) return { response, url: url.href };
      response.destroy();
      const location = response.headers.location;
      if (!location || options.noRedirects) throw refused();
      const next = publicUrl(location, url.href);
      if (url.protocol === 'https:' && next.protocol !== 'https:') throw refused();
      url = next;
    }
  } catch {
    // URL, response headers, socket errors and platform DNS messages are private.
  }
  throw refused();
}
