import { createHash, randomUUID } from 'node:crypto';
import { link, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { PortableOffer, PortableResult } from '../shared/types';
import { markFromInternet } from './fileSafety';

const repo = 'YoussefRashad/fetchly';
const releases = 'https://api.github.com/repos/' + repo + '/releases';
const stable = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/u;
type Request = (url: string, options: RequestInit) => Promise<Response>;
interface Asset { name: string; url: string; size: number; digest: string }
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

async function read(response: Response, max: number, consume: (chunk: Uint8Array) => Promise<void>) {
  const reader = response.body?.getReader();
  if (!reader) throw Error();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return total;
      total += value.length;
      if (total > max) throw Error();
      await consume(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function metadata(response: Response): Promise<unknown> {
  if (response.status !== 200) throw Error();
  const parts: Uint8Array[] = [];
  await read(response, 1024 * 1024, async chunk => { parts.push(chunk); });
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

function newer(next: string, installed: string) {
  const current = installed.split('.').map(Number);
  return (next.split('.').map((v, i) => Number(v) - current[i]!).find(Boolean) ?? 0) > 0;
}

const beta = /^((?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2})-beta\.([1-9]\d{0,8})$/u;

/** True when the version `next` is a beta that is newer than the installed beta. */
function newerBeta(next: string, installed: string): boolean {
  const a = beta.exec(next);
  const b = beta.exec(installed);
  if (!a || !b) return false;
  return a[1] === b[1] ? Number(a[2]) > Number(b[2]) : newer(a[1]!, b[1]!);
}

/** The newest beta above the installed one in a list of public releases, or null. */
function newestBeta(list: readonly Record<string, unknown>[], installed: string): string | null {
  let best: string | null = null;
  for (const item of list) {
    if (item.prerelease !== true || typeof item.tag_name !== 'string') continue;
    const version = item.tag_name.replace(/^v/u, '');
    if (newerBeta(version, best ?? installed)) best = version;
  }
  return best;
}

/** Only the main process knows the release asset. A check never executes or writes anything. */
export function portableUpdates(installed: string, request: Request = fetch, mark = markFromInternet) {
  let offer: Asset | undefined;
  let revision = 0;
  /** The newest public releases, or a throw when the answer is not a list of them. */
  async function publicReleases(options: RequestInit): Promise<Record<string, unknown>[]> {
    const list = await metadata(await request(releases + '?per_page=10', options));
    if (!Array.isArray(list) || !list.every((item: unknown): item is Record<string, unknown> =>
      record(item) && item.draft === false && typeof item.prerelease === 'boolean' &&
      typeof item.tag_name === 'string' && item.tag_name.length > 0)) throw Error();
    return list;
  }

  async function check(): Promise<PortableOffer> {
    const id = ++revision;
    offer = undefined;
    try {
      const options: RequestInit = { redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Fetchly' } };
      const latest = await request(releases + '/latest', options);
      if (latest.status === 404) {
        await latest.body?.cancel();
        // GitHub's latest endpoint excludes pre-releases, but the public list includes them.
        const list = await publicReleases(options);
        if (list.some(item => item.prerelease !== true)) throw Error();
        const preview = newestBeta(list, installed);
        return preview ? { state: 'preview', version: preview } : { state: 'empty' };
      }
      const data = await metadata(latest);
      if (!record(data) || data.draft !== false || data.prerelease !== false ||
          typeof data.tag_name !== 'string' || !Array.isArray(data.assets)) throw Error();
      const version = data.tag_name.replace(/^v/u, '');
      // A local beta may upgrade to the same core's final build. Only a stable build is ever saved.
      const core = installed.replace(/-beta\.[1-9]\d{0,8}$/u, '');
      if (!stable.test(version) || !stable.test(core)) throw Error();
      if (!(core !== installed && version === core) && !newer(version, core)) {
        // An installed beta can be ahead of the latest stable build and still have a newer beta to hear about.
        const preview = core === installed ? null : newestBeta(await publicReleases(options), installed);
        return preview ? { state: 'preview', version: preview } : { state: 'current' };
      }
      const name = 'Fetchly-' + version + '-portable-x64.exe';
      const url = 'https://github.com/' + repo + '/releases/download/' + data.tag_name + '/' + name;
      const matches = data.assets.filter((a: unknown) => record(a) && a.name === name);
      const a: unknown = matches[0];
      if (matches.length !== 1 || !record(a) || a.state !== 'uploaded' || a.browser_download_url !== url ||
          typeof a.size !== 'number' || !Number.isSafeInteger(a.size) || a.size < 1 || a.size > 512 * 1024 * 1024 ||
          typeof a.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/u.test(a.digest) || revision !== id) throw Error();
      offer = { name, url, size: a.size, digest: a.digest };
      return { state: 'available', version };
    } catch {
      return { state: 'unknown' };
    }
  }

  async function save(folder: string): Promise<PortableResult> {
    const file = offer;
    if (!file) return 'unavailable';
    const part = join(folder, '.fetchly-' + randomUUID() + '.part');
    let created = false;
    try {
      const options: RequestInit = { redirect: 'manual', signal: AbortSignal.timeout(180000) };
      let response = await request(file.url, options);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = new URL(response.headers.get('location') ?? '');
        if (location.origin !== 'https://release-assets.githubusercontent.com' || location.username || location.password) throw Error();
        response = await request(location.href, options);
      }
      if (response.status !== 200) throw Error();
      const hash = createHash('sha256');
      const handle = await open(part, 'wx');
      created = true;
      try {
        const size = await read(response, file.size, async chunk => {
          hash.update(chunk);
          await handle.writeFile(chunk);
        });
        if (size !== file.size || 'sha256:' + hash.digest('hex') !== file.digest || offer !== file) throw Error();
        await handle.sync();
      } finally {
        await handle.close();
      }
      // Set the internet zone before making an executable name visible. A hard link
      // publishes the verified bytes on the same volume without replacing a file.
      if (!mark(part, file.url)) throw Error();
      await link(part, join(folder, file.name));
      return 'saved';
    } catch (error) {
      return created && record(error) && error.code === 'EEXIST' ? 'exists' : 'failed';
    } finally {
      if (created) await unlink(part).catch(() => undefined);
    }
  }
  return { check, save };
}
