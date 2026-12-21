import type { BinName, MaintenanceResult, PortableOffer, PortableResult, UpdateReport } from '../shared/types';

interface Updates {
  portable: { check(): Promise<PortableOffer>; save(dir: string): Promise<PortableResult> };
  support(): Promise<{ names: BinName[]; incomplete: boolean }>;
  folder(): Promise<string | null>;
  maintain(selected: readonly BinName[]): Promise<number | 'busy' | 'failed'>;
}

/** No renderer-provided paths, tags, URLs or tool names. A check grants one
 * offer to this window. Native folder selection is always required to save. */
export function updateActions(deps: Updates) {
  let busy = false;
  let available = false;
  let pending: BinName[] = [];
  return {
    async checkUpdates(): Promise<UpdateReport | null> {
      if (busy) return null;
      busy = true;
      available = false;
      pending = [];
      try {
        const [portable, support] = await Promise.all([
          deps.portable.check().catch(() => ({ state: 'unknown' as const })),
          deps.support().catch(() => ({ names: [], incomplete: true })),
        ]);
        available = portable.state === 'available';
        pending = support.names;
        return { portable, support: pending.length > 0, incomplete: support.incomplete };
      } finally {
        busy = false;
      }
    },
    async downloadPortable(): Promise<PortableResult> {
      if (busy || !available) return 'unavailable';
      busy = true;
      try {
        const directory = await deps.folder();
        if (!directory) return 'cancelled';
        const result = await deps.portable.save(directory);
        if (result === 'saved') available = false;
        return result;
      } catch {
        return 'failed';
      } finally {
        busy = false;
      }
    },
    async updateComponents(): Promise<MaintenanceResult> {
      if (busy) return 'busy';
      if (!pending.length) return 'failed';
      busy = true;
      const selected = pending;
      pending = [];
      try {
        const promoted = await deps.maintain(selected);
        if (typeof promoted !== 'number') return promoted;
        return promoted > 0 ? 'updated' : 'current';
      } catch {
        return 'failed';
      } finally {
        busy = false;
      }
    },
  };
}
