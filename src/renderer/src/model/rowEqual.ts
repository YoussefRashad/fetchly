import type { Job, JobLive } from '../../../shared/types';

/** The value of an own key, or undefined when the object lacks it (an inherited property does not count). */
function own(record: object, key: PropertyKey): unknown {
  return Object.hasOwn(record, key) ? (record as Record<PropertyKey, unknown>)[key] : undefined;
}

/** The enumerable own string and symbol keys of an object. */
function enumerableKeys(record: object): PropertyKey[] {
  return Reflect.ownKeys(record).filter((key) => Object.prototype.propertyIsEnumerable.call(record, key));
}

/**
 * Value equality: Object.is-equal values are equal; two arrays by length and elements in order; two non-array
 * objects over the union of the enumerable own string and symbol keys of both, each side read by its own value
 * (undefined when the key is not its own); anything else is not equal.
 */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const aIsArray = Array.isArray(a);
  if (aIsArray !== Array.isArray(b)) return false;
  if (aIsArray) {
    const left = a as unknown[];
    const right = b as unknown[];
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) if (!same(left[i], right[i])) return false;
    return true;
  }
  for (const key of enumerableKeys(a)) if (!same(own(a, key), own(b, key))) return false;
  for (const key of enumerableKeys(b)) {
    if (!Object.prototype.propertyIsEnumerable.call(a, key) && !same(own(a, key), own(b, key))) return false;
  }
  return true;
}

/**
 * True when the two jobs and the two live entries are equal by value, over the enumerable own string and symbol keys
 * of either side, each side read by its own value.
 */
export function sameRow(a: Job, b: Job, liveA: JobLive | undefined, liveB: JobLive | undefined): boolean {
  return same(a, b) && same(liveA, liveB);
}
