import type { MaintenanceResult, PortableOffer, PortableResult, UpdateReport } from '../shared/types';

interface Updates {
  installed: string;
  portable: { check(): Promise<PortableOffer>; save(dir: string): Promise<PortableResult> };
  video(): Promise<UpdateReport['video']>;
  folder(): Promise<string | null>;
  maintain(): Promise<MaintenanceResult>;
}

/** No renderer-provided paths, tags, URLs or tool names. A check grants one
 * offer to this window. Native folder selection is always required to save. */
export function updateActions(deps: Updates) {
  let busy = false;
  let available = false;
  return {
    async checkUpdates(): Promise<UpdateReport | null> {
      if (busy) return null;
      busy = true;
      available = false;
      try {
        const [portable, video] = await Promise.all([
          deps.portable.check().catch(() => ({ state: 'unknown' as const })),
          deps.video().catch(() => 'unknown' as const),
        ]);
        available = portable.state === 'available';
        return { portable, video, installed: deps.installed };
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
      busy = true;
      try {
        return await deps.maintain();
      } catch {
        return 'failed';
      } finally {
        busy = false;
      }
    },
  };
}
