// A3b-1, remount variant (A3b review run 4, BLOCKING; plan 4.5 row 6). The round-2 fix keeps ONE PasteTrack in App for "the pasted probe
// started last". Each UrlBar instance has its own `busy` flag. Historically, language changes remounted the bar
// while the old instance's pending submit() still calls App when its probe settles. Sequence:
//   1. paste A starts; a browser offer opens (A is superseded); its dialog is closed;
//   2. the language changes: UrlBar remounts, busy is false again;
//   3. paste B starts, which resets the shared mark;
//   4. A settles. Its callback reads B's track, opens a dialog for A, and calls onProbing(false) while B is still running.
// Row 6 wants A's result dropped. B stays the running pasted probe (`pastedProbe` stays true until B settles) and can open its own dialog.
//
// The fix gives every paste start its own identity, a TOKEN. A probe's two completion calls, "the probe ended" and "its result", apply
// only while that token is still the latest start's. tests/renderer/handoffRace.test.ts (round 2) described the glue with one track and
// one settle() call; its cases stay valid (with one probe in flight the token is always the latest, and `onPastedProbe(state, track)`
// without a token keeps its meaning), and this file adds a simulation in which several probes are deferred and settled one by one.
//
// TEST CONTRACT (the review fixes the behaviour, not the shapes; these specs fix these shapes, the implementation matches them).
//
// 1. src/renderer/src/handoffModel.ts (stays pure: no React import, and none of the words the purity spec of handoffModel.test.ts
//    rejects, comments included). Additions only; PasteTrack stays opaque, and NO_PASTE, pasteStarted, offerApplied, onOffer, onDialogClosed
//    and the one- and two-argument forms of onPastedProbe keep their meaning.
//
//      export type PasteToken = number;      // a PRIMITIVE (the specs accept a number or a string) compared with ===
//      latestPaste(track: PasteTrack): PasteToken
//          The token of the latest pasteStarted in the chain of tracks that produced `track`. A start always gets a token different from
//          every earlier start's in that chain and from latestPaste(NO_PASTE) (a counter is the obvious choice). offerApplied never
//          changes it: an offer retires no probe, only a newer start does. Deterministic: equal arguments give an equal token.
//      isLatestPaste(track: PasteTrack, token: PasteToken): boolean
//          token === latestPaste(track). This is the decision for a probe's END signal: it clears the running flag only when this is true.
//      onPastedProbe(state: ModelState, track?: PasteTrack, token?: PasteToken): 'open' | 'drop'
//          With a token given and !isLatestPaste(track, token): 'drop', in every state and whatever the track's superseded mark says (the
//          probe is not the one the track describes). Otherwise exactly the round-2 answer. A missing token means no identity check.
//
// 2. Pulse keeps A3's per-instance busy flag. Language changes now keep that instance mounted.
//    onProbeEnd(token) runs in finally before any outcome, returning whether an error is still relevant.
//    onProbed(value, res.value, token) still decides on the dialog. Only an unchanged, accepted draft clears.
//
// 3. src/renderer/src/App.tsx (the ref `pasteTrack` and the model ref stay):
//
//      const onProbeStart = useCallback((): PasteToken => {
//        pasteTrack.current = pasteStarted(pasteTrack.current);
//        setPastedProbe(true);
//        return latestPaste(pasteTrack.current);
//      }, []);
//      const onProbeEnd = useCallback((token: PasteToken) => {
//        if (isLatestPaste(pasteTrack.current, token)) setPastedProbe(false);
//        return onPastedProbe(model.current, pasteTrack.current, token) === 'open';
//      }, []);
//      function onProbed(url: string, probe: ProbeResult, token: PasteToken): boolean {
//        if (onPastedProbe(model.current, pasteTrack.current, token) === 'drop') return false;
//        openAdding({ url, probe, handoffId: null });
//        return true;
//      }
//      <UrlBar draft={draft} setDraft={setDraft} onProbeStart={onProbeStart} onProbeEnd={onProbeEnd} onProbed={onProbed} ... />
//
//    `onProbing` is gone from both files. The import from './handoffModel' adds isLatestPaste, latestPaste and the type PasteToken.
//    (The early-return form `if (!isLatestPaste(...)) return; setPastedProbe(false);` also passes the source check.)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NO_PASTE,
  isLatestPaste,
  latestPaste,
  offerApplied,
  onDialogClosed,
  onOffer,
  onPastedProbe,
  pasteStarted,
  type ModelAction,
  type ModelState,
  type PasteToken,
  type PasteTrack,
} from '../../src/renderer/src/handoffModel';
import { editDraft, settleDraft, type UrlDraft } from '../../src/renderer/src/model/urlDraft';
import type { HandoffOffer } from '../../src/shared/types';

const OFFER_A: HandoffOffer = { handoffId: 'A'.repeat(22), url: 'https://a.example/watch?v=1', probe: { kind: 'media', title: 'Talk', thumbnail: null, heights: [1080] } };
const OFFER_B: HandoffOffer = { handoffId: 'B'.repeat(22), url: 'https://a.example/watch?v=2', probe: { kind: 'media', title: 'Other', thumbnail: null, heights: [720] } };
const LINK = 'https://pasted.example/watch?v=9';
const LINK_2 = 'https://pasted.example/watch?v=10';
const LINK_3 = 'https://pasted.example/watch?v=11';

const IDLE: ModelState = { installScreen: false, adding: null, pastedProbe: false, settingsOpen: false };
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

function pick<T>(xs: readonly T[], i: number): T {
  const x = xs[i];
  if (x === undefined) throw new Error(`no item ${i}`);
  return x;
}

/** The 32 states of the app the model can be asked about. */
function stateSpace(): ModelState[] {
  const space: ModelState[] = [];
  for (const installScreen of [false, true]) {
    for (const adding of [null, OWN_DIALOG, { handoffId: OFFER_A.handoffId }, { handoffId: OFFER_B.handoffId }]) {
      for (const pastedProbe of [false, true]) {
        for (const settingsOpen of [false, true]) space.push({ installScreen, adding, pastedProbe, settingsOpen });
      }
    }
  }
  return space;
}

/** What a dialog is, as App keeps it: the model reads only its handoffId. */
interface Dialog {
  handoffId: string | null;
  url: string;
}

/** A remount replaces the busy flag. The draft stays with App. */
interface Bar {
  busy: boolean;
}

/** A probe in flight: the pending call of one UrlBar instance's submit(). It settles once, when the test says so. */
interface Pending {
  readonly token: PasteToken;
  readonly link: string;
  /** The probe resolved with a usable result: onProbeEnd(token), then onProbed(link, token). Answers what onProbed answered. */
  settle(): boolean;
  /** The probe failed: onProbeEnd(token), no onProbed. */
  fail(): void;
}

/**
 * The glue of App.tsx and UrlBar.tsx as the contract describes it, over the pure functions only. App keeps one track, the dialog and the
 * running flag; every submit() belongs to the UrlBar instance that was mounted when it started, keeps its own token, and may settle at
 * any later time, after a remount and after newer starts included.
 */
function makeApp(opts: { installScreen?: boolean; settingsOpen?: boolean; dialog?: Dialog | null } = {}) {
  let track: PasteTrack = NO_PASTE;
  let dialog: Dialog | null = opts.dialog ?? null;
  let pastedProbe = false;
  let bar: Bar = { busy: false };
  let draft: UrlDraft = { text: '', revision: 0, failure: null };
  const model = (): ModelState => ({
    installScreen: opts.installScreen ?? false,
    adding: dialog === null ? null : { handoffId: dialog.handoffId },
    pastedProbe,
    settingsOpen: opts.settingsOpen ?? false,
  });

  // What App hands to UrlBar (contract 3).
  const onProbeStart = (): PasteToken => {
    track = pasteStarted(track);
    pastedProbe = true;
    return latestPaste(track);
  };
  const onProbeEnd = (token: PasteToken): boolean => {
    if (isLatestPaste(track, token)) pastedProbe = false;
    return onPastedProbe(model(), track, token) === 'open';
  };
  const onProbed = (url: string, token: PasteToken): boolean => {
    if (onPastedProbe(model(), track, token) === 'drop') return false;
    dialog = { handoffId: null, url };
    return true;
  };

  return {
    get dialog(): Dialog | null {
      return dialog;
    },
    /** The text of the bar that is mounted now. */
    get bar(): string {
      return draft.text;
    },
    get failure() {
      return draft.failure;
    },
    get pastedProbe(): boolean {
      return pastedProbe;
    },
    get track(): PasteTrack {
      return track;
    },
    /** The user types into the mounted bar. */
    type(text: string): void {
      draft = editDraft(draft, text);
    },
    /** The language changes. The new bar can submit, while the old one's probe keeps its callbacks. */
    remount(): void {
      bar = { busy: false };
    },
    /** The user submits the mounted bar (UrlBar.submit). null = refused (busy, or nothing typed). */
    submit(): Pending | null {
      const mine = bar;
      const { revision } = draft;
      const link = draft.text.trim();
      if (mine.busy || link === '') return null;
      mine.busy = true;
      const token = onProbeStart();
      let settled = false;
      draft = { ...draft, failure: null };
      const finish = (): boolean => {
        if (settled) throw new Error('a probe settles once');
        settled = true;
        mine.busy = false;
        return onProbeEnd(token);
      };
      return {
        token,
        link,
        settle(): boolean {
          finish();
          if (!onProbed(link, token)) return false;
          draft = settleDraft(draft, revision, 'accepted');
          return true;
        },
        fail(): void {
          if (finish()) draft = settleDraft(draft, revision, 'rejected');
        },
      };
    },
    /** An offer arrives (a take): the model decides, the glue records the action, then applies it. */
    offer(o: HandoffOffer | null): ModelAction {
      const action = onOffer(model(), o);
      track = offerApplied(track, action);
      if (action.kind === 'open' || action.kind === 'replace') dialog = { handoffId: action.offer.handoffId, url: action.offer.url };
      return action;
    },
    /** A dialog asked to close (Close, a successful Add, an acknowledgement that came back false). */
    closeDialog(id: string | null): void {
      dialog = onDialogClosed(dialog, id);
    },
  };
}

type App = ReturnType<typeof makeApp>;

/** Type a link into the mounted bar and submit it. */
function paste(app: App, link: string): Pending {
  app.type(link);
  const p = app.submit();
  if (p === null) throw new Error('the bar refused the submit');
  return p;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The sequences

describe('a pasted probe\'s end and result count only while its start is the latest (A3b-1, remount variant, row 6)', () => {
  it('the review\'s sequence: A superseded and its dialog closed, remount, B starts, A settles: A is dropped, B keeps the bar and the running flag, then B opens', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    expect(app.offer(OFFER_A)).toStrictEqual(OPEN_A); // A is superseded
    app.closeDialog(OFFER_A.handoffId);
    expect(app.dialog).toBeNull();
    app.remount(); // Simulate a replacement instance to verify the token guard.
    const b = paste(app, LINK_2);
    expect(b.token).not.toBe(a.token);
    expect(app.pastedProbe).toBe(true);

    expect(a.settle()).toBe(false); // the defect opened A's dialog here
    expect(app.dialog).toBeNull();
    expect(app.bar).toBe(LINK_2); // B's text, not cleared
    expect(app.pastedProbe).toBe(true); // the defect cleared it while B ran

    expect(b.settle()).toBe(true); // B is not superseded: its start reset the mark
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });
    expect(app.bar).toBe('');
    expect(app.pastedProbe).toBe(false);
  });

  it('the same with the offer\'s dialog still open across the remount: A and B are both dropped while it is open, B ends the running flag, and a later paste opens', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.offer(OFFER_A);
    app.remount();
    const b = paste(app, LINK_2);
    expect(a.settle()).toBe(false);
    expect(app.pastedProbe).toBe(true); // B is still running
    expect(app.dialog?.handoffId).toBe(OFFER_A.handoffId);
    expect(b.settle()).toBe(false); // the hand-off dialog is open
    expect(app.pastedProbe).toBe(false);
    expect(app.bar).toBe(LINK_2); // a dropped result keeps the link
    app.closeDialog(OFFER_A.handoffId);
    const c = paste(app, LINK_3);
    expect(c.settle()).toBe(true);
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK_3 });
  });

  it('A settles after the remount and no newer paste started: it opens when no offer superseded it, as it does today', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    app.type(LINK_3); // typed into the new bar, not submitted
    expect(app.pastedProbe).toBe(true); // the flag lives in App: a remount does not touch it
    expect(a.settle()).toBe(true);
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK });
    expect(app.pastedProbe).toBe(false); // A is still the latest start: its end applies
    expect(app.bar).toBe(LINK_3); // A's submitted revision is stale
  });

  it('keeps B through a remount even if A opens its dialog, then allows editing and submitting B', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.type(LINK_2);
    app.remount();
    expect(app.bar).toBe(LINK_2);
    expect(a.settle()).toBe(true);
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK });
    expect(app.bar).toBe(LINK_2);
    app.closeDialog(null);
    expect(paste(app, LINK_3).settle()).toBe(true);
    expect(app.bar).toBe('');
  });

  it('suppresses stale failures even with the same draft revision after a hand-off or a second submit', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    const b = app.submit();
    expect(b).not.toBeNull();
    a.fail();
    expect(app.failure).toBeNull();
    app.offer(OFFER_A);
    app.closeDialog(OFFER_A.handoffId);
    b?.fail();
    expect(app.failure).toBeNull();
    expect(app.bar).toBe(LINK);
    expect(app.pastedProbe).toBe(false);
  });

  it('A settles after the remount and no newer paste started, but an offer superseded it: dropped even though the dialog closed; the running flag still ends', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.offer(OFFER_A);
    app.closeDialog(OFFER_A.handoffId);
    app.remount();
    expect(a.settle()).toBe(false);
    expect(app.dialog).toBeNull();
    expect(app.pastedProbe).toBe(false);
  });

  it('A fails after B started: B stays the running probe, and B then opens', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    const b = paste(app, LINK_2);
    a.fail();
    expect(app.pastedProbe).toBe(true);
    expect(app.dialog).toBeNull();
    expect(app.bar).toBe(LINK_2);
    expect(b.settle()).toBe(true);
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });
    expect(app.pastedProbe).toBe(false);
  });

  it('A fails with no newer paste: the running flag ends (an ordinary end), also across a remount', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    a.fail();
    expect(app.pastedProbe).toBe(false);
    expect(app.dialog).toBeNull();
  });

  it('B settles before A, then A settles late: A is ignored, it never replaces B\'s dialog, and the flag stays as B left it', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    const b = paste(app, LINK_2);
    expect(b.settle()).toBe(true);
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });
    expect(app.pastedProbe).toBe(false);
    app.type(LINK_3); // the user types the next link
    expect(a.settle()).toBe(false); // an unmarked probe would replace the app's own dialog: not this one
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });
    expect(app.pastedProbe).toBe(false);
    expect(app.bar).toBe(LINK_3);
  });

  it('B settles and its dialog is closed, then A settles late: no dialog comes back', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    const b = paste(app, LINK_2);
    expect(b.settle()).toBe(true);
    app.closeDialog(null);
    expect(app.dialog).toBeNull();
    expect(a.settle()).toBe(false);
    expect(app.dialog).toBeNull();
  });

  it('B settles, then A fails late: nothing changes', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    const b = paste(app, LINK_2);
    expect(b.settle()).toBe(true);
    a.fail();
    expect(app.pastedProbe).toBe(false);
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });
  });

  const ORDERS = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ].map((order) => ({ name: order.map((i) => 'ABC'.charAt(i)).join(''), order }));

  it.each(ORDERS)('three starts in a row (A, B, C, a remount between), settled in the order $name: only C counts', ({ order }) => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    const b = paste(app, LINK_2);
    app.remount();
    const c = paste(app, LINK_3);
    const probes = [a, b, c];
    expect(new Set(probes.map((p) => p.token)).size).toBe(3);
    let cSettled = false;
    for (const i of order) {
      expect(pick(probes, i).settle(), `probe ${'ABC'.charAt(i)}`).toBe(i === 2);
      if (i === 2) cSettled = true;
      expect(app.pastedProbe, `running flag after ${'ABC'.charAt(i)}`).toBe(!cSettled);
      expect(app.dialog === null, `dialog after ${'ABC'.charAt(i)}`).toBe(!cSettled);
    }
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK_3 });
    expect(app.bar).toBe('');
  });

  it('an offer supersedes the latest start only: A, B, offer opens and closes, C: A and B are dropped, C opens', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    const b = paste(app, LINK_2);
    app.offer(OFFER_A); // supersedes B, the latest
    app.closeDialog(OFFER_A.handoffId);
    app.remount();
    const c = paste(app, LINK_3); // a new start: the mark is gone
    expect(a.settle()).toBe(false);
    expect(b.settle()).toBe(false);
    expect(app.pastedProbe).toBe(true);
    expect(c.settle()).toBe(true);
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK_3 });
  });

  it('A, B, C, then an offer: the offer supersedes C, and every probe is dropped, the link of the live bar stays', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    const b = paste(app, LINK_2);
    app.remount();
    const c = paste(app, LINK_3);
    app.offer(OFFER_A);
    app.closeDialog(OFFER_A.handoffId);
    for (const p of [a, b, c]) expect(p.settle(), p.link).toBe(false);
    expect(app.dialog).toBeNull();
    expect(app.pastedProbe).toBe(false);
    expect(app.bar).toBe(LINK_3);
  });

  it('a stale completion leaves the track alone: B is superseded by an offer that comes after it, and not superseded by anything A did', () => {
    const superseded = makeApp();
    const a1 = paste(superseded, LINK);
    superseded.remount();
    const b1 = paste(superseded, LINK_2);
    expect(a1.settle()).toBe(false); // stale
    superseded.offer(OFFER_A); // supersedes B
    superseded.closeDialog(OFFER_A.handoffId);
    expect(b1.settle()).toBe(false);

    const plain = makeApp();
    const a2 = paste(plain, LINK);
    plain.remount();
    const b2 = paste(plain, LINK_2);
    expect(a2.settle()).toBe(false); // stale
    expect(b2.settle()).toBe(true); // nothing marked B
    expect(plain.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });
  });

  it.each(['settle', 'fail'] as const)('a stale end signal (%s) never clears a newer probe\'s running flag', (how) => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    const b = paste(app, LINK_2);
    a[how]();
    expect(app.pastedProbe, 'B is running').toBe(true);
    b[how]();
    expect(app.pastedProbe, 'B ended').toBe(false);
    app.remount();
    const c = paste(app, LINK_3);
    expect(app.pastedProbe, 'C is running').toBe(true);
    expect(c.token).not.toBe(a.token);
    expect(c.token).not.toBe(b.token);
    c[how]();
    expect(app.pastedProbe, 'C ended').toBe(false);
  });

  it('a late end signal of a probe that is older than the running one never clears it: A, B ends, C starts, A ends late', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.remount();
    const b = paste(app, LINK_2);
    b.fail();
    expect(app.pastedProbe).toBe(false);
    app.remount();
    const c = paste(app, LINK_3);
    expect(app.pastedProbe).toBe(true);
    a.fail(); // late, and two starts behind
    expect(app.pastedProbe).toBe(true);
    expect(c.settle()).toBe(true);
    expect(app.pastedProbe).toBe(false);
  });

  it('the round-2 sequences still hold on one bar, where every probe is the latest: paste, offer, close, settle is dropped; a paste after it opens', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.offer(OFFER_A);
    app.closeDialog(OFFER_A.handoffId);
    expect(a.settle()).toBe(false);
    expect(app.pastedProbe).toBe(false);
    expect(app.bar).toBe(LINK);
    const b = paste(app, LINK_2);
    expect(b.settle()).toBe(true);
    expect(app.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });
    expect(app.bar).toBe('');
  });

  it('the round-2 sequences still hold: a paste that starts after the offer\'s dialog closed opens, and a declined offer supersedes nothing', () => {
    const afterOffer = makeApp();
    afterOffer.offer(OFFER_A);
    afterOffer.closeDialog(OFFER_A.handoffId);
    expect(paste(afterOffer, LINK).settle()).toBe(true);

    const declined = makeApp({ dialog: { handoffId: null, url: LINK } });
    const p = paste(declined, LINK_2);
    expect(declined.offer(OFFER_A)).toStrictEqual(DECLINE_A); // the app's own dialog is open
    expect(p.settle()).toBe(true);
    expect(declined.dialog).toStrictEqual({ handoffId: null, url: LINK_2 });
  });

  it('the simulation itself refuses a second submit on a bar that is busy (the guard the remount escapes)', () => {
    const app = makeApp();
    const a = paste(app, LINK);
    app.type(LINK_2);
    expect(app.submit()).toBeNull();
    app.remount();
    app.type(LINK_2);
    expect(app.submit()).not.toBeNull();
    a.fail();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// The pure token functions

describe('the token functions of the model (A3b-1, remount variant)', () => {
  it('a token is a primitive, a start gets a token other than the one before it, and equal arguments give an equal token', () => {
    const start = pasteStarted(NO_PASTE);
    expect(['number', 'string']).toContain(typeof latestPaste(start));
    expect(['number', 'string']).toContain(typeof latestPaste(NO_PASTE));
    expect(latestPaste(start)).not.toBe(latestPaste(NO_PASTE));
    expect(latestPaste(pasteStarted(start))).not.toBe(latestPaste(start));
    expect(latestPaste(pasteStarted(NO_PASTE))).toBe(latestPaste(start));
    expect(latestPaste(start)).toBe(latestPaste(start));
    expect(latestPaste(NO_PASTE)).toBe(latestPaste(NO_PASTE));
  });

  it('along a long chain of starts and offers: tokens are all different, an offer never changes the latest one, and only the latest start\'s token is latest', () => {
    const offers = [OPEN_A, NONE, REPLACE_B, DECLINE_A];
    let track: PasteTrack = NO_PASTE;
    const starts: PasteToken[] = [];
    for (let i = 0; i < 60; i += 1) {
      const before = latestPaste(track);
      if (i % 3 === 0) {
        track = pasteStarted(track);
        starts.push(latestPaste(track));
        expect(starts[starts.length - 1], `step ${i}`).not.toBe(before);
      } else {
        track = offerApplied(track, pick(offers, i % 4));
        expect(latestPaste(track), `step ${i}`).toBe(before);
      }
      starts.forEach((t, j) => expect(isLatestPaste(track, t), `step ${i}, start ${j}`).toBe(j === starts.length - 1));
    }
    expect(starts).toHaveLength(20);
    expect(new Set(starts).size).toBe(starts.length);
    expect(starts).not.toContain(latestPaste(NO_PASTE));
  });

  it('offerApplied never changes the latest token, whatever the action and the track', () => {
    const started = pasteStarted(NO_PASTE);
    const tracks = [NO_PASTE, started, offerApplied(started, OPEN_A), pasteStarted(offerApplied(started, REPLACE_B))];
    for (const t of tracks) {
      for (const action of [OPEN_A, REPLACE_B, NONE, DECLINE_A]) expect(latestPaste(offerApplied(t, action)), action.kind).toBe(latestPaste(t));
    }
  });

  it('an offer retires no probe: the token of a superseded start is still the latest, until a newer start', () => {
    const started = pasteStarted(NO_PASTE);
    const token = latestPaste(started);
    const superseded = offerApplied(started, OPEN_A);
    expect(isLatestPaste(superseded, token)).toBe(true);
    expect(isLatestPaste(offerApplied(superseded, REPLACE_B), token)).toBe(true);
    expect(isLatestPaste(pasteStarted(superseded), token)).toBe(false);
  });

  it('a token from a start the track has not seen is not latest', () => {
    const token = latestPaste(pasteStarted(NO_PASTE));
    expect(isLatestPaste(NO_PASTE, token)).toBe(false);
  });

  it('the review\'s sequence as pure calls: A superseded, B started over it; A\'s result is dropped, B\'s opens, and an A with no newer start answers by its mark', () => {
    const trackA = pasteStarted(NO_PASTE);
    const tokenA = latestPaste(trackA);
    const supersededA = offerApplied(trackA, OPEN_A);
    const trackB = pasteStarted(supersededA);
    const tokenB = latestPaste(trackB);

    expect(isLatestPaste(trackB, tokenA)).toBe(false);
    expect(isLatestPaste(trackB, tokenB)).toBe(true);
    expect(onPastedProbe(IDLE, trackB, tokenA)).toBe('drop'); // the defect answered 'open': B's start had reset the mark
    expect(onPastedProbe(IDLE, trackB, tokenB)).toBe('open');
    expect(onPastedProbe(IDLE, supersededA, tokenA)).toBe('drop');
    expect(onPastedProbe(IDLE, trackA, tokenA)).toBe('open');
  });

  it('a stale token is dropped in every state of the app and on every track, marked or not; the latest token answers as the two-argument form does', () => {
    const first = pasteStarted(NO_PASTE);
    const tokenA = latestPaste(first);
    const second = pasteStarted(first);
    const tokenB = latestPaste(second);
    const third = pasteStarted(second);
    const tokenC = latestPaste(third);
    const afterSuperseded = pasteStarted(offerApplied(first, OPEN_A));
    const cases: { name: string; track: PasteTrack; stale: PasteToken[]; latest: PasteToken }[] = [
      { name: 'second', track: second, stale: [tokenA], latest: tokenB },
      { name: 'second, an offer opened', track: offerApplied(second, OPEN_A), stale: [tokenA], latest: tokenB },
      { name: 'second, an offer declined', track: offerApplied(second, DECLINE_A), stale: [tokenA], latest: tokenB },
      { name: 'second after a superseded first', track: afterSuperseded, stale: [tokenA], latest: latestPaste(afterSuperseded) },
      { name: 'third', track: third, stale: [tokenA, tokenB], latest: tokenC },
      { name: 'third, replaced', track: offerApplied(third, REPLACE_B), stale: [tokenA, tokenB], latest: tokenC },
    ];
    const space = stateSpace();
    expect(space).toHaveLength(32);
    for (const { name, track, stale, latest } of cases) {
      for (const s of space) {
        for (const token of stale) expect(onPastedProbe(s, track, token), `${name}, stale, in ${JSON.stringify(s)}`).toBe('drop');
        expect(onPastedProbe(s, track, latest), `${name}, latest, in ${JSON.stringify(s)}`).toBe(onPastedProbe(s, track));
      }
    }
  });

  it('without a token there is no identity check: the one- and two-argument forms answer as in round 2', () => {
    const second = pasteStarted(pasteStarted(NO_PASTE));
    expect(onPastedProbe(IDLE, second)).toBe('open');
    expect(onPastedProbe({ ...IDLE, adding: OWN_DIALOG }, second)).toBe('open');
    expect(onPastedProbe({ ...IDLE, adding: { handoffId: OFFER_A.handoffId } }, second)).toBe('drop');
    expect(onPastedProbe(IDLE, offerApplied(second, OPEN_A))).toBe('drop');
    expect(onPastedProbe(IDLE)).toBe('open');
  });

  it('the functions are pure: frozen arguments are accepted and unchanged, and NO_PASTE keeps its token however often it is used', () => {
    const frozen = deepFreeze(pasteStarted(deepFreeze(NO_PASTE)));
    const copy = structuredClone(frozen);
    const token = latestPaste(frozen);
    expect(isLatestPaste(frozen, token)).toBe(true);
    expect(onPastedProbe(IDLE, frozen, token)).toBe('open');
    expect(latestPaste(offerApplied(frozen, OPEN_A))).toBe(token);
    expect(onPastedProbe(IDLE, offerApplied(frozen, OPEN_A), token)).toBe('drop');
    expect(frozen).toStrictEqual(copy);

    const before = latestPaste(NO_PASTE);
    pasteStarted(NO_PASTE);
    offerApplied(NO_PASTE, OPEN_A);
    expect(latestPaste(NO_PASTE)).toBe(before);
    expect(latestPaste(pasteStarted(NO_PASTE))).not.toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// The glue. Source checks, the weakest kind of test here: the renderer specs have no DOM, so these prove the contract's names are
// called with the right arguments in the right places, not that React runs them right. The review lane reads the rest. Each block
// can be dropped without touching the behavioural tests above.

const SRC = join(__dirname, '..', '..', 'src', 'renderer', 'src');

/**
 * The source without its comments. Quotes are tracked, so a `//` inside a string (a URL) does not start a comment; a ' or " string ends
 * at the end of its line (a JSX apostrophe cannot swallow the rest of the file). The same scanner as tests/renderer/consumers.test.ts.
 */
function withoutComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src.charAt(i);
    const next = src.charAt(i + 1);
    if (c === '/' && next === '/') {
      while (i < src.length && src.charAt(i) !== '\n') i += 1;
    } else if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      out += ' ';
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < src.length && src.charAt(j) !== c && (c === '`' || src.charAt(j) !== '\n')) j += src.charAt(j) === '\\' ? 2 : 1;
      out += src.slice(i, Math.min(j + 1, src.length));
      i = j + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

function sourceOf(...parts: string[]): string {
  return withoutComments(readFileSync(join(SRC, ...parts), 'utf8').replace(/\r\n/gu, '\n'));
}

const IDENT = String.raw`[A-Za-z_$][\w$]*`;

describe('UrlBar.tsx carries the probe token from its start to both completion calls (source check)', () => {
  const src = sourceOf('components', 'UrlBar.tsx');
  const start = new RegExp(String.raw`\b(?:const|let)\s+(${IDENT})\s*=\s*onProbeStart\(\s*\)\s*;`, 'u').exec(src);
  const token = start?.[1] ?? '';
  const probeAt = src.indexOf('window.fetchly.probe(');
  const failAt = src.search(/!\s*res\.ok\b/u);
  const endCall = new RegExp(String.raw`\bonProbeEnd\(\s*${token === '' ? '(?!)' : token}\s*\)\s*;`, 'u');
  const resultCall = new RegExp(String.raw`\bonProbed\(\s*[^()]*,\s*${token === '' ? '(?!)' : token}\s*,\s*[^()]+\)`, 'u');

  it('takes the token from onProbeStart() into a local of submit(), once, and before it awaits the probe', () => {
    expect(start, 'const token = onProbeStart();').not.toBeNull();
    expect(src.match(/\bonProbeStart\(\s*\)(?!\s*:)/gu) ?? []).toHaveLength(1);
    expect(probeAt).toBeGreaterThan(-1);
    expect(start?.index ?? Infinity).toBeLessThan(probeAt);
  });

  it('ends the probe with that token, after the await and before the failure return, so a failed probe ends too', () => {
    const at = src.search(endCall);
    expect(at, 'onProbeEnd(token);').toBeGreaterThan(probeAt);
    expect(failAt, 'the `!res.ok` return').toBeGreaterThan(-1);
    expect(at).toBeLessThan(failAt);
    expect(/\bonProbeEnd\(\s*\)/u.test(src), 'a tokenless onProbeEnd()').toBe(false);
  });

  it('runs one probe per submit and releases busy and its token once, including rejected IPC', () => {
    expect(src.match(/window\.fetchly\.probe\(/gu)).toHaveLength(1);
    const [submit, cancel] = src.replace(/\s+/gu, ' ').split('function cancel()');
    expect(submit!.match(/\bonProbeEnd\([^)]*\)(?!\s*:)/gu)).toHaveLength(1);
    expect(submit!.match(/\bsetStarted\(null\)/gu)).toHaveLength(1);
    expect(submit).toContain('try { res = await window.fetchly.probe(value, token); } catch { res = null; } finally {');
    expect(submit).toContain('finally { const current = running.current === owner; if (current) { running.current = null; setStarted(null); } relevant = current && onProbeEnd(token); }');
    expect(submit).toContain('if (!relevant) return;');
    expect(cancel).toContain('if (!started || running.current !== started) return; running.current = null; setStarted(null); onProbeEnd(started.token);');
    expect(cancel).toContain('window.fetchly.cancelProbe(started.token)');
  });

  it('passes that token as the third argument of onProbed, after the probe ended', () => {
    const at = src.search(resultCall);
    expect(at, 'onProbed(value, res.value, token, quality)').toBeGreaterThan(src.search(endCall));
    expect(src.match(/\bonProbed\([^)]*\)(?!\s*:)/gu)).toHaveLength(1);
    expect(src).toMatch(/if\s*\(onProbed\(value, res\.value, token, res\.value\.kind === 'media' \? preference\.current : undefined\)\)\s*setDraft\(/u);
  });

  it('has no tokenless pair left: onProbing is gone', () => {
    expect(/\bonProbing\b/u.test(src), 'a leftover onProbing').toBe(false);
  });
});

describe('App.tsx applies a probe\'s end and result only for the latest start (source check)', () => {
  const full = sourceOf('App.tsx');
  const importLine = /import\s*\{([^}]*)\}\s*from\s*'\.\/handoffModel'/u.exec(full);
  const imported = new Set((importLine?.[1] ?? '').split(',').map((n) => n.replace(/\btype\b/u, '').trim()).filter((n) => n !== ''));
  const body = full.replace(/import[^;]*;/gu, '');

  const LATEST = String.raw`isLatestPaste\(\s*[^(),]+,\s*${IDENT}\s*\)`;
  const guarded = new RegExp(String.raw`\bif\s*\(\s*${LATEST}\s*\)\s*\{?\s*setPastedProbe\(\s*false\s*\)`, 'gu');
  const guardedEarlyReturn = new RegExp(String.raw`\bif\s*\(\s*!\s*${LATEST}\s*\)\s*\{?\s*return\s*;?\s*\}?\s*setPastedProbe\(\s*false\s*\)`, 'gu');

  it('imports isLatestPaste, latestPaste and the type PasteToken from ./handoffModel', () => {
    for (const name of ['isLatestPaste', 'latestPaste', 'PasteToken']) expect(imported.has(name), name).toBe(true);
  });

  it('onProbeStart starts a track and returns the token of the start it just made', () => {
    expect(/\bonProbeStart\b\s*[=(][\s\S]{0,400}?\bpasteStarted\([\s\S]{0,300}?\breturn\s+latestPaste\(/u.test(body), 'onProbeStart: pasteStarted(...) then return latestPaste(...)').toBe(true);
  });

  it('a stale end signal is ignored: the running flag is cleared only under isLatestPaste(track, token), and never unconditionally', () => {
    const count = (body.match(guarded) ?? []).length + (body.match(guardedEarlyReturn) ?? []).length;
    expect(count, 'if (isLatestPaste(pasteTrack.current, token)) setPastedProbe(false)').toBeGreaterThanOrEqual(1);
    const rest = body.replace(guarded, '').replace(guardedEarlyReturn, '');
    expect(/\bsetPastedProbe\(\s*(?:false|running)\s*\)/u.test(rest), 'a setPastedProbe(false) or setPastedProbe(running) outside the guard').toBe(false);
  });

  it('a stale result is ignored: onProbed answers with onPastedProbe(model, track, token), the token being the one it was given', () => {
    const onProbed = /function onProbed\b[^{]*\{([^}]*)/u.exec(body)?.[1] ?? '';
    expect(onProbed).toContain("if (onPastedProbe(model.current, pasteTrack.current, token) === 'drop') return false;");
    expect(body).toContain("return onPastedProbe(model.current, pasteTrack.current, token) === 'open';");
  });

  it('hands all three to UrlBar, and the tokenless onProbing is gone', () => {
    const el = /<UrlBar\b[\s\S]*?\/>/u.exec(body)?.[0] ?? '';
    expect(el, '<UrlBar ... />').not.toBe('');
    expect(el).not.toMatch(/\bkey=/u);
    for (const prop of ['onProbeStart', 'onProbeEnd', 'onProbed']) expect(new RegExp(String.raw`\b${prop}=\{`, 'u').test(el), `<UrlBar ${prop}={...}>`).toBe(true);
    expect(/\bonProbing\b/u.test(body), 'a leftover onProbing').toBe(false);
  });
});
