// A3 amendment 5 (docs/plans/2026-11-29-phase2-a3-amendment-5.md, AM5-7 and section 3): what `tsc` rejects and accepts about the branded reason
// types. A types-only file: `npm run typecheck` checks it (tsconfig.node.json includes tests/**), and Vitest never runs it (its include is
// tests/**/*.test.ts). Every `@ts-expect-error` below must meet an error on its next line, so a change that lets one of these forms compile
// makes the directive unused, and that is a tsc error too.
//
// Not here, because they cannot be written from outside the module: the `killOnce` half of AM5-7 (inside `run` in src/main/probe.ts) and a
// `string` as the third column of a RULES row (src/main/ytdlp/parse.ts). `tsc` on those two files covers them.
// Bindings are exported, or passed to `void`, so lint sees no unused value.
import { isAppReason, serverAnswered, TIMED_OUT, toolReason, UNREADABLE, type AppReason, type ToolReason } from '../../src/main/appReason';
import { ProbeError } from '../../src/main/probe';

// --- AM5-7: as a ProbeError argument, each of these is a compile error.

export function rejectedArguments(s: string, res: { statusText: string }, k: AppReason | null): void {
  // @ts-expect-error a string literal, even one equal to an app text, is neither an AppReason nor a ToolReason
  void new ProbeError('could not read the video information');
  // @ts-expect-error a template is a plain string
  void new ProbeError(`server answered ${404}`);
  // @ts-expect-error a string variable is a plain string
  void new ProbeError(s);
  // @ts-expect-error a string property such as res.statusText is a plain string
  void new ProbeError(res.statusText);
  // @ts-expect-error `s || UNREADABLE` with a string s is a plain string
  void new ProbeError(s || UNREADABLE);
  // @ts-expect-error a value of type AppReason | null may be null
  void new ProbeError(k);
  // @ts-expect-error undefined is not a reason
  void new ProbeError(undefined);
}

// --- AM5-7: assignments between the brands, and to the reason.

// @ts-expect-error a string literal is not an AppReason
export const literalAsApp: AppReason = 'x';
// @ts-expect-error a ToolReason is never an AppReason
export const toolAsApp: AppReason = toolReason('x');
// @ts-expect-error an AppReason is not a ToolReason
export const appAsTool: ToolReason = UNREADABLE;

export function writeReason(e: ProbeError): void {
  // @ts-expect-error reason is readonly
  e.reason = UNREADABLE;
}

// --- AM5-3: `reason` is a plain string, not a branded one.

export function reasonIsPlain(e: ProbeError): void {
  // @ts-expect-error ProbeError.reason is a string, so it does not narrow to AppReason
  const app: AppReason = e.reason;
  void app;
}

// --- Accepted, with no directive: each as a ProbeError argument.

export function acceptedArguments(s: string, c: boolean, k: AppReason | null): ProbeError[] {
  const errors = [
    new ProbeError(UNREADABLE), // a constant
    new ProbeError(serverAnswered(404)), // serverAnswered(n)
    new ProbeError(c ? UNREADABLE : TIMED_OUT), // c ? X : Y
    new ProbeError(k ?? UNREADABLE), // k ?? X with k: AppReason | null
    new ProbeError(toolReason(s)), // toolReason(s)
  ];
  const local = s;
  if (isAppReason(local)) errors.push(new ProbeError(local)); // a const local narrowed by isAppReason
  return errors;
}

// --- Accepted standalone forms.

/** An AppReason is a string. */
export const asString: string = UNREADABLE;

/** `reason` compares with a literal. */
export function isProtected(e: ProbeError): boolean {
  return e.reason === 'protected';
}
