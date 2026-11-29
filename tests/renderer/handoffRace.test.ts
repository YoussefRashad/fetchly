// A3b-1 (A3b review run 3, BLOCKING; plan 4.5 row 6) and NB1 (same review, fixed now): two races between the hand-off dialog and what
// else the window is doing, pinned through pure functions of src/renderer/src/handoffModel.ts. The renderer specs run in a node
// environment with no DOM, so the glue of App.tsx is described below as a small simulation that calls the pure functions in the order
// the contract names; a last block reads App.tsx to check the glue does call them.
//
// Superseded in part by tests/renderer/handoffRemount.test.ts (A3b-1, remount variant): there the glue passes a per-start token to the end
// signal and to onPastedProbe, so a probe that settles after a newer start is ignored. The cases below stay valid: with one probe in flight
// its token is always the latest, and onPastedProbe(state, track) without a token keeps its meaning.
//
// A3b-1. Sequence: a slow pasted probe starts; a browser offer opens its dialog; that dialog is closed (Close, or a successful Add);
// only then does the pasted probe settle. Today onPastedProbe sees no dialog open and answers 'open': the pasted dialog opens and the
// bar is cleared. Row 6 says the offer wins: "the pasted probe's result is dropped when it arrives and the link stays in the bar", even
// when the hand-off dialog has closed by then. A pasted probe that starts AFTER the offer opened is not that probe and opens as always.
//
// NB1. Sequence: hand-off dialog X shows and has asked main `handoffShown(X)`; offer Y replaces it (openAdding records Y at once); before
// React commits, X's acknowledgement settles `false` (or rejects) and X's `onClose` runs. It closed whatever dialog was open then, so Y
// vanished. A close is now conditional on the id of the dialog that asked for it, and never closes a dialog with another id or the
// pasted dialog. The same holds for a late "Add succeeded" of the old dialog.
//
// TEST CONTRACT (the review fixes the behaviour, not the shapes; the specs fix these, the implementation matches them). All additions
// go into src/renderer/src/handoffModel.ts, which stays pure (no React, no window, no fetchly); ModelState and ModelAction do NOT change,
// and `onPastedProbe(state)` called with one argument keeps its meaning (tests/renderer/handoffModel.test.ts). That spec also reads the
// SOURCE of handoffModel.ts and rejects a React import and the words `window`, `fetchly`, `handoffClose` and `electron` anywhere in it,
// comments included: the new code and its comments say "the app", never "the window".
//
//   type PasteTrack                  An OPAQUE immutable value: what the window remembers about the pasted-link probe it started last.
//                                    The specs never read its fields. Every function below returns a new value and never changes an
//                                    argument (the specs pass deeply frozen values). Any serializable plain shape does.
//   const NO_PASTE: PasteTrack       The value before any pasted probe started.
//   pasteStarted(track: PasteTrack): PasteTrack
//                                    A pasted-link probe starts (UrlBar `onProbing(true)`). The result is "that probe, not superseded":
//                                    whatever happened before is forgotten, so a fresh paste is never dropped for an old offer.
//   offerApplied(track: PasteTrack, action: ModelAction): PasteTrack
//                                    The window applied the action onOffer gave. `open` and `replace` (a hand-off dialog opened) supersede
//                                    the pasted probe that is running. `none` and `decline` (no dialog opened) return an equal track. An
//                                    offer that opens when no pasted probe ever started supersedes nothing.
//   onPastedProbe(state: ModelState, track?: PasteTrack): 'open' | 'drop'
//                                    The pasted probe settled with a usable result (UrlBar `onProbed`; it is called once per probe, with
//                                    the track as it is then). 'drop' when a hand-off dialog is open (as before) OR the probe `track`
//                                    holds was superseded, in every state of the window. Otherwise 'open'. `track` defaults to NO_PASTE.
//                                    A probe that fails calls neither onProbed nor onPastedProbe; its supersede mark is forgotten by
//                                    the next pasteStarted.
//   onDialogClosed<T extends { handoffId: string | null }>(adding: T | null, handoffId: string | null): T | null
//                                    The parent's close, for use as `setAdding((cur) => onDialogClosed(cur, id))` and for the model ref:
//                                    `null` when `adding` is the dialog with exactly this handoffId (`null` is the pasted dialog's id);
//                                    otherwise the same `adding` object, unchanged (the same reference, never a copy), also when
//                                    `adding` is null. Strict equality: no prefix, case or whitespace folding, and '' is not null.
//   Glue (App.tsx), checked by the last block: UrlBar `onProbing(true)` calls pasteStarted; every action onOffer gave goes through
//   offerApplied before it is applied; `onProbed` calls onPastedProbe(model, track); every dialog close goes through onDialogClosed with
//   the handoffId of the dialog that asked for it, so App.tsx has no unconditional `setAdding(null)`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  NO_PASTE,
  offerApplied,
  onDialogClosed,
  onOffer,
  onPastedProbe,
  pasteStarted,
  type ModelAction,
  type ModelState,
  type PasteTrack,
} from '../../src/renderer/src/handoffModel';
import type { HandoffOffer } from '../../src/shared/types';

const OFFER_A: HandoffOffer = { handoffId: 'A'.repeat(22), url: 'https://a.example/watch?v=1', probe: { kind: 'media', title: 'Talk', thumbnail: null, heights: [1080] } };
const OFFER_B: HandoffOffer = { handoffId: 'B'.repeat(22), url: 'https://a.example/watch?v=2', probe: { kind: 'media', title: 'Other', thumbnail: null, heights: [720] } };
const LINK = 'https://pasted.example/watch?v=9';
const LINK_2 = 'https://pasted.example/watch?v=10';

const IDLE: ModelState = { installScreen: false, adding: null, pastedProbe: false, settingsOpen: false };
const state = (over: Partial<ModelState> = {}): ModelState => ({ ...IDLE, ...over });
const OWN_DIALOG = { handoffId: null };

const OPEN_A: ModelAction = { kind: 'open', offer: OFFER_A };
const REPLACE_B: ModelAction = { kind: 'replace', offer: OFFER_B };
const DECLINE_A: ModelAction = { kind: 'decline', id: OFFER_A.handoffId };
const NONE: ModelAction = { kind: 'none' };

function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === 'object') {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

/** What a dialog is, as App keeps it: the model reads only its handoffId. */
interface Dialog {
  handoffId: string | null;
  url: string;
}

/**
 * The glue of App.tsx and UrlBar.tsx as the contract describes it, over the pure functions only. Each method is one event of the
 * window; `bar` is the text of the URL bar (UrlBar clears it only when onProbed answered true).
 */
function makeWindow(opts: { installScreen?: boolean; settingsOpen?: boolean; dialog?: Dialog | null } = {}) {
  let track: PasteTrack = NO_PASTE;
  let dialog: Dialog | null = opts.dialog ?? null;
  let pasting = false;
  let bar = '';
  const model = (): ModelState => ({
    installScreen: opts.installScreen ?? false,
    adding: dialog === null ? null : { handoffId: dialog.handoffId },
    pastedProbe: pasting,
    settingsOpen: opts.settingsOpen ?? false,
  });
  return {
    get dialog(): Dialog | null {
      return dialog;
    },
    get bar(): string {
      return bar;
    },
    get track(): PasteTrack {
      return track;
    },
    /** The user submitted a link: UrlBar calls onProbing(true) and starts the probe. */
    startPaste(link: string): void {
      bar = link;
      pasting = true;
      track = pasteStarted(track);
    },
    /** An offer arrives (a take): the model decides, the glue records the action, then applies it. */
    offer(o: HandoffOffer | null): ModelAction {
      const action = onOffer(model(), o);
      track = offerApplied(track, action);
      if (action.kind === 'open' || action.kind === 'replace') dialog = { handoffId: action.offer.handoffId, url: action.offer.url };
      return action;
    },
    /** A dialog asked to close: Close, a successful Add, or an acknowledgement that came back false or rejected. */
    closeDialog(id: string | null): void {
      dialog = onDialogClosed(dialog, id);
    },
    /** The pasted probe settled with a usable result: UrlBar calls onProbing(false), then onProbed(link, probe). */
    settlePaste(): boolean {
      pasting = false;
      if (onPastedProbe(model(), track) === 'drop') return false;
      dialog = { handoffId: null, url: bar };
      bar = '';
      return true;
    },
    /** The pasted probe failed: onProbing(false), no onProbed. */
    failPaste(): void {
      pasting = false;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// A3b-1

describe('a pasted probe that an offer superseded is dropped when it settles, even after the hand-off dialog closed (A3b-1, row 6)', () => {
  it('the review\'s sequence, Close: paste, offer opens, the dialog is closed, the probe settles: dropped, the link stays in the bar, no dialog opens', () => {
    const w = makeWindow();
    w.startPaste(LINK);
    expect(w.offer(OFFER_A)).toStrictEqual(OPEN_A);
    expect(w.dialog?.handoffId).toBe(OFFER_A.handoffId);
    w.closeDialog(OFFER_A.handoffId);
    expect(w.dialog).toBeNull();
    expect(w.settlePaste()).toBe(false);
    expect(w.dialog).toBeNull();
    expect(w.bar).toBe(LINK);
  });

  it('the same, a successful Add: the add closes the hand-off dialog, then the probe settles: dropped, the link stays in the bar', () => {
    const w = makeWindow();
    w.startPaste(LINK);
    w.offer(OFFER_A);
    w.closeDialog(OFFER_A.handoffId); // AddDialog.submit: res.ok -> onClose()
    expect(w.dialog).toBeNull();
    expect(w.settlePaste()).toBe(false);
    expect(w.dialog).toBeNull();
    expect(w.bar).toBe(LINK);
  });

  it('the offer\'s dialog still open when the probe settles: dropped as before, and the link stays', () => {
    const w = makeWindow();
    w.startPaste(LINK);
    w.offer(OFFER_A);
    expect(w.settlePaste()).toBe(false);
    expect(w.dialog?.handoffId).toBe(OFFER_A.handoffId);
    expect(w.bar).toBe(LINK);
  });

  it('a NEW paste after that opens normally: the pasted dialog opens and the bar is cleared', () => {
    const w = makeWindow();
    w.startPaste(LINK);
    w.offer(OFFER_A);
    w.closeDialog(OFFER_A.handoffId);
    expect(w.settlePaste()).toBe(false);
    w.startPaste(LINK_2);
    expect(w.settlePaste()).toBe(true);
    expect(w.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });
    expect(w.bar).toBe('');
  });

  it('a paste that starts after the offer\'s dialog closed was not running when it opened: it opens', () => {
    const w = makeWindow();
    w.offer(OFFER_A);
    w.closeDialog(OFFER_A.handoffId);
    w.startPaste(LINK);
    expect(w.settlePaste()).toBe(true);
    expect(w.dialog?.handoffId).toBeNull();
    expect(w.bar).toBe('');
  });

  it('a paste that starts while the offer\'s dialog is open is not superseded by it: dropped while that dialog is open, opens once it closed', () => {
    const open = makeWindow();
    open.offer(OFFER_A);
    open.startPaste(LINK);
    expect(open.settlePaste()).toBe(false);
    expect(open.bar).toBe(LINK);

    const closed = makeWindow();
    closed.offer(OFFER_A);
    closed.startPaste(LINK);
    closed.closeDialog(OFFER_A.handoffId);
    expect(closed.settlePaste()).toBe(true);
    expect(closed.dialog?.handoffId).toBeNull();
    expect(closed.bar).toBe('');
  });

  it('a superseded probe that FAILS leaves nothing behind: the next paste opens normally', () => {
    const w = makeWindow();
    w.startPaste(LINK);
    w.offer(OFFER_A);
    w.closeDialog(OFFER_A.handoffId);
    w.failPaste();
    w.startPaste(LINK_2);
    expect(w.settlePaste()).toBe(true);
    expect(w.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });
  });

  it('a fresh paste is superseded by an offer that comes after it, however many times the window dropped one before', () => {
    const w = makeWindow();
    for (let i = 0; i < 3; i += 1) {
      w.startPaste(LINK);
      w.offer(OFFER_A);
      w.closeDialog(OFFER_A.handoffId);
      expect(w.settlePaste(), `round ${i}`).toBe(false);
    }
    w.startPaste(LINK);
    expect(w.settlePaste()).toBe(true);
  });

  it('two offers during one probe: both dialogs closed, the probe is still dropped', () => {
    const w = makeWindow();
    w.startPaste(LINK);
    w.offer(OFFER_A);
    w.closeDialog(OFFER_A.handoffId);
    w.offer(OFFER_B);
    w.closeDialog(OFFER_B.handoffId);
    expect(w.settlePaste()).toBe(false);
    expect(w.bar).toBe(LINK);
  });

  it('an offer that replaces another hand-off dialog during the probe supersedes it too (a replace is an opening)', () => {
    // The paste starts while A's dialog is open (so A alone does not supersede it); B then replaces A, and B is an opening during the probe.
    const w = makeWindow();
    w.offer(OFFER_A);
    w.startPaste(LINK);
    expect(w.offer(OFFER_B)).toStrictEqual(REPLACE_B);
    w.closeDialog(OFFER_B.handoffId);
    expect(w.dialog).toBeNull();
    expect(w.settlePaste()).toBe(false);
    expect(w.bar).toBe(LINK);
  });

  it('an offer the window declines opens no dialog and does not supersede the probe: the paste opens', () => {
    const own = makeWindow({ dialog: { handoffId: null, url: LINK } });
    own.startPaste(LINK_2);
    expect(own.offer(OFFER_A)).toStrictEqual(DECLINE_A); // the app's own dialog is open: decline
    expect(own.settlePaste()).toBe(true);
    expect(own.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });

    const install = makeWindow({ installScreen: true });
    install.startPaste(LINK);
    expect(install.offer(OFFER_A)).toStrictEqual(DECLINE_A);
    expect(install.settlePaste()).toBe(true);
  });

  it('a null offer, and the same offer taken twice while its dialog is open, supersede nothing beyond the one opening', () => {
    const w = makeWindow();
    w.startPaste(LINK);
    expect(w.offer(null)).toStrictEqual(NONE);
    expect(w.settlePaste()).toBe(true); // a null take is no opening

    const again = makeWindow();
    again.startPaste(LINK);
    again.offer(OFFER_A);
    expect(again.offer(OFFER_A)).toStrictEqual(NONE);
    again.closeDialog(OFFER_A.handoffId);
    expect(again.settlePaste()).toBe(false); // but the first opening did
  });

  it('Settings open, the offer opens above it and still supersedes the paste', () => {
    const w = makeWindow({ settingsOpen: true });
    w.startPaste(LINK);
    w.offer(OFFER_A);
    w.closeDialog(OFFER_A.handoffId);
    expect(w.settlePaste()).toBe(false);
  });
});

describe('the pure functions behind it (A3b-1)', () => {
  // Made in beforeEach, not at collection, so that each case fails on its own while the functions do not exist.
  let started: PasteTrack;
  let superseded: PasteTrack;
  beforeEach(() => {
    started = pasteStarted(NO_PASTE);
    superseded = offerApplied(started, OPEN_A);
  });

  it('NO_PASTE and a started probe are not superseded: onPastedProbe says what it said before (open unless a hand-off dialog is open)', () => {
    for (const t of [NO_PASTE, started]) {
      expect(onPastedProbe(IDLE, t)).toBe('open');
      expect(onPastedProbe(state({ adding: OWN_DIALOG }), t)).toBe('open');
      expect(onPastedProbe(state({ adding: { handoffId: OFFER_A.handoffId } }), t)).toBe('drop');
    }
  });

  it('open and replace supersede a started probe; none and decline do not', () => {
    expect(onPastedProbe(IDLE, offerApplied(started, OPEN_A))).toBe('drop');
    expect(onPastedProbe(IDLE, offerApplied(started, REPLACE_B))).toBe('drop');
    expect(onPastedProbe(IDLE, offerApplied(started, NONE))).toBe('open');
    expect(onPastedProbe(IDLE, offerApplied(started, DECLINE_A))).toBe('open');
  });

  it('none and decline give back an equal track', () => {
    for (const t of [NO_PASTE, started, superseded]) {
      expect(offerApplied(t, NONE)).toStrictEqual(t);
      expect(offerApplied(t, DECLINE_A)).toStrictEqual(t);
    }
  });

  it('the mark is gone after pasteStarted: a restarted probe is not superseded, and a later offer supersedes it again', () => {
    expect(onPastedProbe(IDLE, superseded)).toBe('drop');
    const restarted = pasteStarted(superseded);
    expect(onPastedProbe(IDLE, restarted)).toBe('open');
    expect(onPastedProbe(IDLE, offerApplied(restarted, REPLACE_B))).toBe('drop');
  });

  it('an offer that opens when no pasted probe ever started supersedes nothing: the first probe afterwards opens', () => {
    const afterOffer = offerApplied(NO_PASTE, OPEN_A);
    expect(onPastedProbe(IDLE, pasteStarted(afterOffer))).toBe('open');
  });

  it('a superseded probe is dropped in every state of the window; any other probe answers as the one-argument form does', () => {
    const SPACE: ModelState[] = [];
    for (const installScreen of [false, true]) {
      for (const adding of [null, OWN_DIALOG, { handoffId: OFFER_A.handoffId }, { handoffId: OFFER_B.handoffId }]) {
        for (const pastedProbe of [false, true]) {
          for (const settingsOpen of [false, true]) SPACE.push({ installScreen, adding, pastedProbe, settingsOpen });
        }
      }
    }
    expect(SPACE).toHaveLength(32);
    const notSuperseded: [string, PasteTrack][] = [
      ['NO_PASTE', NO_PASTE],
      ['started', started],
      ['started, then declined', offerApplied(started, DECLINE_A)],
      ['started, then none', offerApplied(started, NONE)],
      ['superseded, then restarted', pasteStarted(superseded)],
    ];
    const supersededTracks: [string, PasteTrack][] = [
      ['opened', superseded],
      ['replaced', offerApplied(started, REPLACE_B)],
      ['opened, then declined', offerApplied(superseded, DECLINE_A)],
      ['opened twice', offerApplied(superseded, OPEN_A)],
    ];
    for (const s of SPACE) {
      const before = onPastedProbe(s);
      expect(before).toBe(s.adding !== null && s.adding.handoffId !== null ? 'drop' : 'open');
      for (const [name, t] of notSuperseded) expect(onPastedProbe(s, t), `${name} in ${JSON.stringify(s)}`).toBe(before);
      for (const [name, t] of supersededTracks) expect(onPastedProbe(s, t), `${name} in ${JSON.stringify(s)}`).toBe('drop');
    }
  });

  it('the one-argument form is the NO_PASTE form (the existing contract of onPastedProbe)', () => {
    for (const s of [IDLE, state({ adding: OWN_DIALOG }), state({ adding: { handoffId: OFFER_A.handoffId } }), state({ pastedProbe: true })]) {
      expect(onPastedProbe(s)).toBe(onPastedProbe(s, NO_PASTE));
    }
  });

  it('the functions are pure: frozen arguments are accepted and unchanged, and an old track keeps its meaning', () => {
    const frozenStart = deepFreeze(pasteStarted(deepFreeze(NO_PASTE)));
    const before = structuredClone(frozenStart);
    const after = offerApplied(frozenStart, OPEN_A);
    expect(frozenStart).toStrictEqual(before);
    expect(onPastedProbe(IDLE, frozenStart)).toBe('open');
    expect(onPastedProbe(IDLE, after)).toBe('drop');
    expect(onPastedProbe(IDLE, pasteStarted(deepFreeze(after)))).toBe('open');
    // NO_PASTE is shared by every window: no call may leave a mark on it.
    offerApplied(NO_PASTE, OPEN_A);
    pasteStarted(NO_PASTE);
    expect(onPastedProbe(IDLE, NO_PASTE)).toBe('open');
    expect(onPastedProbe(IDLE, pasteStarted(NO_PASTE))).toBe('open');
    // Two windows, two tracks: one window's offer is not the other's.
    const a = makeWindow();
    const b = makeWindow();
    a.startPaste(LINK);
    b.startPaste(LINK);
    a.offer(OFFER_A);
    a.closeDialog(OFFER_A.handoffId);
    expect(a.settlePaste()).toBe(false);
    expect(b.settlePaste()).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// NB1

describe('a close is conditional on the dialog that asked for it (NB1)', () => {
  const dlg = (handoffId: string | null, url = 'https://a.example/x'): Dialog => ({ handoffId, url });

  it('closes the dialog with exactly that handoffId', () => {
    expect(onDialogClosed(dlg(OFFER_A.handoffId), OFFER_A.handoffId)).toBeNull();
  });

  it('closes the pasted dialog for its own id, null', () => {
    expect(onDialogClosed(dlg(null), null)).toBeNull();
  });

  it('with nothing open there is nothing to close, whoever asks', () => {
    expect(onDialogClosed(null, OFFER_A.handoffId)).toBeNull();
    expect(onDialogClosed(null, null)).toBeNull();
  });

  it('a close for another hand-off\'s id keeps the open dialog, and gives back the very same object', () => {
    const open = dlg(OFFER_B.handoffId);
    expect(onDialogClosed(open, OFFER_A.handoffId)).toBe(open);
  });

  it('a late close from a hand-off dialog never closes the pasted dialog', () => {
    const own = dlg(null, LINK);
    expect(onDialogClosed(own, OFFER_A.handoffId)).toBe(own);
    expect(onDialogClosed(own, '')).toBe(own);
  });

  it('a close from the pasted dialog (id null) never closes a hand-off dialog', () => {
    const open = dlg(OFFER_A.handoffId);
    expect(onDialogClosed(open, null)).toBe(open);
  });

  it('compares ids strictly: a near miss, a prefix, another case, padding and the empty string are other ids', () => {
    const id = OFFER_A.handoffId;
    const open = dlg(id);
    for (const other of [id.slice(0, -1), `${id}A`, id.slice(0, -1) + 'a', id.toLowerCase(), ` ${id}`, `${id} `, id.slice(1), '', 'A', id.slice(0, 11)]) {
      expect(onDialogClosed(open, other), JSON.stringify(other)).toBe(open);
    }
    expect(onDialogClosed(dlg(''), null)).toStrictEqual(dlg(''));
    expect(onDialogClosed(dlg(''), '')).toBeNull();
  });

  it('keeps everything else about the dialog: a kept dialog is not copied, and a closed one is exactly null', () => {
    const open = { handoffId: OFFER_A.handoffId, url: 'https://a.example/x', probe: OFFER_A.probe, extra: [1, 2, 3] };
    expect(onDialogClosed(open, OFFER_B.handoffId)).toBe(open);
    expect(onDialogClosed(open, OFFER_A.handoffId)).toBeNull();
  });

  it('is pure: a frozen dialog is accepted and unchanged, and the same call gives the same answer', () => {
    const open = deepFreeze(dlg(OFFER_A.handoffId));
    const copy = structuredClone(open);
    expect(onDialogClosed(open, OFFER_B.handoffId)).toBe(open);
    expect(onDialogClosed(open, OFFER_A.handoffId)).toBeNull();
    expect(onDialogClosed(open, OFFER_A.handoffId)).toBeNull();
    expect(open).toStrictEqual(copy);
  });

  it('the review\'s sequence: X is replaced by Y, then X\'s acknowledgement settles false before React commits: Y stays open', () => {
    const w = makeWindow();
    w.offer(OFFER_A); // X; AddDialog(X) asked handoffShown(X)
    expect(w.offer(OFFER_B)).toStrictEqual(REPLACE_B); // Y replaces it: recorded at once
    w.closeDialog(OFFER_A.handoffId); // X's `shown` resolved false: its onClose, with X's id
    expect(w.dialog?.handoffId).toBe(OFFER_B.handoffId);
    w.closeDialog(OFFER_A.handoffId); // and again: a rejection of the same acknowledgement, or a late "Add succeeded" of X
    expect(w.dialog?.handoffId).toBe(OFFER_B.handoffId);
    w.closeDialog(OFFER_B.handoffId); // Y's own Close does close it
    expect(w.dialog).toBeNull();
  });

  it('a late close of a dialog that is gone never closes the pasted dialog that opened since', () => {
    const w = makeWindow();
    w.offer(OFFER_A);
    w.closeDialog(OFFER_A.handoffId); // the user closed it
    w.startPaste(LINK);
    expect(w.settlePaste()).toBe(true); // opens: nothing superseded this probe
    expect(w.dialog).toStrictEqual({ handoffId: null, url: LINK });
    w.closeDialog(OFFER_A.handoffId); // X's acknowledgement comes back false very late
    expect(w.dialog).toStrictEqual({ handoffId: null, url: LINK });
    w.closeDialog(null); // the pasted dialog's own close works
    expect(w.dialog).toBeNull();
  });

  it('a late close after the replacement was committed, and after it was not, give the same answer (the id decides, not the timing)', () => {
    for (const id of [OFFER_A.handoffId, OFFER_B.handoffId]) {
      const w = makeWindow();
      w.offer(OFFER_A);
      w.offer(OFFER_B);
      w.closeDialog(id);
      expect(w.dialog === null).toBe(id === OFFER_B.handoffId);
    }
  });

  it('works for the type of App\'s own state: url and probe are carried along', () => {
    const adding: { url: string; probe: HandoffOffer['probe']; handoffId: string | null } = { url: OFFER_A.url, probe: OFFER_A.probe, handoffId: OFFER_A.handoffId };
    const kept = onDialogClosed(adding, OFFER_B.handoffId);
    expect(kept?.probe).toBe(OFFER_A.probe);
    expect(kept?.url).toBe(OFFER_A.url);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// The glue uses the model. A source check, the weakest kind of test here: the renderer specs have no DOM, so this only proves the names
// of the contract are called from App.tsx, not that they are called right. The review lane reads the rest.

describe('App.tsx uses the contract (source check)', () => {
  const SRC = join(__dirname, '..', '..', 'src', 'renderer', 'src');
  const raw = readFileSync(join(SRC, 'App.tsx'), 'utf8').replace(/\r\n/gu, '\n');
  const app = raw.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^[ \t]*\/\/.*$/gmu, '');
  const importLine = /import\s*\{([^}]*)\}\s*from\s*'\.\/handoffModel'/u.exec(app);
  const imported = new Set((importLine?.[1] ?? '').split(',').map((n) => n.replace(/\btype\b/u, '').trim()).filter((n) => n !== ''));
  const body = app.replace(/import[^;]*;/gu, '');
  const calls = (name: string): number => (body.match(new RegExp(`\\b${name}\\(`, 'gu')) ?? []).length;

  it('imports the five names from ./handoffModel', () => {
    for (const name of ['NO_PASTE', 'offerApplied', 'onDialogClosed', 'onPastedProbe', 'pasteStarted']) expect(imported.has(name), name).toBe(true);
  });

  it('starts a track when the pasted probe starts, and records every action it applies', () => {
    expect(calls('pasteStarted')).toBeGreaterThanOrEqual(1);
    expect(calls('offerApplied')).toBeGreaterThanOrEqual(1);
    expect(body).toMatch(/\bNO_PASTE\b/u);
  });

  it('answers onProbed with onPastedProbe(model, track): two arguments', () => {
    expect(body).toMatch(/\bonPastedProbe\(\s*[^(),]+,\s*[^()]+\)/u);
  });

  it('closes dialogs through onDialogClosed, never with an unconditional setAdding(null)', () => {
    expect(calls('onDialogClosed')).toBeGreaterThanOrEqual(1);
    expect(body).not.toMatch(/\bsetAdding\(\s*null\s*\)/u);
  });
});
