/**
 * The per-tab candidate lists (A4b, Y13): IndexedDB database `fetchly-candidates` v1, one object store, key `tabId`.
 * The factory is injected (E1); this module does not import or change the pairing store, whose 3000 ms deadline
 * pattern it copies.
 *
 * One shared open promise serves every operation. Each operation is handed over synchronously and its transaction is
 * created when that promise settles, so transactions are created in hand-over order, waiting for nothing else. Inside a
 * transaction every request is issued synchronously or from a request handler of the same transaction: no await, promise
 * callback, chrome call or timer sits between the transaction's creation and its last request. One 3000 ms deadline
 * covers the open and the transaction: past it, no transaction is created, and a created one is aborted.
 *
 * Every write reports `{ invalidate, recent }` once its transaction completed (Y10's recent set): `invalidate` is true
 * when it committed anything other than appending a new entry, filling a Referer or adding a first address with none
 * dropped; `recent` is the firstSeen of the
 * stored entry for the observation it was given, when that entry has its document, the record's current epoch and
 * `refererSeen: true` and its first address (if any), else null. A failed or timed-out operation changes nothing and answers
 * `{ invalidate: false, recent: null }` (a read: `[]`). A record of the wrong shape is deleted by the next write or
 * sweep, never repaired; a click read leaves it alone.
 */
import type { Candidate } from '../../../src/shared/protocol';
import { changeWithEffect, parseRecord, recentFor, select, sweepRecord, TABS_MAX, type Change, type Click } from './candidateModel';

// Handler properties typed so that the real DOM objects are assignable.
type Handler = ((ev: never) => unknown) | null;

export interface CandRequestLike {
  readonly result: unknown;
  onsuccess: Handler;
  onerror: Handler;
}
export interface CandCursorLike {
  readonly key: unknown;
  readonly value: unknown;
  continue(): void;
  update(value: unknown): unknown;
  delete(): unknown;
}
export interface CandObjectStoreLike {
  get(key: number): CandRequestLike;
  put(value: unknown, key: number): CandRequestLike;
  /** Takes any stored key: a record under a key that is not a tab id is deleted as a wrong shape. */
  delete(key: unknown): CandRequestLike;
  clear(): CandRequestLike;
  count(): CandRequestLike;
  getAllKeys(): CandRequestLike;
  getAll(): CandRequestLike;
  openCursor(): CandRequestLike;
}
export interface CandTransactionLike {
  objectStore(name: string): CandObjectStoreLike;
  oncomplete: Handler;
  onabort: Handler;
  onerror: Handler;
  abort(): void;
}
export interface CandDatabaseLike {
  readonly objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string): unknown;
  transaction(storeNames: string, mode: 'readonly' | 'readwrite'): CandTransactionLike;
  close(): void;
  onversionchange: Handler;
  onclose: Handler;
}
export interface CandOpenRequestLike {
  readonly result: CandDatabaseLike;
  onsuccess: Handler;
  onerror: Handler;
  onblocked: Handler;
  onupgradeneeded: Handler;
}
export interface CandIdbFactoryLike {
  open(name: string, version: number): CandOpenRequestLike;
}

export interface CandidateStoreDeps {
  /** The IndexedDB factory of the extension origin; undefined when the browser has none. */
  idb: CandIdbFactoryLike | undefined;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

/** What a write tells the recent set (Y10). */
export interface StoreEffect {
  invalidate: boolean;
  recent: number | null;
  /** True only when the address transaction confirmed the same non-null page key. */
  samePage?: true;
}

export interface CandidateStore {
  apply(tabId: number, event: Change, now: number, guard?: { readonly samePage: boolean }): Promise<StoreEffect>;
  remove(tabId: number): Promise<StoreEffect>;
  clear(): Promise<StoreEffect>;
  sweep(now: number): Promise<StoreEffect>;
  /** Y16 at a click: one readonly transaction with one get; nothing is deleted. */
  read(tabId: number, click: Click, now: number): Promise<Candidate[]>;
  /**
   * Advances each time the current connection is lost or replaced (a close event, a version change, or an
   * InvalidStateError from a closed connection), so the data behind it may be gone (review-2 B). Read-only.
   */
  readonly connectionGeneration: number;
}

const DB_NAME = 'fetchly-candidates';
const DB_VERSION = 1;
const STORE_NAME = 'tabs';
/** One deadline for the open and the transaction together (Y13, as A2's store). */
const DEADLINE_MS = 3000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
/** Y13: a stored key is a tab id (a non-negative safe integer); a record under any other key is a wrong shape. */
const isTabKey = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

const NOTHING: StoreEffect = { invalidate: false, recent: null };
/** The outcome of a commit that could not be stopped nor confirmed: the recent set must be emptied. */
const UNKNOWN: StoreEffect = { invalidate: true, recent: null };

/** The work of one operation inside its transaction; it returns a getter read at oncomplete. */
type Work<T> = (store: CandObjectStoreLike, abort: () => void) => () => T;

export function createCandidateStore(deps: CandidateStoreDeps): CandidateStore {
  /** The one shared open; reset when it fails or the connection is closed, so a later operation opens again. */
  let opening: Promise<CandDatabaseLike> | null = null;
  /** See CandidateStore.connectionGeneration. */
  let generation = 0;

  /** The connection behind `which` is lost: when it is the current one, the next operation opens again (review-1 #15). */
  function lost(which: Promise<CandDatabaseLike>): void {
    if (opening !== which) return;
    opening = null;
    generation += 1;
  }

  function database(): Promise<CandDatabaseLike> {
    if (opening !== null) return opening;
    const current = new Promise<CandDatabaseLike>((resolve, reject) => {
      const factory = deps.idb;
      if (factory === undefined) {
        reject(new Error('no IndexedDB'));
        return;
      }
      let request: CandOpenRequestLike;
      try {
        request = factory.open(DB_NAME, DB_VERSION);
      } catch (e) {
        reject(e);
        return;
      }
      request.onupgradeneeded = () => {
        const upgrading = request.result;
        if (!upgrading.objectStoreNames.contains(STORE_NAME)) upgrading.createObjectStore(STORE_NAME);
      };
      request.onerror = () => reject(new Error('open failed'));
      request.onblocked = () => reject(new Error('open blocked'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          lost(current);
          db.close();
        };
        // The browser closed the connection (review-1 #15): the next operation opens again.
        db.onclose = () => lost(current);
        resolve(db);
      };
    });
    opening = current;
    current.catch(() => {
      if (opening === current) opening = null;
    });
    return current;
  }

  /**
   * One transaction under the deadline. `failed` answers a confirmed no-change (no transaction, an abort that returned,
   * onabort); `unknown` answers a deadline whose abort was refused (the commit had started).
   */
  function run<T>(mode: 'readonly' | 'readwrite', work: Work<T>, failed: T, unknown: T): Promise<T> {
    return new Promise<T>((resolve) => {
      let settled = false;
      let tx: CandTransactionLike | null = null;
      const finish = (value: T): void => {
        if (settled) return;
        settled = true;
        deps.clearTimer(timer);
        resolve(value);
      };
      /** True when abort() returned: a confirmed rollback. */
      const aborted = (): boolean => {
        try {
          tx?.abort();
          return true;
        } catch {
          return false;
        }
      };
      const timer = deps.setTimer(() => {
        if (tx === null || aborted()) finish(failed);
        else finish(unknown);
      }, DEADLINE_MS);
      const connection = database();
      connection.then(
        (db) => {
          // Past the deadline: no transaction is created.
          if (settled) return;
          let created: CandTransactionLike;
          try {
            created = db.transaction(STORE_NAME, mode);
          } catch (e) {
            // A closed connection (no close event seen): this operation fails, the next one opens again.
            if (isObject(e) && e.name === 'InvalidStateError') lost(connection);
            finish(failed);
            return;
          }
          tx = created;
          let value: (() => T) | null = null;
          created.oncomplete = () => finish(value === null ? failed : value());
          created.onabort = () => finish(failed);
          try {
            value = work(created.objectStore(STORE_NAME), () => void aborted());
          } catch {
            finish(aborted() ? failed : unknown);
          }
        },
        () => finish(failed),
      );
    });
  }

  /** Runs `next` from a request's success handler; a throw there aborts the transaction. */
  const guarded =
    (abort: () => void, next: () => void): (() => void) =>
    () => {
      try {
        next();
      } catch {
        abort();
      }
    };

  /**
   * Y11, Y13 step 5: the 51st tab. Every wrong-shape record (a value of the wrong shape, or any value under a key that is
   * not a tab id) is the drop; only when there is none, the smallest writtenAt.
   */
  function makeRoom(store: CandObjectStoreLike, abort: () => void, then: (dropped: boolean) => void): void {
    const count = store.count();
    count.onsuccess = guarded(abort, () => {
      if (typeof count.result !== 'number' || count.result < TABS_MAX) {
        then(false);
        return;
      }
      const keys = store.getAllKeys();
      const values = store.getAll();
      values.onsuccess = guarded(abort, () => {
        const ks = Array.isArray(keys.result) ? (keys.result as unknown[]) : [];
        const vs = Array.isArray(values.result) ? (values.result as unknown[]) : [];
        const wrong: unknown[] = [];
        let victim: { key: number; writtenAt: number } | null = null;
        ks.forEach((key, i) => {
          const record = isTabKey(key) ? parseRecord(vs[i]) : null;
          if (record === null || !isTabKey(key)) {
            wrong.push(key);
            return;
          }
          if (victim === null || record.writtenAt < victim.writtenAt || (record.writtenAt === victim.writtenAt && key < victim.key)) {
            victim = { key, writtenAt: record.writtenAt };
          }
        });
        const drop = wrong.length > 0 ? wrong : victim === null ? [] : [(victim as { key: number }).key];
        for (const key of drop) store.delete(key);
        then(drop.length > 0);
      });
    });
  }

  return {
    get connectionGeneration() {
      return generation;
    },

    apply: (tabId, event, now, guard) =>
      run<StoreEffect>(
        'readwrite',
        (store, abort) => {
          let effect: StoreEffect = NOTHING;
          const get = store.get(tabId);
          get.onsuccess = guarded(abort, () => {
            // Earlier address transactions have priority. Refuse the observation unless every
            // intervening update confirmed the same page, including when an update failed.
            if (guard && !guard.samePage) return;
            const raw = get.result;
            const record = raw === undefined ? null : parseRecord(raw);
            let invalidate = false;
            if (raw !== undefined && record === null) {
              // A wrong shape is "no record", and it is deleted.
              store.delete(tabId);
              invalidate = true;
            }
            const next = changeWithEffect(record, event, now);
            if (event.type === 'address' && record !== null && next.effect === 'none') {
              effect = { invalidate: false, recent: null, samePage: true };
              return;
            }
            const recent = event.type === 'add' ? recentFor(next.record, event.entry) : null;
            if (next.effect === 'none' || next.record === null) {
              effect = { invalidate, recent };
              return;
            }
            const value = next.record;
            if (next.effect === 'other') invalidate = true;
            if (record === null) {
              // A new record: room for it first, in the same transaction; the 51st-tab drop invalidates.
              makeRoom(store, abort, (dropped) => {
                store.put(value, tabId);
                effect = { invalidate: invalidate || dropped, recent };
              });
              return;
            }
            store.put(value, tabId);
            effect = { invalidate, recent };
          });
          return () => effect;
        },
        NOTHING,
        UNKNOWN,
      ),

    remove: (tabId) =>
      run<StoreEffect>(
        'readwrite',
        (store, abort) => {
          let effect: StoreEffect = NOTHING;
          const get = store.get(tabId);
          get.onsuccess = guarded(abort, () => {
            if (get.result === undefined) return;
            store.delete(tabId);
            effect = { invalidate: true, recent: null };
          });
          return () => effect;
        },
        NOTHING,
        UNKNOWN,
      ),

    clear: () =>
      run<StoreEffect>(
        'readwrite',
        (store, abort) => {
          let effect: StoreEffect = NOTHING;
          const count = store.count();
          count.onsuccess = guarded(abort, () => {
            if (typeof count.result !== 'number' || count.result === 0) return;
            store.clear();
            effect = { invalidate: true, recent: null };
          });
          return () => effect;
        },
        NOTHING,
        UNKNOWN,
      ),

    sweep: (now) =>
      run<StoreEffect>(
        'readwrite',
        (store, abort) => {
          let removed = false;
          const cursor = store.openCursor();
          cursor.onsuccess = guarded(abort, () => {
            const at = cursor.result as CandCursorLike | null;
            if (at === null || at === undefined) return;
            // A record under a key that is not a tab id is a wrong shape, whatever its value (review-1 #14).
            const verdict = isTabKey(at.key) ? sweepRecord(at.value, now) : { kind: 'delete' as const };
            if (verdict.kind === 'delete') {
              at.delete();
              removed = true;
            } else if (verdict.kind === 'put') {
              at.update(verdict.record);
              removed = true;
            }
            at.continue();
          });
          return () => ({ invalidate: removed, recent: null });
        },
        NOTHING,
        UNKNOWN,
      ),

    read: (tabId, click, now) =>
      run<Candidate[]>(
        'readonly',
        (store, abort) => {
          let list: Candidate[] = [];
          const get = store.get(tabId);
          get.onsuccess = guarded(abort, () => {
            if (get.result === undefined) return;
            list = select(parseRecord(get.result), click, now);
          });
          return () => list;
        },
        [],
        [],
      ),
  };
}
