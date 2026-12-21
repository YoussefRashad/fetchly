import { afterEach, describe, expect, it } from 'vitest';
import { formatBytes, formatEta, formatSpeed, stripFigures, type StripFigure, type StripFigures } from '../../src/renderer/src/format';
import { summary, type Summary } from '../../src/renderer/src/model/summary';
import { setLanguage } from '../../src/renderer/src/strings';

// C3 plan 6.7: stripFigures, the four figures of the summary strip. Inputs are Summary literals, so these tests
// do not depend on summary() (except the one row that ties the function to C2's idle summary).

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const MAX = Number.MAX_SAFE_INTEGER;
const DASH = '—';

type Key = 'speed' | 'active' | 'remaining' | 'eta';
const KEYS: readonly Key[] = ['speed', 'active', 'remaining', 'eta'];

const rem = (bytes: number, approx: boolean): Summary['remaining'] => ({ bytes, approx });
const eta = (seconds: number, approx: boolean): Summary['eta'] => ({ seconds, approx });

interface Row {
  n: string;
  s: Summary;
  /** The `text` of speed, active, remaining and eta. */
  text: readonly [speed: string, active: string, remaining: string, eta: string];
}

/** The 13 rows of 6.7, in the plan's order. */
const ROWS: readonly Row[] = [
  { n: '1', s: { speed: 0, active: 0, remaining: null, eta: null }, text: [DASH, '0', DASH, DASH] },
  { n: '2', s: { speed: 5 * MB, active: 1, remaining: rem(150 * MB, false), eta: eta(30, false) }, text: ['5.0 MB/s', '1', '150.0 MB', '0:30'] },
  { n: '3', s: { speed: 6 * MB, active: 2, remaining: rem(180 * MB, true), eta: eta(30, true) }, text: ['6.0 MB/s', '2', '~180.0 MB', '~0:30'] },
  { n: '4', s: { speed: 1 * MB, active: 1, remaining: null, eta: null }, text: ['1.0 MB/s', '1', DASH, DASH] },
  { n: '5', s: { speed: 5 * MB, active: 1, remaining: rem(150 * MB, true), eta: eta(30, false) }, text: ['5.0 MB/s', '1', '~150.0 MB', '0:30'] },
  { n: '6', s: { speed: 0, active: 1, remaining: rem(150 * MB, false), eta: null }, text: ['0 B/s', '1', '150.0 MB', DASH] },
  { n: '7', s: { speed: 5, active: 1, remaining: rem(0, false), eta: eta(0, false) }, text: ['5 B/s', '1', '0 B', '0:00'] },
  { n: '8', s: { speed: 3, active: 1, remaining: rem(10, false), eta: eta(4, false) }, text: ['3 B/s', '1', '10 B', '0:04'] },
  { n: '9', s: { speed: 0, active: 2, remaining: null, eta: null }, text: ['0 B/s', '2', DASH, DASH] },
  { n: '10', s: { speed: 2 * GB, active: 1234, remaining: rem(5 * GB, true), eta: eta(3661, true) }, text: ['2.0 GB/s', '1234', '~5.0 GB', '~1:01:01'] },
  { n: '11', s: { speed: 1 * MB, active: 1, remaining: rem(2000 * GB, false), eta: eta(360000, false) }, text: ['1.0 MB/s', '1', '2000.0 GB', '100:00:00'] },
  { n: '12', s: { speed: 1536, active: 1, remaining: rem(1536, false), eta: eta(59, false) }, text: ['1.5 KB/s', '1', '1.5 KB', '0:59'] },
  { n: '13', s: { speed: 1 * MB, active: 1, remaining: rem(30 * MB, true), eta: eta(3600, true) }, text: ['1.0 MB/s', '1', '~30.0 MB', '~1:00:00'] },
];

/**
 * Shapes beyond the plan's 13 rows. Each is an input the rules of 6.7 answer, written so one rule cannot hide behind another:
 * the two `approx` flags apart, a speed above 0 that formats as zero, a zero-byte estimate, and C2 amendment A3's finite
 * outputs (sums of byte counts and speeds that each stay at or below Number.MAX_SAFE_INTEGER, so the totals are finite).
 */
const EXTRA_ROWS: readonly Row[] = [
  { n: 'x1 (remaining approx, eta null)', s: { speed: 1 * MB, active: 1, remaining: rem(10 * MB, true), eta: null }, text: ['1.0 MB/s', '1', '~10.0 MB', DASH] },
  { n: 'x2 (remaining null, eta approx)', s: { speed: 1 * MB, active: 1, remaining: null, eta: eta(90, true) }, text: ['1.0 MB/s', '1', DASH, '~1:30'] },
  { n: 'x3 (speed above 0 that rounds to 0 B, nothing active)', s: { speed: 0.4, active: 0, remaining: null, eta: null }, text: ['0 B/s', '0', DASH, DASH] },
  { n: 'x4 (speed 0.5 rounds up, nothing active)', s: { speed: 0.5, active: 0, remaining: null, eta: null }, text: ['1 B/s', '0', DASH, DASH] },
  { n: 'x5 (a zero-byte estimate)', s: { speed: 1024, active: 1, remaining: rem(0, true), eta: eta(0, true) }, text: ['1.0 KB/s', '1', '~0 B', '~0:00'] },
  { n: 'x6 (A3: two jobs at the largest safe speed and size)', s: { speed: 2 * MAX, active: 2, remaining: rem(2 * MAX, false), eta: eta(MAX, false) }, text: ['16777216.0 GB/s', '2', '16777216.0 GB', '2501999792983:36:31'] },
  { n: 'x7 (A3: one job at the largest safe speed and size, approximate)', s: { speed: MAX, active: MAX, remaining: rem(MAX, true), eta: eta(MAX, true) }, text: ['8388608.0 GB/s', String(MAX), '~8388608.0 GB', '~2501999792983:36:31'] },
  { n: 'x8 (the unit steps: 1023 B and 1024 B)', s: { speed: 1023, active: 1, remaining: rem(1024, false), eta: eta(1, false) }, text: ['1023 B/s', '1', '1.0 KB', '0:01'] },
  { n: 'x9 (nothing active, but a queue with a known size)', s: { speed: 0, active: 0, remaining: rem(7 * MB, false), eta: null }, text: [DASH, '0', '7.0 MB', DASH] },
];

const ALL_ROWS: readonly Row[] = [...ROWS, ...EXTRA_ROWS];

const texts = (figures: StripFigures): string[] => KEYS.map((key) => figures[key].text);

describe('stripFigures: the 13 rows of 6.7', () => {
  it('has the 13 rows of the plan, numbered 1 to 13', () => {
    expect(ROWS.map((row) => row.n)).toEqual(Array.from({ length: 13 }, (_, i) => String(i + 1)));
  });

  it.each(ROWS.map((row) => [row.n, row] as const))('row %s gives the texts of the plan', (_n, row) => {
    expect(texts(stripFigures(row.s))).toEqual([...row.text]);
  });

  it.each(EXTRA_ROWS.map((row) => [row.n, row] as const))('row %s', (_n, row) => {
    expect(texts(stripFigures(row.s))).toEqual([...row.text]);
  });
});

describe('stripFigures: rows asserted in full', () => {
  it('row 1: speed, remaining and eta are each { value: null, approx: false, text: dash }, and active is 0', () => {
    const [row] = ROWS;
    const figures = stripFigures((row as Row).s);
    const none: StripFigure = { value: null, approx: false, text: DASH };
    expect(figures.speed).toEqual(none);
    expect(figures.remaining).toEqual(none);
    expect(figures.eta).toEqual(none);
    expect(figures.active).toEqual({ value: '0', approx: false, text: '0' });
  });

  it('row 3: remaining is { value: 180.0 MB, approx: true, text: ~180.0 MB }', () => {
    const figures = stripFigures((ROWS[2] as Row).s);
    expect(figures.remaining).toEqual({ value: '180.0 MB', approx: true, text: '~180.0 MB' });
    expect(figures.eta).toEqual({ value: '0:30', approx: true, text: '~0:30' });
    expect(figures.speed).toEqual({ value: '6.0 MB/s', approx: false, text: '6.0 MB/s' });
    expect(figures.active).toEqual({ value: '2', approx: false, text: '2' });
  });

  it('row 6: a stall shows 0 B/s with the unit, as a value and as text', () => {
    expect(stripFigures((ROWS[5] as Row).s).speed).toEqual({ value: '0 B/s', approx: false, text: '0 B/s' });
  });

  it('row 2: an exact figure has no marker anywhere', () => {
    expect(stripFigures((ROWS[1] as Row).s).remaining).toEqual({ value: '150.0 MB', approx: false, text: '150.0 MB' });
    expect(stripFigures((ROWS[1] as Row).s).eta).toEqual({ value: '0:30', approx: false, text: '0:30' });
  });

  it('has exactly the four figures, and each figure exactly value, approx and text', () => {
    for (const row of ALL_ROWS) {
      const figures = stripFigures(row.s);
      expect(Object.keys(figures).sort(), row.n).toEqual(['active', 'eta', 'remaining', 'speed']);
      for (const key of KEYS) expect(Object.keys(figures[key]).sort(), `${row.n} ${key}`).toEqual(['approx', 'text', 'value']);
    }
  });
});

describe('stripFigures: the rules, one by one', () => {
  it('speed is formatSpeed(speed) when the speed is above 0, whatever active is', () => {
    for (const speed of [0.4, 0.5, 1, 1023, 1024, 1536, MB, 5 * MB, 2 * GB, MAX, 2 * MAX]) {
      for (const active of [0, 1, 7]) {
        const figure = stripFigures({ speed, active, remaining: null, eta: null }).speed;
        expect(figure, `${speed} / ${active}`).toEqual({ value: formatSpeed(speed), approx: false, text: formatSpeed(speed) });
      }
    }
  });

  it('speed is 0 B/s when the speed is 0 and something is active, and not known when nothing is', () => {
    for (const active of [1, 2, 1234, MAX]) expect(stripFigures({ speed: 0, active, remaining: null, eta: null }).speed, `active ${active}`).toEqual({ value: '0 B/s', approx: false, text: '0 B/s' });
    expect(stripFigures({ speed: 0, active: 0, remaining: null, eta: null }).speed).toEqual({ value: null, approx: false, text: DASH });
  });

  it('speed is never approximate, even when every estimate beside it is', () => {
    for (const row of ALL_ROWS) expect(stripFigures(row.s).speed.approx, row.n).toBe(false);
  });

  it('active is String(active), never null and never approximate, for any count', () => {
    for (const active of [0, 1, 2, 9, 10, 999, 1000, 1234, 123456, MAX]) {
      for (const remaining of [null, rem(MB, true), rem(MB, false)]) {
        expect(stripFigures({ speed: 0, active, remaining, eta: null }).active, `${active}`).toEqual({ value: String(active), approx: false, text: String(active) });
      }
    }
  });

  it('remaining is not known when s.remaining is null, whatever the other three say', () => {
    for (const speed of [0, MB]) {
      for (const active of [0, 3]) {
        for (const e of [null, eta(30, false), eta(30, true)]) {
          expect(stripFigures({ speed, active, remaining: null, eta: e }).remaining, `${speed} ${active} ${JSON.stringify(e)}`).toEqual({ value: null, approx: false, text: DASH });
        }
      }
    }
  });

  it('remaining is formatBytes(bytes) with its own approx flag, whatever eta says', () => {
    for (const bytes of [0, 1, 1023, 1024, 1536, MB, 150 * MB, 5 * GB, 2000 * GB, MAX, 2 * MAX]) {
      for (const approx of [false, true]) {
        for (const e of [null, eta(30, false), eta(30, true)]) {
          const figure = stripFigures({ speed: MB, active: 1, remaining: rem(bytes, approx), eta: e }).remaining;
          expect(figure, `${bytes} ${approx} ${JSON.stringify(e)}`).toEqual({ value: formatBytes(bytes), approx, text: (approx ? '~' : '') + formatBytes(bytes) });
        }
      }
    }
  });

  it('eta is not known when s.eta is null, whatever the other three say', () => {
    for (const speed of [0, MB]) {
      for (const active of [0, 3]) {
        for (const r of [null, rem(MB, false), rem(MB, true)]) {
          expect(stripFigures({ speed, active, remaining: r, eta: null }).eta, `${speed} ${active} ${JSON.stringify(r)}`).toEqual({ value: null, approx: false, text: DASH });
        }
      }
    }
  });

  it('eta is formatEta(seconds) with its own approx flag, whatever remaining says', () => {
    for (const seconds of [0, 1, 4, 30, 59, 60, 61, 3599, 3600, 3661, 86400, 360000, MAX]) {
      for (const approx of [false, true]) {
        for (const r of [null, rem(MB, false), rem(MB, true)]) {
          const figure = stripFigures({ speed: MB, active: 1, remaining: r, eta: eta(seconds, approx) }).eta;
          expect(figure, `${seconds} ${approx} ${JSON.stringify(r)}`).toEqual({ value: formatEta(seconds), approx, text: (approx ? '~' : '') + formatEta(seconds) });
        }
      }
    }
  });

  it('a zero remaining or eta is a figure, not a dash', () => {
    const figures = stripFigures({ speed: 1, active: 1, remaining: rem(0, false), eta: eta(0, false) });
    expect(figures.remaining.value).toBe('0 B');
    expect(figures.eta.value).toBe('0:00');
  });
});

describe('stripFigures: the three promises of StripFigure', () => {
  // value: "The figure without its marker; null when it is not known."
  it('value never carries the ~ marker or the dash, and is null exactly when the figure is not known', () => {
    for (const row of ALL_ROWS) {
      const figures = stripFigures(row.s);
      for (const key of KEYS) {
        const { value } = figures[key];
        if (value !== null) {
          expect(value.startsWith('~'), `${row.n} ${key}`).toBe(false);
          expect(value, `${row.n} ${key}`).not.toBe(DASH);
          expect(value.length, `${row.n} ${key}`).toBeGreaterThan(0);
        }
      }
    }
  });

  // approx: "True when the figure is an estimate. Always false when value is null."
  it('approx is false whenever value is null', () => {
    for (const row of ALL_ROWS) {
      const figures = stripFigures(row.s);
      for (const key of KEYS) if (figures[key].value === null) expect(figures[key].approx, `${row.n} ${key}`).toBe(false);
    }
  });

  it('approx is true for exactly the estimates the summary marks, on remaining and eta only', () => {
    for (const row of ALL_ROWS) {
      const figures = stripFigures(row.s);
      expect(figures.remaining.approx, `${row.n} remaining`).toBe(row.s.remaining?.approx ?? false);
      expect(figures.eta.approx, `${row.n} eta`).toBe(row.s.eta?.approx ?? false);
      expect(figures.speed.approx, `${row.n} speed`).toBe(false);
      expect(figures.active.approx, `${row.n} active`).toBe(false);
    }
  });

  it('approx is a boolean on every figure', () => {
    for (const row of ALL_ROWS) for (const key of KEYS) expect(typeof stripFigures(row.s)[key].approx, `${row.n} ${key}`).toBe('boolean');
  });

  // text: "What the strip shows: "~" before an estimate, "—" when not known."
  it('text starts with ~ exactly when approx is true', () => {
    for (const row of ALL_ROWS) {
      const figures = stripFigures(row.s);
      for (const key of KEYS) expect(figures[key].text.startsWith('~'), `${row.n} ${key}`).toBe(figures[key].approx);
    }
  });

  it('text is the dash exactly when value is null, and the dash is U+2014, the one formatBytes(null) returns', () => {
    expect(DASH).toBe(formatBytes(null));
    expect(DASH.codePointAt(0)).toBe(0x2014);
    for (const row of ALL_ROWS) {
      const figures = stripFigures(row.s);
      for (const key of KEYS) expect(figures[key].text === DASH, `${row.n} ${key}`).toBe(figures[key].value === null);
    }
  });

  it('text is (approx ? ~ : empty) + (value, or the dash when null)', () => {
    for (const row of ALL_ROWS) {
      const figures = stripFigures(row.s);
      for (const key of KEYS) {
        const { value, approx, text } = figures[key];
        expect(text, `${row.n} ${key}`).toBe((approx ? '~' : '') + (value ?? DASH));
      }
    }
  });
});

describe('stripFigures: every shape of Summary, against the rules written out again', () => {
  /** 6.7's rules, written independently of the implementation. */
  const expected = (s: Summary): StripFigures => {
    const make = (value: string | null, approx: boolean): StripFigure => ({ value, approx, text: (approx ? '~' : '') + (value ?? DASH) });
    return {
      speed: s.speed > 0 ? make(formatSpeed(s.speed), false) : s.active > 0 ? make('0 B/s', false) : make(null, false),
      active: make(String(s.active), false),
      remaining: s.remaining === null ? make(null, false) : make(formatBytes(s.remaining.bytes), s.remaining.approx),
      eta: s.eta === null ? make(null, false) : make(formatEta(s.eta.seconds), s.eta.approx),
    };
  };

  const SPEEDS = [0, 0.4, 1, 1536, MB, 2 * GB, 2 * MAX];
  const ACTIVES = [0, 1, 1234];
  const REMAININGS: Array<Summary['remaining']> = [null, rem(0, false), rem(150 * MB, false), rem(150 * MB, true), rem(2 * MAX, false)];
  const ETAS: Array<Summary['eta']> = [null, eta(0, false), eta(30, false), eta(3661, true), eta(MAX, true)];

  it('matches the rules for the whole grid: speed 0 or above, active 0 or above, remaining and eta missing, exact or approximate', () => {
    const wrong: string[] = [];
    let count = 0;
    for (const speed of SPEEDS) {
      for (const active of ACTIVES) {
        for (const remaining of REMAININGS) {
          for (const e of ETAS) {
            const s: Summary = { speed, active, remaining, eta: e };
            count += 1;
            try {
              expect(stripFigures(s)).toEqual(expected(s));
            } catch {
              wrong.push(JSON.stringify(s));
            }
          }
        }
      }
    }
    expect(count).toBe(SPEEDS.length * ACTIVES.length * REMAININGS.length * ETAS.length);
    expect(wrong).toEqual([]);
  });

  it('gives finite text for the finite outputs of C2 amendment A3: no Infinity, NaN or exponent', () => {
    const big: Summary = { speed: 2 * MAX, active: 2, remaining: rem(2 * MAX, true), eta: eta(MAX, true) };
    for (const text of texts(stripFigures(big))) expect(text).not.toMatch(/Infinity|NaN|e\+/);
  });
});

describe('stripFigures: the idle summary and the input', () => {
  it('stripFigures(summary([])) is row 1: it ties the function to C2\'s idle summary', () => {
    const idle = stripFigures(summary([]));
    expect(idle).toEqual(stripFigures((ROWS[0] as Row).s));
    expect(texts(idle)).toEqual([DASH, '0', DASH, DASH]);
  });

  it.each(ALL_ROWS.map((row) => [row.n, row] as const))('row %s: the input is unchanged after the call', (_n, row) => {
    const before = structuredClone(row.s);
    stripFigures(row.s);
    expect(row.s).toEqual(before);
  });

  it('accepts a deeply frozen Summary: it writes nothing into its input', () => {
    for (const row of ALL_ROWS) {
      const frozen = structuredClone(row.s);
      if (frozen.remaining !== null) Object.freeze(frozen.remaining);
      if (frozen.eta !== null) Object.freeze(frozen.eta);
      Object.freeze(frozen);
      expect(texts(stripFigures(frozen)), row.n).toEqual([...row.text]);
    }
  });

  it('gives the same answer twice for the same input', () => {
    for (const row of ALL_ROWS) expect(stripFigures(row.s), row.n).toEqual(stripFigures(row.s));
  });
});

describe('stripFigures: the language does not matter', () => {
  afterEach(() => setLanguage('en'));

  it('gives the same four texts for row 3 after setLanguage(ar)', () => {
    setLanguage('ar');
    expect(texts(stripFigures((ROWS[2] as Row).s))).toEqual(['6.0 MB/s', '2', '~180.0 MB', '~0:30']);
  });

  it.each(ALL_ROWS.map((row) => [row.n, row] as const))('row %s gives the same texts in Arabic as in English', (_n, row) => {
    const english = stripFigures(row.s);
    setLanguage('ar');
    const arabic = stripFigures(row.s);
    expect(arabic).toEqual(english);
    expect(texts(arabic)).toEqual([...row.text]);
  });

  it('keeps Western digits and the ASCII tilde in Arabic', () => {
    setLanguage('ar');
    for (const row of ALL_ROWS) for (const text of texts(stripFigures(row.s))) expect(text, row.n).not.toMatch(/[٠-٩۰-۹∼؛]/);
  });
});
