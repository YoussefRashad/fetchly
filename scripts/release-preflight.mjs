// Local packaging only. Never contacts a release provider or obtains signing material.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const read = path => readFileSync(path, 'utf8');
const manifest = path => JSON.parse(read(path));
const pkg = manifest('package.json');
const lock = manifest('package-lock.json');
const extension = manifest('extension/manifest.json');
const name = 'Fetchly-' + pkg.version + '-portable-x64.exe';

// The extension manifest only accepts numeric components. A desktop beta keeps its numeric core.
const core = typeof pkg.version === 'string' ? pkg.version.replace(/-beta\.[1-9]\d{0,8}$/u, '') : '';
// An extension-only release may append a positive Chrome build revision to the desktop core.
const revision = typeof extension.version === 'string' && extension.version.startsWith(core + '.')
  ? extension.version.slice(core.length + 1) : '';
const aligned = extension.version === core || (/^[1-9]\d{0,4}$/u.test(revision) && Number(revision) <= 65535);
if (!/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/u.test(core) ||
    core.split('.').some(part => Number(part) > 65535) || core === '0.0.0' ||
    !aligned || lock.version !== pkg.version || lock.packages[''].version !== pkg.version) {
  throw Error('Align the desktop and lockfile versions and use their numeric core for the extension.');
}

// Check exact paths so a second, nested copy also requires a license review.
const reviewed = ['react', 'react-dom', 'scheduler', 'parse5-sax-parser', 'parse5', 'entities', 'yauzl', 'pend',
  '@fontsource/ibm-plex-sans', '@fontsource/ibm-plex-sans-arabic'];
const covered = new Set(reviewed.map(id => 'node_modules/' + id));
for (const [path, entry] of Object.entries(lock.packages)) {
  if (path && !entry.dev && !covered.has(path)) throw Error('Missing runtime dependency notice for ' + path);
}
const notices = ['Fetchly ' + pkg.version, read('LICENSE')];
for (const id of reviewed) {
  const dir = 'node_modules/' + id;
  const entry = manifest(join(dir, 'package.json'));
  const license = read(join(dir, 'LICENSE'));
  if (entry.name !== id || entry.version !== lock.packages[dir]?.version || !license.trim()) {
    throw Error('Verify the installed version and license for ' + id);
  }
  notices.push(id + ' ' + entry.version, license);
}
mkdirSync('out/notices', { recursive: true });
writeFileSync('out/notices/NOTICES.txt', notices.join('\n\n'));
process.stdout.write('Local package target ' + name + '\n');
