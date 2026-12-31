import { createServer, request as plainRequest, type IncomingMessage, type RequestListener, type RequestOptions, type Server } from 'node:http';
import { once } from 'node:events';
import { connect, type AddressInfo, Socket } from 'node:net';
import type { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandoffHttp, type HandoffHttpDeps } from '../src/main/handoffHttp';
import { ProbeError, probeUrl, type ProbeOptions } from '../src/main/probe';
import { cookie } from './logins/fixtures';

// Two real local servers: 127.0.0.1 plays a public host, 127.0.0.2 an internal one. No name leaves this process.
const PUBLIC = '127.0.0.1';
const INTERNAL = '127.0.0.2';
const answer = (...addresses: string[]) => addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

/** Set to a socket to play the TLS one: https then speaks plain HTTP over it, and `secureConnect` is the spec's to emit. */
const tls = vi.hoisted((): { socket: Socket | null; options: RequestOptions | null } => ({ socket: null, options: null }));
vi.mock('node:https', async (original) => {
  const real = await original<typeof import('node:https')>();
  const request = (url: URL, options: RequestOptions) => {
    const { socket } = tls;
    tls.options = options;
    return socket === null ? real.request(url, options)
      : plainRequest(new URL(url.href.replace('https:', 'http:')), { ...options, agent: undefined, createConnection: () => socket });
  };
  return { ...real, request };
});

const servers: Server[] = [];
async function listen(host: string, handler: RequestListener, port = 0) {
  const seen: IncomingMessage[] = [];
  const connections = vi.fn();
  const server = createServer((req, res) => { seen.push(req); handler(req, res); });
  server.on('connection', connections);
  await new Promise<void>((done, fail) => server.once('error', fail).listen(port, host, done));
  servers.push(server);
  return { port: (server.address() as AddressInfo).port, seen, connections, server };
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => { s.close(done); s.closeAllConnections(); })));
});

const DNS: Record<string, string[]> = { 'site.example': [PUBLIC], 'cdn.example': [PUBLIC], 'inside.example': [INTERNAL], 'nas.local': [INTERNAL] };
function http(over: Partial<HandoffHttpDeps> = {}) {
  const lookup = vi.fn(over.lookup ?? (async (host: string) => {
    const found = DNS[host];
    if (!found) throw new Error('ENOTFOUND');
    return answer(...found);
  }));
  return { lookup, net: createHandoffHttp({ isPublic: (a) => a === PUBLIC, isInternal: (a) => a === INTERNAL, lookupMs: 5000, ...over, lookup }) };
}
const signal = () => new AbortController().signal;
const ask = (publicOnly = true) => ({ headers: {}, signal: signal(), deadlineAt: performance.now() + 20_000, publicOnly });
const FILE = { command: 'never-started', prefixArgs: [] };
const pub = () => true;
/** The plain-file probe alone, as a hand-off runs it. */
const probeFile = (url: string, net: ProbeOptions['net'], opts: ProbeOptions = {}) =>
  probeUrl(url, FILE, () => Promise.reject(new Error('plain fetch used')), 30000,
    { acceptFinalUrl: pub, signIn: { cookies: [], tools: 'fileOnly' }, ...(net && { net }), ...opts });
const unreachable = { reason: 'could not reach the server' };

describe('one hop', () => {
  it('connects to the judged address only, with the name in Host and fetch-like defaults', async () => {
    const s = await listen(PUBLIC, (_req, res) => { res.writeHead(206, { 'content-range': 'bytes 0-0/9' }).end('x'); });
    const { net, lookup } = http();
    const hop = await net.request(`http://site.example:${s.port}/a?b=1`, { ...ask(), headers: { Range: 'bytes=0-0' } });
    expect(hop).toMatchObject({ status: 206, internal: false });
    expect(hop.headers.get('content-range')).toBe('bytes 0-0/9');
    expect(lookup).toHaveBeenCalledExactlyOnceWith('site.example');
    expect(s.seen[0]).toMatchObject({ url: '/a?b=1', method: 'GET' });
    expect(s.seen[0]!.headers).toMatchObject({ host: `site.example:${s.port}`, range: 'bytes=0-0', accept: '*/*', 'accept-encoding': 'identity', 'user-agent': 'node' });
  });
  it.each(['inside.example', 'nas.local', INTERNAL, 'localhost', '2130706434', '[::ffff:7f00:2]', 'printer'])('sends nothing to internal host %s', async (host) => {
    const s = await listen(INTERNAL, (_req, res) => { res.end(); });
    const { net } = http();
    await expect(net.request(`http://${host}:${s.port}/`, ask())).rejects.toThrow();
    expect(s.connections).not.toHaveBeenCalled();
  });
  it('a local name stays internal whatever DNS answers', async () => {
    const s = await listen(PUBLIC, (_req, res) => { res.end(); });
    const { net, lookup } = http({ lookup: async () => answer(PUBLIC) });
    await expect(net.request(`http://nas.local:${s.port}/`, ask())).rejects.toThrow();
    expect(lookup).not.toHaveBeenCalled();
    expect(await net.request(`http://nas.local:${s.port}/`, ask(false))).toMatchObject({ internal: true });
  });
  it.each([[[PUBLIC, INTERNAL]], [[INTERNAL, PUBLIC]], [[]]])('refuses the answers %j', async (found) => {
    const s = await listen(PUBLIC, (_req, res) => { res.end(); });
    const { net } = http({ lookup: async () => answer(...found) });
    await expect(net.request(`http://site.example:${s.port}/`, ask())).rejects.toThrow();
    expect(s.connections).not.toHaveBeenCalled();
  });
  it('a mixed answer never counts as internal, and only its public address is used', async () => {
    const s = await listen(PUBLIC, (_req, res) => { res.end(); });
    const inside = await listen(INTERNAL, (_req, res) => { res.end(); }, s.port);
    for (const found of [[PUBLIC, INTERNAL], [INTERNAL, PUBLIC]]) {
      const { net } = http({ lookup: async () => answer(...found) });
      expect(await net.request(`http://site.example:${s.port}/`, ask(false))).toMatchObject({ internal: false });
    }
    expect(s.seen).toHaveLength(2);
    expect(inside.connections).not.toHaveBeenCalled();
    // Neither public nor internal: usable as the page's own address, but no pass for the next hop.
    const other = http({ lookup: async () => answer(PUBLIC), isPublic: () => false });
    expect(await other.net.request(`http://site.example:${s.port}/`, ask(false))).toMatchObject({ internal: false });
  });
  it('beside a tunnel answer, drops an invented private IPv6 one and refuses any other', async () => {
    const s = await listen(PUBLIC, (_req, res) => { res.end(); });
    // PUBLIC is the only usable answer; the 198.18 one marks the tunnel.
    const tunnel = http({ lookup: async () => answer('198.18.0.7', 'fdfe::7', PUBLIC) });
    expect(await tunnel.net.request(`http://site.example:${s.port}/`, ask())).toMatchObject({ status: 200, internal: false });
    const mixed = http({ lookup: async () => answer('198.18.0.7', INTERNAL, PUBLIC) });
    await expect(mixed.net.request(`http://site.example:${s.port}/`, ask())).rejects.toThrow();
    expect(s.connections).toHaveBeenCalledTimes(1);
  });
  it.each([
    [true, ['198.18.0.7', 'fdfe::7', PUBLIC]], [false, [PUBLIC, INTERNAL]], [false, [INTERNAL, PUBLIC]],
  ])('gives the socket no private address, not even as a second choice (public only: %s, %j)', async (publicOnly, found) => {
    const ctrl = new AbortController();
    // Never connected: only the addresses offered to it matter.
    tls.socket = new Socket();
    tls.options = null;
    try {
      const hop = http({ lookup: async () => answer(...found) }).net.request('https://site.example/', { ...ask(publicOnly), signal: ctrl.signal });
      const refused = expect(hop).rejects.toThrow();
      await vi.waitFor(() => expect(tls.options).not.toBeNull());
      const given = vi.fn();
      tls.options!.lookup!('site.example', { all: true }, given);
      tls.options!.lookup!('site.example', {}, given);
      expect(given.mock.calls).toEqual([[null, answer(PUBLIC)], [null, PUBLIC, 4]]);
      ctrl.abort();
      await refused;
    } finally { tls.socket = null; }
  });
  it('a refused host that is not a local one gives no pass for the next hop', async () => {
    const s = await listen(PUBLIC, (_req, res) => { res.end(); });
    const { net } = http({ lookup: async () => answer(PUBLIC) });
    expect(await net.request(`http://site..example:${s.port}/`, ask(false))).toMatchObject({ internal: false });
  });
  it('drops the body of a server that ignores the range', async () => {
    let closed!: () => void;
    const gone = new Promise<void>((done) => { closed = done; });
    const s = await listen(PUBLIC, (_req, res) => { res.on('close', closed).writeHead(200).write('endless'); });
    await http().net.request(`http://site.example:${s.port}/`, ask());
    await gone;
  });
  it('an aborted signal starts no lookup', async () => {
    const { net, lookup } = http();
    await expect(net.request('http://site.example/', { ...ask(), signal: AbortSignal.abort() })).rejects.toThrow();
    expect(await net.mayStart('http://site.example/', AbortSignal.abort())).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
  });
  it('fails closed when the name does not resolve', async () => {
    await expect(http().net.request('http://unknown.example/', ask())).rejects.toThrow();
  });
  it.each([22, 25, 6667])('refuses port %i as fetch does', async (port) => {
    const { net, lookup } = http();
    await expect(net.request(`http://site.example:${port}/`, ask(false))).rejects.toThrow();
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toMatchObject({ cause: { message: 'bad port' } });
    expect(lookup).not.toHaveBeenCalled();
  });
  it('keeps a status that Response cannot hold', async () => {
    const s = await listen(PUBLIC, (_req, res) => { res.writeHead(999).end(); });
    expect((await http().net.request(`http://site.example:${s.port}/`, ask())).status).toBe(999);
    await expect(probeFile(`http://site.example:${s.port}/`, http().net)).rejects.toMatchObject({ reason: 'server answered 999' });
  });
  /** A raw server: `talk` gets each socket, `gone` settles when the client let it go. */
  async function raw(talk: (socket: Socket) => void) {
    const s = await listen(PUBLIC, () => undefined);
    s.server.removeAllListeners('connection');
    const gone = new Promise<void>((done) => {
      s.server.on('connection', (socket: Socket) => {
        // Only the client's end closes it, so a socket left open on that side fails the spec.
        socket.on('error', () => undefined).on('close', () => done()).on('end', () => socket.destroy()).resume();
        talk(socket);
      });
    });
    return { url: `http://site.example:${s.port}/`, gone };
  }
  it.each([
    ['an upgrade', 'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n'],
    ['malformed headers', 'HTTP/1.1 200 OK\r\nbad header\r\n\r\n'],
  ])('%s rejects and closes the socket, though the server keeps it open', async (_name, text) => {
    const answered = vi.fn();
    const s = await raw((socket) => { socket.once('data', () => { answered(); socket.write(text); }); });
    await expect(http().net.request(s.url, ask())).rejects.toThrow();
    await s.gone;
    expect(answered).toHaveBeenCalledOnce();
  });
  it('an early close rejects', async () => {
    const met = vi.fn();
    const s = await raw((socket) => { met(); socket.destroy(); });
    await expect(http().net.request(s.url, ask())).rejects.toThrow();
    await s.gone;
    expect(met).toHaveBeenCalledOnce();
  });
  it('an abort after the request was sent rejects and closes the socket', async () => {
    const ctrl = new AbortController();
    const s = await raw((socket) => { socket.once('data', () => ctrl.abort()); });
    await expect(http().net.request(s.url, { ...ask(), signal: ctrl.signal })).rejects.toThrow();
    await s.gone;
    expect(ctrl.signal.aborted).toBe(true);
  });
  it('an abort during the TLS handshake rejects and closes the socket', async () => {
    const ctrl = new AbortController();
    // The first bytes are the client's hello, which stays unanswered.
    const s = await raw((socket) => { socket.once('data', () => ctrl.abort()); });
    await expect(http().net.request(s.url.replace('http:', 'https:'), { ...ask(), signal: ctrl.signal })).rejects.toThrow();
    await s.gone;
    expect(ctrl.signal.aborted).toBe(true);
  });
  it('sends nothing when the deadline passes while connecting', async () => {
    const got = vi.fn();
    const s = await raw((socket) => { socket.on('data', got); });
    const options = { ...ask(), deadlineAt: 100 };
    // In time at the start and after the lookup, late once connected.
    const clock = vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(100);
    try {
      await expect(http().net.request(s.url, options)).rejects.toThrow();
    } finally { clock.mockRestore(); }
    await s.gone;
    expect(got).not.toHaveBeenCalled();
  });
  it.each([['in time', 20_000], ['late', 0]])('sends an https request only after the TLS handshake (%s)', async (_name, left) => {
    const s = await listen(PUBLIC, (_req, res) => { res.end(); });
    const socket = connect(s.port, PUBLIC);
    const connected = once(socket, 'connect');
    tls.socket = socket;
    try {
      const options = ask();
      const hop = http().net.request(`https://site.example:${s.port}/`, options);
      const settled = hop.then(({ status }) => status, () => 'refused');
      await connected;
      await new Promise((done) => { setImmediate(done); });
      expect(socket.bytesWritten).toBe(0);
      const clock = vi.spyOn(performance, 'now').mockReturnValue(options.deadlineAt - left);
      try { socket.emit('secureConnect'); } finally { clock.mockRestore(); }
      expect(await settled).toBe(left > 0 ? 200 : 'refused');
      expect(s.seen).toHaveLength(left > 0 ? 1 : 0);
    } finally { tls.socket = null; socket.destroy(); }
  });
  it('an abort during the lookup rejects at once', async () => {
    const ctrl = new AbortController();
    const { net } = http({ lookup: () => { queueMicrotask(() => ctrl.abort()); return new Promise(() => undefined); } });
    await expect(net.request('http://site.example/', { ...ask(), signal: ctrl.signal })).rejects.toThrow();
  });
  it('reads the final answer after an informational one', async () => {
    const s = await raw((socket) => { socket.once('data', () => socket.write('HTTP/1.1 103 Early Hints\r\n\r\nHTTP/1.1 206 OK\r\nContent-Length: 1\r\n\r\nx')); });
    expect((await http().net.request(s.url, ask())).status).toBe(206);
    await s.gone;
  });
  it('looks nothing up and sends nothing once the deadline passed, though the signal did not fire', async () => {
    const s = await listen(PUBLIC, (_req, res) => { res.end(); });
    const { net, lookup } = http();
    await expect(net.request(`http://site.example:${s.port}/`, { ...ask(), deadlineAt: performance.now() })).rejects.toThrow();
    expect(lookup).not.toHaveBeenCalled();
    expect(s.connections).not.toHaveBeenCalled();
  });
});

describe('real address rules', () => {
  const start = (host: string, ...found: string[]) =>
    createHandoffHttpWithRealRules(async () => answer(...found)).mayStart(`https://${host}/`, undefined);
  it.each([
    ['8.8.8.8', true], ['10.0.0.1', false], ['127.0.0.1', false], ['169.254.169.254', false], ['::1', false], ['::ffff:10.0.0.1', false],
    ['fc00::1', false], ['fe80::1', false], ['2001:4860:4860::8888', true],
    // Tunnel answers and NAT64, by the address inside.
    ['198.18.0.7', true], ['198.20.0.1', true], ['64:ff9b::808:808', true], ['64:ff9b::a00:1', false], ['64:ff9b::7f00:1', false], ['64:ff9b::1', false],
  ])('a name answering %s may start: %s', async (address, allowed) => {
    expect(await start('site.example', address)).toBe(allowed);
  });
  it('judges mixed answers, and drops the private address a tunnel adds', async () => {
    for (const other of ['192.168.1.1', 'fd00::1']) expect(await start('site.example', '8.8.8.8', other)).toBe(false);
    expect(await start('site.example', '198.18.0.7', 'fdfe:dcba:9876::7')).toBe(true);
    for (const other of ['192.168.1.1', '127.0.0.1', '169.254.169.254', '::1', 'fe80::1']) expect(await start('site.example', '198.18.0.7', other)).toBe(false);
  });
  it.each([
    ['5.6.7.8', false], ['5.6.7.9', true], ['2a00:1:2:3::9', false], ['2a00:1:2:4::9', true], ['2a00:9::1', false], ['2a00:9::2', true],
  ])("with this PC on public addresses, %s may start: %s", async (address, allowed) => {
    const on = (own: string, family: 'IPv4' | 'IPv6', cidr: string) => ({ address: own, family, cidr, netmask: '', mac: '', internal: false, scopeid: 0 });
    own.mockReturnValue({ lan: [on('5.6.7.8', 'IPv4', '5.6.7.8/24'), on('2a00:1:2:3::5', 'IPv6', '2a00:1:2:3::5/64'), on('2a00:9::1', 'IPv6', '2a00:9::1/3')] });
    try {
      expect(await start('site.example', address)).toBe(allowed);
      expect(await start(address.includes(':') ? `[${address}]` : address)).toBe(allowed);
    } finally { own.mockReturnValue({}); }
  });
  it.each([['5.6.7.8', true], ['5.6.7.9', false]])("with this PC on 5.6.7.8, a hop to %s is internal: %s", async (address, internal) => {
    own.mockReturnValue({ lan: [{ address: '5.6.7.8', family: 'IPv4', cidr: '5.6.7.8/24', netmask: '', mac: '', internal: false }] });
    const s = await listen(PUBLIC, (_req, res) => { res.end(); });
    // The stand-in socket goes to the local server, so nothing leaves this PC.
    const socket = connect(s.port, PUBLIC, () => { setImmediate(() => socket.emit('secureConnect')); });
    tls.socket = socket;
    try {
      const hop = await createHandoffHttpWithRealRules(async () => answer(address)).request('https://site.example/', ask(false));
      expect(hop).toMatchObject({ status: 200, internal });
    } finally { tls.socket = null; socket.destroy(); own.mockReturnValue({}); }
  });
  it.each(['198.18.0.7', '[64:ff9b::808:808]', '192.168.1.1', '192.0.2.1', 'nas.lan.local', 'printer'])('refuses the literal or local host %s without DNS', async (host) => {
    const lookup = vi.fn();
    expect(await createHandoffHttpWithRealRules(lookup).mayStart(`https://${host}/`, undefined)).toBe(false);
    expect(lookup).not.toHaveBeenCalled();
  });
  it('lets the tool decide when DNS fails or hangs', async () => {
    expect(await createHandoffHttpWithRealRules(() => Promise.reject(new Error('offline'))).mayStart('https://site.example/', undefined)).toBe(true);
    const { net } = http({ lookup: () => new Promise(() => undefined), lookupMs: 20 });
    expect(await net.mayStart('https://site.example/', undefined)).toBe(true);
    const ctrl = new AbortController();
    // Far beyond the spec's own limit, so only the abort can settle it.
    const pending = http({ lookup: () => new Promise(() => undefined), lookupMs: 600_000 }).net.mayStart('https://site.example/', ctrl.signal);
    ctrl.abort();
    expect(await pending).toBe(true);
  });
});
const own = vi.hoisted(() => vi.fn<() => ReturnType<typeof networkInterfaces>>(() => ({})));
vi.mock('node:os', async (original) => ({ ...await original<typeof import('node:os')>(), networkInterfaces: own }));
vi.mock('node:dns/promises', () => ({ lookup: (host: string) => realLookup(host) }));
let realLookup: HandoffHttpDeps['lookup'] = async () => [];
/** The shipped defaults, with only DNS and this PC's own addresses replaced. */
function createHandoffHttpWithRealRules(lookup: HandoffHttpDeps['lookup']) {
  realLookup = lookup;
  return createHandoffHttp();
}

describe('the plain-file probe over checked hops', () => {
  const redirect = (location: string, status = 302): RequestListener => (_req, res) => { res.writeHead(status, { location }).end(); };

  it.each(['inside.example', INTERNAL, 'nas.local'])('never contacts %s after a public start', async (host) => {
    const inside = await listen(INTERNAL, (_req, res) => { res.end('secret'); });
    const s = await listen(PUBLIC, redirect(`http://${host}:${inside.port}/admin.zip`));
    for (const opts of [{}, { acceptFinalUrl: undefined } as unknown as ProbeOptions]) {
      await expect(probeFile(`http://site.example:${s.port}/a.zip`, http().net, opts)).rejects.toMatchObject(unreachable);
    }
    expect(s.seen).toHaveLength(2);
    expect(inside.connections).not.toHaveBeenCalled();
  });
  it('a mixed first answer does not open the way to an internal redirect', async () => {
    const inside = await listen(INTERNAL, (_req, res) => { res.end('secret'); });
    const s = await listen(PUBLIC, redirect(`http://${INTERNAL}:${inside.port}/admin.zip`));
    const { net } = http({ lookup: async () => answer(PUBLIC, INTERNAL) });
    await expect(probeFile(`http://site.example:${s.port}/a.zip`, net, { acceptFinalUrl: undefined } as unknown as ProbeOptions)).rejects.toMatchObject(unreachable);
    expect(s.seen).toHaveLength(1);
    expect(inside.connections).not.toHaveBeenCalled();
  });
  it('refuses a first hop whose DNS changed after the start check', async () => {
    const inside = await listen(INTERNAL, (_req, res) => { res.end(); });
    const answers = [PUBLIC, INTERNAL];
    const { net } = http({ lookup: async () => answer(answers.shift()!) });
    await expect(probeFile(`http://site.example:${inside.port}/a.zip`, net)).rejects.toMatchObject(unreachable);
    expect(answers).toEqual([]);
    expect(inside.connections).not.toHaveBeenCalled();
  });
  it('checks the hops of a hand-off without cookies too, after yt-dlp hands over', async () => {
    const inside = await listen(INTERNAL, (_req, res) => { res.end('secret'); });
    let next = `http://${INTERNAL}:${inside.port}/admin.zip`;
    const s = await listen(PUBLIC, (req, res) => { if (req.url === '/end.zip') res.end(); else redirect(next)(req, res); });
    const exe = { command: process.execPath, prefixArgs: [resolve('tests/fakes/fake-ytdlp.mjs')] };
    const plain = vi.fn<typeof fetch>();
    vi.stubEnv('FAKE_YTDLP', 'probe-unsupported');
    try {
      const run = () => probeUrl(`http://site.example:${s.port}/a`, exe, plain, 30000, { net: http().net });
      await expect(run()).rejects.toMatchObject({ ...unreachable, fromFile: true });
      next = '/end.zip';
      await expect(run()).resolves.toMatchObject({ kind: 'file', fileName: 'end.zip' });
    } finally { vi.unstubAllEnvs(); }
    expect(plain).not.toHaveBeenCalled();
    expect(inside.connections).not.toHaveBeenCalled();
    expect(s.seen.map((r) => r.headers.cookie)).toEqual([undefined, undefined, undefined]);
  });
  it('checks DNS again on every hop', async () => {
    const s = await listen(PUBLIC, redirect('/again'));
    const inside = await listen(INTERNAL, (_req, res) => { res.end(); }, s.port);
    // mayStart, the first hop, then the changed answer.
    const answers = [PUBLIC, PUBLIC, INTERNAL];
    const { net } = http({ lookup: async () => answer(answers.shift()!) });
    await expect(probeFile(`http://site.example:${s.port}/a.zip`, net)).rejects.toMatchObject(unreachable);
    expect(answers).toEqual([]);
    expect(s.seen).toHaveLength(1);
    expect(inside.connections).not.toHaveBeenCalled();
  });
  it('an internal page may stay internal, and may not return after a public hop', async () => {
    let next = '';
    const inside = await listen(INTERNAL, (req, res) => { if (req.url === '/end.zip') res.end('ok'); else redirect(next)(req, res); });
    const s = await listen(PUBLIC, redirect(`http://${INTERNAL}:${inside.port}/end.zip`));
    const opts = { acceptFinalUrl: undefined } as unknown as ProbeOptions;
    next = '/end.zip';
    expect(await probeFile(`http://inside.example:${inside.port}/a`, http().net, opts)).toMatchObject({ kind: 'file', fileName: 'end.zip' });
    next = `http://site.example:${s.port}/`;
    await expect(probeFile(`http://inside.example:${inside.port}/a`, http().net, opts)).rejects.toMatchObject(unreachable);
    expect(inside.seen.map((r) => r.url)).toEqual(['/a', '/end.zip', '/a']);
  });
  it('follows public hops with cookies filtered for each, and reads an unescaped Arabic address', async () => {
    const s = await listen(PUBLIC, (req, res) => {
      if (req.url === '/a') res.writeHead(302, { location: `http://cdn.example:${s.port}/b` }).end();
      else if (req.url === '/b') res.writeHead(307, { location: Buffer.from('/ملف.zip', 'utf8').toString('latin1') }).end();
      else res.writeHead(206, { 'content-range': 'bytes 0-0/77' }).end('x');
    });
    const cookies = [{ ...cookie, domain: 'site.example', hostOnly: true, secure: false, path: '/' }];
    const result = await probeFile(`http://site.example:${s.port}/a`, http().net, { signIn: { cookies, tools: 'fileOnly' }, headers: { referer: 'https://page.example/', userAgent: 'Browser/1' } });
    expect(result).toStrictEqual({ kind: 'file', fileName: 'ملف.zip', size: 77, resumable: true });
    expect(s.seen.map((r) => [r.headers.cookie, r.headers.referer, r.headers['user-agent'], r.headers.range])).toEqual([
      [`${cookie.name}=${cookie.value}`, 'https://page.example/', 'Browser/1', 'bytes=0-0'],
      [undefined, 'https://page.example/', 'Browser/1', 'bytes=0-0'],
      [undefined, 'https://page.example/', 'Browser/1', 'bytes=0-0'],
    ]);
  });
  it.each([10, 11])('follows at most ten redirects (%i)', async (count) => {
    let n = 0;
    const s = await listen(PUBLIC, (req, res) => { if (n++ < count) redirect('/x.zip')(req, res); else res.end(); });
    const run = probeFile(`http://site.example:${s.port}/`, http().net);
    if (count === 10) await expect(run).resolves.toMatchObject({ kind: 'file' });
    else await expect(run).rejects.toMatchObject(unreachable);
    expect(s.seen).toHaveLength(11);
  });
  it('keeps the 20 s limit by the clock when the timer runs late', async () => {
    let at = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => at);
    try {
      for (const [took, status] of [[19_999, 'fulfilled'], [20_000, 'rejected']] as const) {
        at = 1000;
        const net = { mayStart: async () => true, request: async () => { at += took; return { status: 200, headers: new Headers(), internal: false }; } };
        expect((await Promise.allSettled([probeFile('http://site.example/a.zip', net)]))[0].status).toBe(status);
      }
    } finally { clock.mockRestore(); }
  });
  it('gives up after 20 s on a server that takes the request and never answers', async () => {
    let gone!: () => void;
    const closed = new Promise<void>((done) => { gone = done; });
    const s = await listen(PUBLIC, (req) => { req.socket.on('close', gone); });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const settled = vi.fn();
      const run = expect(probeFile(`http://site.example:${s.port}/a.zip`, http().net).finally(settled)).rejects.toMatchObject(unreachable);
      while (s.seen.length === 0) await new Promise((done) => { setImmediate(done); });
      vi.advanceTimersByTime(19_999);
      await new Promise((done) => { setImmediate(done); });
      expect(settled).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      await run;
      await closed;
    } finally { vi.useRealTimers(); }
  });
  it('leaves an address that is not UTF-8 as the server sent it', async () => {
    const s = await listen(PUBLIC, (req, res) => { if (req.url === '/a') redirect('/caf\xE9.zip')(req, res); else res.end(); });
    await probeFile(`http://site.example:${s.port}/a`, http().net);
    expect(s.seen[1]!.url).toBe('/caf%C3%A9.zip');
  });
  it('a pasted link still goes through the plain fetch, which follows redirects itself', async () => {
    const plain = vi.fn<typeof fetch>(async () => new Response(null, { status: 206, headers: { 'content-range': 'bytes 0-0/5' } }));
    const exe = { command: process.execPath, prefixArgs: [resolve('tests/fakes/fake-ytdlp.mjs')] };
    vi.stubEnv('FAKE_YTDLP', 'probe-unsupported');
    try {
      expect(await probeUrl('http://192.168.1.5/f.bin', exe, plain)).toStrictEqual({ kind: 'file', fileName: 'f.bin', size: 5, resumable: true });
    } finally { vi.unstubAllEnvs(); }
    expect(plain).toHaveBeenCalledExactlyOnceWith('http://192.168.1.5/f.bin', expect.objectContaining({ redirect: 'follow', headers: { Range: 'bytes=0-0' } }));
  });
  it('starts no tool on an internal address, and leaves pasted links alone', async () => {
    const spawn = vi.fn(() => { throw new Error('spawned'); });
    const run = (opts: ProbeOptions) => probeUrl('http://inside.example/', FILE, fetch, 30000, { spawn, ...opts });
    const refusal = await run({ net: http().net, acceptFinalUrl: pub }).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(ProbeError);
    expect(refusal).toMatchObject({ ...unreachable, fromFile: false });
    expect(spawn).not.toHaveBeenCalled();
    await expect(run({ net: http().net })).rejects.toThrow();
    await expect(run({})).rejects.toThrow();
    expect(spawn).toHaveBeenCalledTimes(2);
  });
});
