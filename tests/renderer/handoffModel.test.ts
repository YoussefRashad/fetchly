// A3 Task T8 (plan 4.5, 10, N12, G8): the pure model of src/renderer/src/handoffModel.ts, which decides what the window does with an
// offer, and the reason text main sends when a hand-off id is gone (A3b, section 10), in both languages.
//
// Enumeration (4.5, the model table; rows are checked from the top, so each row is a case and each order that matters is a case):
//   1. offer null                                     -> none
//   2. the same handoffId is already open             -> none
//   3. the install screen is showing                  -> decline(id)
//   4. a hand-off dialog with another handoffId open  -> replace(offer)   (the old dialog closes with no handoffClose)
//   5. the app's own add dialog is open               -> decline(id)
//   6. a pasted-link probe is running, no dialog      -> open(offer)      (the pasted probe's result is dropped when it arrives)
//   7. Settings is open                               -> open(offer)
//   8. idle                                           -> open(offer)
//   The four actions: none, decline, replace, open. The four facts of the state: installScreen, adding, pastedProbe, settingsOpen;
//   SPACE below is every combination of them (32 states) against a null offer and a new offer, compared with ORACLE, which is the
//   table written out once more as code.
//
// TEST CONTRACT (the plan names onOffer, the eight rows and the four actions, not the shape of the state or of an action, nor how
// a pasted probe that resolves later is dropped; the specs fix these, the implementation matches them):
//   src/renderer/src/handoffModel.ts is pure: no React, no window, no fetchly.
//     interface ModelState {
//       installScreen: boolean;                        // the install screen is showing (no main window content)
//       adding: { handoffId: string | null } | null;   // the add dialog: null = none; a null handoffId = the app's own dialog
//       pastedProbe: boolean;                          // a pasted-link probe is running
//       settingsOpen: boolean;
//     }
//     type ModelAction =
//       | { kind: 'none' }
//       | { kind: 'decline'; id: string }              // id = the offer's handoffId
//       | { kind: 'replace'; offer: HandoffOffer }
//       | { kind: 'open'; offer: HandoffOffer };
//     onOffer(state: ModelState, offer: HandoffOffer | null): ModelAction
//     onPastedProbe(state: ModelState): 'open' | 'drop'  // the pasted probe resolved: 'drop' while a hand-off dialog is open
//   The reason text is `S.reasons[HANDOFF_GONE]` in both languages, reached through errorText(coded 'linkProblem') (plan 10 and
//   src/shared/errors.ts: kind 'reason').
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { errorText } from '../../src/renderer/src/errors';
import { knownReason, reasonText } from '../../src/renderer/src/format';
import { onOffer, onPastedProbe, type ModelAction, type ModelState } from '../../src/renderer/src/handoffModel';
import { EN, S, setLanguage } from '../../src/renderer/src/strings';
import { AR } from '../../src/renderer/src/strings.ar';
import type { HandoffOffer } from '../../src/shared/types';

const OFFER: HandoffOffer = { handoffId: 'H000000000000000000002', url: 'https://a.example/watch?v=1', probe: { kind: 'media', title: 'Talk', thumbnail: null, heights: [1080] } };
const OTHER_ID = 'H000000000000000000009';

const IDLE: ModelState = { installScreen: false, adding: null, pastedProbe: false, settingsOpen: false };
const state = (over: Partial<ModelState> = {}): ModelState => ({ ...IDLE, ...over });
const OWN_DIALOG = { handoffId: null };
const SAME_DIALOG = { handoffId: OFFER.handoffId };
const OTHER_DIALOG = { handoffId: OTHER_ID };

const NONE: ModelAction = { kind: 'none' };
const decline = (id = OFFER.handoffId): ModelAction => ({ kind: 'decline', id });
const open = (offer: HandoffOffer = OFFER): ModelAction => ({ kind: 'open', offer });
const replace = (offer: HandoffOffer = OFFER): ModelAction => ({ kind: 'replace', offer });

describe('onOffer: every row of the table (4.5)', () => {
  it('row 1: a null offer is none, whatever the state', () => {
    for (const s of [IDLE, state({ installScreen: true }), state({ adding: OWN_DIALOG }), state({ adding: SAME_DIALOG }), state({ adding: OTHER_DIALOG }), state({ pastedProbe: true }), state({ settingsOpen: true })]) {
      expect(onOffer(s, null)).toStrictEqual(NONE);
    }
  });

  it('row 2: the same handoffId already open is none, for any other fact of the state', () => {
    expect(onOffer(state({ adding: SAME_DIALOG }), OFFER)).toStrictEqual(NONE);
    expect(onOffer(state({ adding: SAME_DIALOG, settingsOpen: true }), OFFER)).toStrictEqual(NONE);
    expect(onOffer(state({ adding: SAME_DIALOG, pastedProbe: true }), OFFER)).toStrictEqual(NONE);
  });

  it('row 2 compares the id, not the object: a second take gives an equal offer that is not the same object', () => {
    const again: HandoffOffer = { ...OFFER, probe: { ...OFFER.probe } };
    expect(again).not.toBe(OFFER);
    expect(onOffer(state({ adding: SAME_DIALOG }), again)).toStrictEqual(NONE);
  });

  it('row 3: the install screen declines the offer by its id', () => {
    expect(onOffer(state({ installScreen: true }), OFFER)).toStrictEqual(decline());
  });

  it('row 4: another hand-off dialog open is replaced by the new offer', () => {
    expect(onOffer(state({ adding: OTHER_DIALOG }), OFFER)).toStrictEqual(replace());
  });

  it('row 5: the app\'s own add dialog open declines the offer by its id', () => {
    expect(onOffer(state({ adding: OWN_DIALOG }), OFFER)).toStrictEqual(decline());
  });

  it('row 6: a pasted-link probe running, with no dialog, opens the offer', () => {
    expect(onOffer(state({ pastedProbe: true }), OFFER)).toStrictEqual(open());
  });

  it('row 7: Settings open, opens the offer above it (A3-Q11)', () => {
    expect(onOffer(state({ settingsOpen: true }), OFFER)).toStrictEqual(open());
  });

  it('row 8: idle opens the offer', () => {
    expect(onOffer(IDLE, OFFER)).toStrictEqual(open());
  });

  it('open, replace and decline carry the offer\'s own object and id, not a copy of other values', () => {
    const o = onOffer(IDLE, OFFER);
    expect(o.kind === 'open' && o.offer).toBe(OFFER);
    const r = onOffer(state({ adding: OTHER_DIALOG }), OFFER);
    expect(r.kind === 'replace' && r.offer).toBe(OFFER);
    const d = onOffer(state({ installScreen: true }), OFFER);
    expect(d.kind === 'decline' && d.id).toBe(OFFER.handoffId);
  });
});

describe('onOffer: the order of the rows (checked from the top)', () => {
  it('the install screen wins over an open dialog: another hand-off dialog is declined, not replaced', () => {
    expect(onOffer(state({ installScreen: true, adding: OTHER_DIALOG }), OFFER)).toStrictEqual(decline());
  });

  it('the install screen wins over the app\'s own dialog (both decline, by row 3)', () => {
    expect(onOffer(state({ installScreen: true, adding: OWN_DIALOG }), OFFER)).toStrictEqual(decline());
  });

  it('the install screen wins over a pasted probe, and over Settings', () => {
    expect(onOffer(state({ installScreen: true, pastedProbe: true }), OFFER)).toStrictEqual(decline());
    expect(onOffer(state({ installScreen: true, settingsOpen: true }), OFFER)).toStrictEqual(decline());
  });

  it('a null offer wins over the install screen (row 1 first)', () => {
    expect(onOffer(state({ installScreen: true }), null)).toStrictEqual(NONE);
    expect(onOffer(state({ installScreen: true, adding: OTHER_DIALOG }), null)).toStrictEqual(NONE);
  });

  it('the same id open wins over the install screen (row 2 before row 3)', () => {
    expect(onOffer(state({ installScreen: true, adding: SAME_DIALOG }), OFFER)).toStrictEqual(NONE);
  });

  it('another hand-off dialog wins over Settings and over a pasted probe: it is replaced', () => {
    expect(onOffer(state({ adding: OTHER_DIALOG, settingsOpen: true }), OFFER)).toStrictEqual(replace());
    expect(onOffer(state({ adding: OTHER_DIALOG, pastedProbe: true }), OFFER)).toStrictEqual(replace());
  });

  it('the app\'s own dialog wins over Settings and over a pasted probe: it declines', () => {
    expect(onOffer(state({ adding: OWN_DIALOG, settingsOpen: true }), OFFER)).toStrictEqual(decline());
    expect(onOffer(state({ adding: OWN_DIALOG, pastedProbe: true }), OFFER)).toStrictEqual(decline());
  });

  it('a dialog of the app\'s own, with an id that merely looks like an offer\'s, is still the app\'s own: its handoffId is null', () => {
    expect(onOffer(state({ adding: { handoffId: null } }), OFFER)).toStrictEqual(decline());
  });
});

describe('onOffer: every state against the table', () => {
  /** The table of 4.5 as code, in the order of its rows. */
  function ORACLE(s: ModelState, offer: HandoffOffer | null): ModelAction {
    if (offer === null) return NONE;
    if (s.adding !== null && s.adding.handoffId === offer.handoffId) return NONE;
    if (s.installScreen) return { kind: 'decline', id: offer.handoffId };
    if (s.adding !== null && s.adding.handoffId !== null) return { kind: 'replace', offer };
    if (s.adding !== null) return { kind: 'decline', id: offer.handoffId };
    return { kind: 'open', offer };
  }

  const SPACE: ModelState[] = [];
  for (const installScreen of [false, true]) {
    for (const adding of [null, OWN_DIALOG, SAME_DIALOG, OTHER_DIALOG]) {
      for (const pastedProbe of [false, true]) {
        for (const settingsOpen of [false, true]) SPACE.push({ installScreen, adding, pastedProbe, settingsOpen });
      }
    }
  }

  it('has 32 states', () => {
    expect(SPACE).toHaveLength(32);
  });

  it.each(SPACE.map((s) => [JSON.stringify(s), s] as const))('%s: a new offer and a null offer give what the table gives', (_name, s) => {
    expect(onOffer(s, OFFER)).toStrictEqual(ORACLE(s, OFFER));
    expect(onOffer(s, null)).toStrictEqual(ORACLE(s, null));
  });

  it('replace never yields a handoffClose: the only kinds are none, decline, replace and open, and a replace holds only the offer', () => {
    const kinds = new Set<string>();
    for (const s of SPACE) {
      for (const offer of [OFFER, null]) {
        const a = onOffer(s, offer);
        kinds.add(a.kind);
        if (a.kind === 'replace') expect(Object.keys(a).sort()).toEqual(['kind', 'offer']);
        if (a.kind === 'open') expect(Object.keys(a).sort()).toEqual(['kind', 'offer']);
        if (a.kind === 'decline') expect(Object.keys(a).sort()).toEqual(['id', 'kind']);
        if (a.kind === 'none') expect(Object.keys(a)).toEqual(['kind']);
        expect(JSON.stringify(a)).not.toMatch(/close/iu);
      }
    }
    expect([...kinds].sort()).toEqual(['decline', 'none', 'open', 'replace']);
  });

  it('is pure: it changes neither argument, gives the same answer twice, and reads nothing else', () => {
    for (const s of SPACE) {
      const copy = JSON.parse(JSON.stringify(s)) as ModelState;
      const frozen = Object.freeze({ ...s, adding: s.adding === null ? null : Object.freeze({ ...s.adding }) });
      const offer = Object.freeze({ ...OFFER });
      const first = onOffer(frozen, offer);
      expect(onOffer(frozen, offer)).toStrictEqual(first);
      expect(s).toStrictEqual(copy);
    }
  });

  it('every offer of a new handoffId is judged on its own id: the same dialog with another id opened is a replace, not none', () => {
    const next: HandoffOffer = { ...OFFER, handoffId: OTHER_ID };
    expect(onOffer(state({ adding: SAME_DIALOG }), next)).toStrictEqual(replace(next));
  });
});

describe('the source of the model', () => {
  it('is pure: no React, no window, no fetchly, and no handoffClose (a replace closes the old dialog without one)', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'renderer', 'src', 'handoffModel.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]react['"]/u);
    expect(src).not.toMatch(/\bwindow\b/u);
    expect(src).not.toMatch(/\bfetchly\b/u);
    expect(src).not.toMatch(/handoffClose/u);
    expect(src).not.toMatch(/from\s+['"]electron['"]/u);
  });
});

describe('onPastedProbe: a pasted probe that resolves after an offer was opened is dropped (row 6)', () => {
  it('opens the add dialog when no dialog is open', () => {
    expect(onPastedProbe(IDLE)).toBe('open');
    expect(onPastedProbe(state({ pastedProbe: true }))).toBe('open');
    expect(onPastedProbe(state({ pastedProbe: true, settingsOpen: true }))).toBe('open');
  });

  it('is dropped once a hand-off dialog is open: the offer opened while the probe ran', () => {
    const afterOpen = state({ pastedProbe: true, adding: { handoffId: OFFER.handoffId } });
    expect(onPastedProbe(afterOpen)).toBe('drop');
    expect(onPastedProbe(state({ adding: OTHER_DIALOG }))).toBe('drop');
  });

  it('is not dropped while the app\'s own add dialog is open (its handoffId is null): it opens, and replaces that dialog, so the pasted link is not lost', () => {
    // App.tsx answers a probed link with setAdding, which replaces any dialog, and UrlBar clears the bar before it calls onProbed.
    expect(onPastedProbe({ ...IDLE, adding: { handoffId: null }, pastedProbe: true })).toBe('open');
    expect(onPastedProbe(state({ adding: OWN_DIALOG }))).toBe('open');
    expect(onPastedProbe(state({ adding: OWN_DIALOG, pastedProbe: true, settingsOpen: true }))).toBe('open');
  });

  it('follows from onOffer: row 6 opens the offer, and the state that results drops the probe', () => {
    const running = state({ pastedProbe: true });
    const action = onOffer(running, OFFER);
    expect(action).toStrictEqual(open());
    const after: ModelState = { ...running, adding: { handoffId: OFFER.handoffId } };
    expect(onPastedProbe(after)).toBe('drop');
  });

  it('is pure and gives the same answer twice', () => {
    const s = state({ adding: SAME_DIALOG });
    const copy = JSON.stringify(s);
    expect(onPastedProbe(s)).toBe(onPastedProbe(s));
    expect(JSON.stringify(s)).toBe(copy);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// Section 10, A3b: the text main sends when the id is gone, and its Arabic.

describe('the reason text of a hand-off that is no longer open (X9, 10)', () => {
  afterEach(() => setLanguage('en'));

  const HANDOFF_GONE = 'This link from the browser is no longer open. Send it again from the browser.';
  const ARABIC = 'هذا الرابط المرسل من المتصفح لم يعد مفتوحًا. أرسله مرة أخرى من المتصفح.';

  it('is a key of EN.reasons, spelled as main sends it, and English shows it as it is', () => {
    expect(Object.hasOwn(EN.reasons, HANDOFF_GONE)).toBe(true);
    expect(knownReason(HANDOFF_GONE)).toBe(HANDOFF_GONE);
    expect(reasonText(HANDOFF_GONE)).toBe(HANDOFF_GONE);
  });

  it('has the Arabic text of the plan, and the same key in AR.reasons', () => {
    expect(Object.hasOwn(AR.reasons, HANDOFF_GONE)).toBe(true);
    expect((AR.reasons as Record<string, string>)[HANDOFF_GONE]).toBe(ARABIC);
    setLanguage('ar');
    expect(knownReason(HANDOFF_GONE)).toBe(ARABIC);
    expect(S.reasons[HANDOFF_GONE as keyof typeof S.reasons]).toBe(ARABIC);
  });

  it('follows the error-code scheme: coded linkProblem (a reason token), the window shows the text in the language in use', () => {
    const failure = { error: HANDOFF_GONE, code: 'linkProblem' as const };
    expect(errorText(failure)).toBe(HANDOFF_GONE);
    setLanguage('ar');
    expect(errorText(failure)).toBe(ARABIC);
    setLanguage('en');
    expect(errorText(failure)).toBe(HANDOFF_GONE);
  });

  it('the Arabic text is not the English text, uses Western digits only and never says تحميل', () => {
    expect(ARABIC).not.toMatch(/[٠-٩۰-۹]/u);
    expect(ARABIC).not.toContain('تحميل');
    expect(ARABIC).not.toBe(HANDOFF_GONE);
  });
});
