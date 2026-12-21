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

/** Only the main process knows the release asset. A check never executes or writes anything. */
export function portableUpdates(installed: string, request: Request = fetch, mark = markFromInternet) {
  let offer: Asset | undefined;
  let revision = 0;
  async function check(): Promise<PortableOffer> {
    const id = ++revision;
    offer = undefined;
    try {
      const options: RequestInit = { redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Fetchly' } };
      const latest = await request(releases + '/latest', options);
      if (latest.status === 404) {
        await latest.body?.cancel();
        const list = await metadata(await request(releases + '?per_page=1', options));
        // GitHub's latest endpoint excludes pre-releases, but the public list includes them.
        if (Array.isArray(list) && (list.length === 0 ||
          (list.length === 1 && record(list[0]) && list[0].draft === false && list[0].prerelease === true &&
           typeof list[0].tag_name === 'string' && list[0].tag_name.length > 0))) return { state: 'empty' };
        throw Error();
      }
      const data = await metadata(latest);
      if (!record(data) || data.draft !== false || data.prerelease !== false ||
          typeof data.tag_name !== 'string' || !Array.isArray(data.assets)) throw Error();
      const version = data.tag_name.replace(/^v/u, '');
      // A local beta may upgrade to the same core's final build. Remote offers stay stable-only.
      const core = installed.replace(/-beta\.[1-9]\d{0,8}$/u, '');
      if (!stable.test(version) || !stable.test(core)) throw Error();
      if (!(core !== installed && version === core) && !newer(version, core)) return { state: 'current' };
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
