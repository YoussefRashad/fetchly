<!-- project-setup:begin id=local -->
# extension: local rules

Applies to work under `extension/` (the Chrome/Edge Manifest V3 extension). The root AGENTS.md still applies.

This is the client side of the browser-facing trust boundary, and it holds the pairing token. Treat every change
under `extension/src/**`, and every change to `extension/manifest.json`, as **sensitive**: the owner reviews the
diff line by line before it is committed. Read `src/main/server/AGENTS.md` too, because both sides share
`src/shared/protocol.ts`.

Rules, each enforced by the code or a spec today:

- Only service-worker code imports `src/lib/client.ts`, the extension's only way to talk to the app. The popup is
  DOM glue: it renders with `textContent` and holds no token logic (`popup.ts`; spec
  `tests/extension/manifest.test.ts`, "E8d"). The page-facing code (`content.ts`, `lib/contentModel.ts`) names no
  route, `Authorization`, `pairingId`, `fetch`, crypto or `indexedDB`, and `content.ts` imports only
  `contentModel`, `strings` and the shared protocol, text and i18n modules (same spec, "A3c wiring").
- The token is read from the store inside a call and held only in locals. It never appears in a `CallResult`, a
  thrown message, a log or a popup reply; only `pair`'s result hands the new token to the service worker, which
  stores it. Replies to the popup carry no token, `pairingId` or port (`client.ts`, `messages.ts`).
- Every call first sends `/v1/hello` with a fresh random nonce and checks the server's proof with WebCrypto
  (`helloInput`), and only then makes one request with `Authorization: Bearer <token>` (`client.ts`).
- Every message is checked for its sender and its exact key set, and a refused one causes no work:
  - Popup messages (`fetchly:status`, `fetchly:pair`, `fetchly:unpair`): the sender's id, `popup.html` URL and no
    tab are all checked (`fromPopup`, `messages.ts`).
  - Content-script messages (`fetchly:handoff`, `fetchly:poll`): this extension's id, an integer tab and frame id
    and an http(s) tab URL; a poll comes from frame 0 (`handoff.ts`). The content script accepts `fetchly:toast`
    and `fetchly:track` only from the worker. The hand-off URL is taken from the sender's tab or the menu click,
    never from the message. Details: `.ai/context/critical-modules.md`, "Extension".
- `lib/` files get `chrome.runtime`, `chrome.tabs`, `chrome.contextMenus`, `chrome.i18n`, `fetch`, WebCrypto,
  IndexedDB, the navigator, clocks and timers injected (`service-worker.ts` wires them; `content.ts` wires the
  page side). A lib file never names `chrome`, `document`, `window` or `indexedDB`.
- Never use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval(`, `new Function`, `DEFAULT_SERVER_PORT`,
  `chrome.storage`, `localStorage`, `onMessageExternal`, `onConnectExternal` or `console` under `extension/src`.
  The spec fails on each of them.
- The pairing record lives in IndexedDB (database `fetchly` v1, store `kv`, key `pairing`, `store.ts`), not in
  the extension storage API. A stored record of another shape reads as none and is deleted, so a change to
  `PairingRecord` un-pairs every installed browser. Treat it like a persisted-file change: specs first and the
  owner's review.
- `manifest.json` has ten keys: `permissions: ["contextMenus"]`, `host_permissions` for `http://127.0.0.1/*`,
  `http://*/*` and `https://*/*`, `incognito: "not_allowed"`, and one content script (`content.js`, every frame,
  `document_idle`). No `storage`, `cookies`, `webRequest`, `tabs`, `scripting` or `activeTab`, no optional
  permissions and no externally connectable pages. It stays LF-only (`.gitattributes`). Any new key or permission
  is a sensitive change with its spec.
- The build runs two passes (`npm run build:ext`). Pass 1 (`vite.config.mjs`) refuses an emitted `popup.html` with
  an inline script or an `on*=` handler attribute, and copies `manifest.json` byte for byte. Pass 2
  (`vite.content.config.mjs`) emits `content.js` as a classic script with no import or export; its source holds no
  route, `Authorization`, `pairingId` or proof label (`tests/extension/build.test.ts`). Do not weaken those checks.
- The content script draws only in closed shadow roots on XHTML `div` hosts, styled by a constructed stylesheet,
  and sets text with `textContent` only: no `<style>` element, `style` attribute or `cssText`
  (`tests/extension/build.test.ts`). A page can read a toast, so a toast shows only Fetchly's fixed texts.
- Popup, button, menu and toast texts exist in English and Arabic in `src/lib/strings.ts`
  (`tests/extension/strings.test.ts`).
- The wire protocol is `src/shared/protocol.ts`, shared with the server. A route, body key, limit or error token
  changes both sides and their specs together (`ERROR_TOKENS` in `client.ts` must list every `ErrorToken`).
- The design record is frozen: `docs/plans/2026-11-23-phase2-a2-*.md` for pairing and the popup (E-, N-, R2- and
  AM-numbers in comments point there) and `docs/plans/2026-11-2*-phase2-a3-*.md` for the hand-off (X-numbers,
  A3-Q and AM1 to AM5). Read them; do not edit them.

Tests: `tests/extension/*.test.ts`, with fakes for fetch, IndexedDB, the server and the clock. They run no browser.
Run only the specs you touch; the full suite runs under the shared lock (root AGENTS.md, Commands).
<!-- project-setup:end id=local -->
