/**
 * The network rules of a browser hand-off: which hosts it may reach, and the one-hop request the plain-file probe uses
 * (probe.ts). A page chooses a hand-off's addresses, so each one is checked before anything is sent to it. Pasted links
 * do not come here: the user typed those. No Electron import; nothing is logged.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { networkInterfaces } from 'node:os';
import { hostAllowed, isInternalAddress, isInternalHost } from './fallback';
import { isPublicAddress } from './publicHttp';

/** The longest `mayStart` waits for DNS (ms). */
const LOOKUP_MS = 5_000;
/** The ports the Fetch standard blocks, below its 10080 (mail, shells, X11 and the like). */
const BLOCKED_PORTS: ReadonlySet<number> = new Set([
  0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111,
  113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548,
  554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665,
  6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

/** VPN and proxy tunnels answer every name with an address in this range and resolve the real one themselves. */
const tunnel = new BlockList();
tunnel.addSubnet('198.18.0.0', 15);
/** NAT64: the last 32 bits are the IPv4 address that is really reached. */
const nat64 = new BlockList();
nat64.addSubnet('64:ff9b::', 96, 'ipv6');

/** The IPv4 address inside a NAT64 one. */
function embeddedV4(address: string): string {
  // The URL parser writes the last 32 bits as at most two hex groups after `64:ff9b::`.
  const groups = new URL(`http://[${address}]/`).hostname.slice('[64:ff9b::'.length, -1).split(':');
  const low = parseInt(groups.pop() || '0', 16);
  const high = parseInt(groups.pop() || '0', 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

/** Private IPv6. A tunnel may add an invented one of these beside its 198.18 answer. */
const uniqueLocal = new BlockList();
uniqueLocal.addSubnet('fc00::', 7, 'ipv6');

/**
 * Whether the address is this PC's own, or shares an IPv6 network with it. Such an address can be a public one, yet no
 * router stands between it and this PC.
 */
function onThisNetwork(address: string): boolean {
  const own = new BlockList();
  for (const { address: mine, family, cidr } of Object.values(networkInterfaces()).flatMap((list) => list ?? [])) {
    const prefix = Number(cidr?.split('/')[1]);
    if (family === 'IPv4') own.addAddress(mine);
    else own.addSubnet(mine, prefix >= 48 && prefix <= 128 ? prefix : 128, 'ipv6');
  }
  return own.check(address, isIP(address) === 4 ? 'ipv4' : 'ipv6');
}

const isTunnel = (address: string): boolean => isIP(address) === 4 && tunnel.check(address);

/** A DNS answer a public name may have. Literal addresses in a URL never get the tunnel and NAT64 exceptions. */
function publicAnswer(address: string): boolean {
  if (isTunnel(address)) return true;
  if (isIP(address) === 6 && !address.includes('%') && nat64.check(address, 'ipv6')) return isPublicAddress(embeddedV4(address));
  return isPublicAddress(address);
}

export interface HopRequest {
  headers: Record<string, string>;
  signal: AbortSignal;
  /** On performance.now()'s clock: no lookup starts and no request is sent from then on, also when the signal's timer runs late. */
  deadlineAt: number;
  /** Refuse the hop unless its host is public. */
  publicOnly: boolean;
}

/**
 * One answer's status and headers; its body is already dropped. `internal`: only this PC or its network can have this
 * host, so the next hop may be internal too.
 */
export interface Hop {
  status: number;
  headers: Headers;
  internal: boolean;
}

export interface HandoffHttp {
  /**
   * Whether a tool may be started on this link: false when its host is refused, or when DNS says it is not public. A
   * failed or slow lookup gives true: behind a system proxy the tool may work without local DNS, and it reports its own
   * errors. An answer that beats a late timer still counts: it can only turn that true into a refusal.
   */
  mayStart(url: string, signal: AbortSignal | undefined): Promise<boolean>;
  /** One GET, no redirect followed. Rejects when refused and when the connection ends unanswered; the caller's signal ends a silent one. */
  request(url: string, options: HopRequest): Promise<Hop>;
}

export interface HandoffHttpDeps {
  lookup(host: string): Promise<{ address: string; family: number }[]>;
  isPublic(address: string): boolean;
  isInternal(address: string): boolean;
  /** The longest `mayStart` waits for DNS (ms). */
  lookupMs: number;
}

const refused = (): Error => new Error('Hand-off request refused');

/** Rejects as soon as the signal aborts; the work itself may go on unseen. */
async function abortable<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw refused();
  let cancel!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(refused());
  });
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await Promise.race([work(), aborted]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function headersOf(response: IncomingMessage): Headers {
  const headers = new Headers();
  for (let i = 0; i + 1 < response.rawHeaders.length; i += 2) {
    try {
      headers.append(response.rawHeaders[i]!, response.rawHeaders[i + 1]!);
    } catch {
      // A header fetch could not represent is treated as absent.
    }
  }
  return headers;
}

export function createHandoffHttp(deps: HandoffHttpDeps = {
  lookup: (host) => dnsLookup(host, { all: true }),
  isPublic: (address) => publicAnswer(address) && !onThisNetwork(address),
  isInternal: (address) => isInternalAddress(address) || onThisNetwork(address),
  lookupMs: LOOKUP_MS,
}): HandoffHttp {
  type Addresses = Awaited<ReturnType<HandoffHttpDeps['lookup']>>;

  /**
   * Resolves a URL's host once. `addresses`: where a socket may connect. `open`: every address is public. `internal`:
   * see Hop; mixed answers are neither, so a public server cannot add one private answer to pass for an internal one.
   */
  async function judge(raw: string, signal: AbortSignal): Promise<{ addresses: Addresses; open: boolean; internal: boolean }> {
    const url = new URL(raw);
    const host = url.hostname.replace(/^\[|\]$/gu, '');
    const family = isIP(host);
    const found = family === 0 ? await abortable(() => deps.lookup(host), signal) : [{ address: host, family }];
    if (hostAllowed(raw) === null) return { addresses: found, open: false, internal: isInternalHost(url) };
    const usable = found.filter((a) => deps.isPublic(a.address));
    if (usable.length === 0) return { addresses: found, open: false, internal: found.every((a) => deps.isInternal(a.address)) };
    // Beside a tunnel's answer, its invented private IPv6 one is only dropped. Any other private answer closes the host.
    const tolerated = (address: string): boolean => isTunnel(address) || (isIP(address) === 6 && uniqueLocal.check(address, 'ipv6'));
    const viaTunnel = found.some((a) => isTunnel(a.address));
    const open = found.every((a) => usable.includes(a) || (viaTunnel && tolerated(a.address)));
    return { addresses: usable, open, internal: false };
  }

  return {
    async mayStart(raw, signal) {
      if (hostAllowed(raw) === null) return false;
      try {
        return (await judge(raw, AbortSignal.any([AbortSignal.timeout(deps.lookupMs), ...(signal ? [signal] : [])]))).open;
      } catch {
        return true;
      }
    },

    async request(raw, { headers, signal, deadlineAt, publicOnly }) {
      const url = new URL(raw);
      const late = (): boolean => performance.now() >= deadlineAt;
      if (late()) throw refused();
      if (publicOnly && hostAllowed(raw) === null) throw refused();
      if (BLOCKED_PORTS.has(Number(url.port || -1))) throw refused();
      const { addresses, open, internal } = await judge(raw, signal);
      if (addresses.length === 0 || (publicOnly && !open) || late()) throw refused();
      // The socket can only use the addresses judged above: the name is not looked up again.
      const pinned: LookupFunction = (_host, options, done) => {
        if (options.all) done(null, addresses);
        else done(null, addresses[0]!.address, addresses[0]!.family);
      };
      return new Promise<Hop>((resolve, reject) => {
        const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
        const req = send(url, {
          agent: false,
          lookup: pinned,
          signal,
          headers: { 'Accept': '*/*', 'Accept-Encoding': 'identity', 'User-Agent': 'node', ...headers },
        });
        const fail = (): void => {
          req.destroy();
          reject(refused());
        };
        req.once('response', (response) => {
          response.on('error', () => undefined);
          resolve({ status: response.statusCode ?? 0, headers: headersOf(response), internal });
          // Only the headers are needed; do not pull a whole file from a server that ignored the range.
          response.destroy();
        });
        req.on('error', fail);
        // The request goes out only on a ready connection, so that a slow one cannot send it after the deadline.
        req.once('socket', (socket) => {
          socket.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
            if (late()) fail();
            else req.end();
          });
        });
        // A 101 answer gives neither a response nor an error, and must still settle the hop.
        req.once('close', fail);
      });
    },
  };
}
