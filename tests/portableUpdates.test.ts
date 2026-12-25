import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { portableUpdates } from '../src/main/portableUpdates';

const bytes = 'synthetic portable';
const name = 'Fetchly-0.10.0-portable-x64.exe';
const url = 'https://github.com/YoussefRashad/fetchly/releases/download/v0.10.0/' + name;
const asset = { name, state: 'uploaded', size: bytes.length, browser_download_url: url,
  digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex') };
const release = { tag_name: 'v0.10.0', prerelease: false, draft: false, assets: [asset] };
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'fetchly-update-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function setup(metadata: unknown = release, payload = bytes, version = '0.9.1') {
  const request = vi.fn(async (endpoint: string) => endpoint === url ? new Response(payload) : Response.json(metadata));
  const mark = vi.fn(() => true);
  const updater = portableUpdates(version, request, mark);
  return { request, mark, updater };
}

it('Quit aborts a stalled response and waits until its private part is gone', async () => {
  const { updater, request, mark } = setup();
  await updater.check();
  const cancel = vi.fn();
  let finish!: () => void;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.from(bytes));
      finish = () => controller.error(new Error('test cleanup'));
    },
    cancel,
  });
  request.mockResolvedValueOnce(new Response(body));
  writeFileSync(join(dir, 'other.part'), 'keep');
  const saving = updater.save(dir);
  try {
    await vi.waitFor(() => expect(readdirSync(dir)).toHaveLength(2));
    await updater.shutdown();
    expect(readdirSync(dir)).toEqual(['other.part']);
    expect(await saving).toBe('failed');
    expect(mark).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(await updater.save(dir)).toBe('unavailable');
  } finally {
    finish();
    await saving;
  }
});

it('only stages the checked release and never overwrites an existing file', async () => {
  const { updater, request, mark } = setup();
  expect(await updater.save(dir)).toBe('unavailable');
  expect(request).not.toHaveBeenCalled();
  expect(await updater.check()).toEqual({ state: 'available', version: '0.10.0' });
  expect(await updater.save(dir)).toBe('saved');
  expect(readFileSync(join(dir, name), 'utf8')).toBe(bytes);
  expect(mark).toHaveBeenCalledOnce();
  expect(readdirSync(dir)).toEqual([name]);
  writeFileSync(join(dir, name), 'keep');
  expect(await updater.save(dir)).toBe('exists');
  expect(readFileSync(join(dir, name), 'utf8')).toBe('keep');
  expect(readdirSync(dir)).toEqual([name]);
});

it.each(['0.1.0-beta.1', '0.1.0-beta.2', '0.10.0-beta.12'])('offers a stable build over %s', async version => {
  const { updater } = setup(release, bytes, version);
  expect(await updater.check()).toEqual({ state: 'available', version: '0.10.0' });
  expect(await updater.save(dir)).toBe('saved');
});

it('offers the first stable build over the public beta of the same core', async () => {
  const stable = { ...release, tag_name: 'v0.1.0', assets: [{
    ...asset, name: name.replace('0.10.0', '0.1.0'), browser_download_url: url.replaceAll('0.10.0', '0.1.0'),
  }] };
  expect(await setup(stable, bytes, '0.1.0-beta.1').updater.check()).toEqual({ state: 'available', version: '0.1.0' });
});

it.each(['0.1.0-beta.0', '0.1.0-beta.01', '0.1.0-beta.1.2', '0.1.0-rc.1', '0.1.0-beta.1-beta.2'])(
  'does not interpret malformed installed version %s as a beta', async version => {
    expect(await setup(release, bytes, version).updater.check()).toEqual({ state: 'unknown' });
  },
);

it('never stages a remote beta for a local beta', async () => {
  const { updater } = setup({ ...release, tag_name: 'v0.10.0-beta.2' }, bytes, '0.10.0-beta.1');
  expect(await updater.check()).toEqual({ state: 'unknown' });
  expect(await updater.save(dir)).toBe('unavailable');
});

it.each(['0.10.0', '0.10.1', '1.0.0'])('does not downgrade %s', async version => {
  expect(await setup(release, bytes, version).updater.check()).toEqual({ state: 'current' });
});

it.each([{ draft: true }, { prerelease: true }, { tag_name: 'v1.0.0-beta' }, { assets: [] },
  ...[{ digest: null }, { size: 1e12 }, { state: 'new' }, { name: '../bad.exe' },
    { browser_download_url: url + '?override=1' }].map(change => ({ assets: [{ ...asset, ...change }] }))])(
  'rejects inconsistent metadata %j', async change => {
    const { updater } = setup({ ...release, ...change });
    expect(await updater.check()).toEqual({ state: 'unknown' });
    expect(await updater.save(dir)).toBe('unavailable');
  });

it.each(['short', bytes + 'more', bytes.toUpperCase()])('cleans up invalid content %s', async body => {
  const { updater } = setup(release, body);
  await updater.check();
  expect(await updater.save(dir)).toBe('failed');
  expect(readdirSync(dir)).toEqual([]);
});

it('rejects redirect targets outside the release CDN and a failed Windows mark', async () => {
  const { updater, request, mark } = setup();
  await updater.check();
  request.mockResolvedValueOnce(Response.redirect('https://example.invalid/other'));
  expect(await updater.save(dir)).toBe('failed');
  expect(request).toHaveBeenCalledTimes(2);
  mark.mockReturnValue(false);
  expect(await updater.save(dir)).toBe('failed');
  expect(readdirSync(dir)).toEqual([]);
});

it('reports no stable release when GitHub only lists a public beta', async () => {
  const { updater, request } = setup();
  request.mockResolvedValueOnce(new Response('', { status: 404 }))
    .mockResolvedValueOnce(Response.json([{ draft: false, prerelease: true, tag_name: 'v0.1.0-beta.1' }]));
  expect(await updater.check()).toEqual({ state: 'empty' });
  expect(await updater.save(dir)).toBe('unavailable');
  for (const item of [{ draft: true, prerelease: true }, { draft: false, prerelease: false }, {}]) {
    request.mockResolvedValueOnce(new Response('', { status: 404 })).mockResolvedValueOnce(Response.json([item]));
    expect(await updater.check()).toEqual({ state: 'unknown' });
  }
});

/** 404 for the latest stable release, then this public list. */
function onlyPreviews(installed: string, list: unknown) {
  const context = setup(release, bytes, installed);
  context.request.mockResolvedValueOnce(new Response('', { status: 404 })).mockResolvedValueOnce(Response.json(list));
  return context;
}
const beta = (version: string, change: object = {}) => ({ draft: false, prerelease: true, tag_name: 'v' + version, ...change });

it.each([
  ['0.1.0-beta.1', ['0.1.0-beta.2'], '0.1.0-beta.2'],
  ['0.1.0-beta.9', ['0.1.0-beta.10'], '0.1.0-beta.10'],
  ['0.1.0-beta.3', ['0.2.0-beta.1'], '0.2.0-beta.1'],
  ['0.1.0-beta.1', ['0.1.0-beta.2', '0.1.0-beta.4', '0.1.0-beta.3'], '0.1.0-beta.4'],
])('tells beta %s about the newest preview in %j but never saves it', async (installed, tags, version) => {
  const { updater, request } = onlyPreviews(installed, tags.map(tag => beta(tag)));
  expect(await updater.check()).toEqual({ state: 'preview', version });
  expect(await updater.save(dir)).toBe('unavailable');
  expect(request).toHaveBeenCalledTimes(2);
  expect(readdirSync(dir)).toEqual([]);
});

it.each([
  ['the same preview', '0.1.0-beta.2', '0.1.0-beta.2'],
  ['an older preview', '0.1.0-beta.2', '0.1.0-beta.1'],
  ['an older core with a higher beta number', '0.2.0-beta.1', '0.1.0-beta.9'],
  ['a tag that is not a beta', '0.1.0-beta.1', '0.2.0-rc.1'],
  ['a preview, to a stable installation', '0.1.0', '0.2.0-beta.1'],
])('does not announce %s', async (_name, installed, tag) => {
  expect(await onlyPreviews(installed, [beta(tag)]).updater.check()).toEqual({ state: 'empty' });
});

it.each([
  ['a draft', beta('0.1.0-beta.3', { draft: true })],
  ['no tag', beta('0.1.0-beta.3', { tag_name: '' })],
  ['a blank tag', beta('0.1.0-beta.3', { tag_name: '  ' })],
  ['a stable release the latest endpoint denied', beta('0.1.0', { prerelease: false })],
  ['no pre-release flag', beta('0.1.0-beta.3', { prerelease: undefined })],
])('does not trust a list holding %s', async (_name, item) => {
  expect(await onlyPreviews('0.1.0-beta.1', [beta('0.1.0-beta.2'), item]).updater.check()).toEqual({ state: 'unknown' });
});

it.each(['v0.11.0', '0.12.0'])('withholds a result if %s becomes stable between requests', async tag_name => {
  const { updater, request } = setup(release, bytes, '0.11.0-beta.1');
  for (const previews of [[], [beta('0.11.0-beta.2')]]) {
    request.mockResolvedValueOnce(Response.json(release))
      .mockResolvedValueOnce(Response.json([...previews, { tag_name, prerelease: false, draft: false }, release]));
    expect(await updater.check()).toEqual({ state: 'unknown' });
    expect(await updater.save(dir)).toBe('unavailable');
  }
  expect(request).toHaveBeenCalledTimes(4);
});

it.each([404, 200])('accepts ten public releases and refuses oversized lists after HTTP %i', async status => {
  const { updater, request } = setup(release, bytes, '0.11.0-beta.1');
  for (const size of [10, 11]) {
    const list = Array.from({ length: size }, (_, i) => beta('0.11.0-beta.' + (i + 1)));
    request.mockResolvedValueOnce(status === 404 ? new Response('', { status }) : Response.json(release))
      .mockResolvedValueOnce(Response.json(list));
    expect(await updater.check()).toEqual(size === 10 ? { state: 'preview', version: '0.11.0-beta.10' } : { state: 'unknown' });
    expect(await updater.save(dir)).toBe('unavailable');
  }
});

it('rejects invalid installed versions even when no stable release exists', async () => {
  const { updater } = onlyPreviews('0.11.0-beta.01', [beta('0.11.0-beta.2')]);
  expect(await updater.check()).toEqual({ state: 'unknown' });
});

it('tells a beta ahead of the stable release about a newer preview, and prefers a newer stable build', async () => {
  const list = [beta('0.11.0-beta.2'), { ...release }];
  const ahead = setup(release, bytes, '0.11.0-beta.1');
  ahead.request.mockResolvedValueOnce(Response.json(release)).mockResolvedValueOnce(Response.json(list));
  expect(await ahead.updater.check()).toEqual({ state: 'preview', version: '0.11.0-beta.2' });
  ahead.request.mockResolvedValueOnce(Response.json(release)).mockResolvedValueOnce(Response.json([{ ...release }]));
  expect(await ahead.updater.check()).toEqual({ state: 'current' });
  ahead.request.mockResolvedValueOnce(Response.json(release)).mockResolvedValueOnce(new Response('', { status: 403 }));
  expect(await ahead.updater.check()).toEqual({ state: 'unknown' });
  const behind = setup(release, bytes, '0.10.0-beta.1');
  expect(await behind.updater.check()).toEqual({ state: 'available', version: '0.10.0' });
  expect(behind.request).toHaveBeenCalledOnce();
});

it('clears stale offers on a failed check and distinguishes an empty public release list', async () => {
  const { updater, request } = setup();
  await updater.check();
  request.mockRejectedValueOnce(new Error('offline'));
  expect(await updater.check()).toEqual({ state: 'unknown' });
  expect(await updater.save(dir)).toBe('unavailable');
  request.mockResolvedValueOnce(new Response('', { status: 404 })).mockResolvedValueOnce(Response.json([]));
  expect(await updater.check()).toEqual({ state: 'empty' });
  request.mockResolvedValueOnce(new Response('', { status: 403 }));
  expect(await updater.check()).toEqual({ state: 'unknown' });
});
