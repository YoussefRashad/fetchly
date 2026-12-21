/**
 * The popup: DOM glue only. It feeds clicks to popupModel and renders its state with textContent. Every
 * request and every secret stays in the service worker (E8d).
 */
import { STORE_EDITION } from './lib/edition';
import { dirOf, resolveLang } from '../../src/shared/i18n';
import { createPopupModel, type ModelState } from './lib/popupModel';
import { pick } from './lib/strings';
import { viewOf } from './lib/view';

const locale = chrome.i18n.getUILanguage();
const lang = resolveLang('system', locale);
const t = pick(locale);
document.documentElement.lang = lang;
document.documentElement.dir = dirOf(lang);

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`popup.html has no #${id}`);
  return found as T;
}

const title = el('title');
const hint = el('hint');
const versionRow = el('version-row');
const version = el('version');
const form = el<HTMLFormElement>('pair-form');
const code = el<HTMLInputElement>('code');
const name = el<HTMLInputElement>('name');
const checkAgain = el<HTMLButtonElement>('check-again');
const pairAgain = el<HTMLButtonElement>('pair-again');
const unpair = el<HTMLButtonElement>('unpair');

el('version-label').textContent = t.version;
el('code-label').textContent = t.codeLabel;
el('name-label').textContent = t.nameLabel;
el('pair').textContent = t.pairButton;
checkAgain.setAttribute('aria-label', t.checkAgain);
checkAgain.title = t.checkAgain;
const bridge = el('bridge');
const wave = el('wave');
for (let i = 0; i < 11; i++) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  const y = 2 + i * 5;
  path.setAttribute('d', 'M0 27 C38 27 47 ' + (y * 1.7 - 19) + ' 93 27 S145 ' + (54 - y) + ' 186 27');
  path.setAttribute('opacity', String(0.38 + i / 20));
  wave.appendChild(path);
}
const privacy = document.createElement('strong');
privacy.textContent = t.privacy;
el('notice').append(privacy, STORE_EDITION ? t.storeNotice : t.fullNotice);
pairAgain.textContent = t.pairAgain;
unpair.textContent = t.unpair;

function render(s: ModelState): void {
  const v = viewOf(s.reply, t);
  title.textContent = v.title;
  const connected = s.reply.state === 'connected';
  bridge.hidden = !connected || s.formOpen;
  const guide = s.formOpen || v.hint === t.notPairedHint ? t.pairGuide : connected ? t.connectedGuide : '';
  hint.textContent = v.hint && v.hint !== t.notPairedHint ? v.hint : guide;
  hint.hidden = !hint.textContent;
  const appVersion = s.reply.state === 'connected' ? s.reply.appVersion : undefined;
  version.textContent = appVersion ?? '';
  versionRow.hidden = appVersion === undefined;
  form.hidden = !(v.showForm || s.formOpen);
  unpair.hidden = !v.showUnpair;
  checkAgain.hidden = !s.showCheckAgain;
  pairAgain.hidden = !s.showPairAgain || !form.hidden;
  // A status refresh briefly hides the form. Keep unsent input through that transition.
  if (connected && form.hidden) code.value = '';
}

const model = createPopupModel({
  send: (msg) => chrome.runtime.sendMessage(msg),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => {
    if (typeof handle === 'number') clearTimeout(handle);
  },
  onChange: render,
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const draft = code.value;
  code.value = '';
  model.submit(draft, name.value);
});
checkAgain.addEventListener('click', () => model.checkAgain());
pairAgain.addEventListener('click', () => {
  model.pairAgain();
  code.focus();
});
unpair.addEventListener('click', () => {
  code.value = '';
  model.unpair();
});

model.open();
