import type { FetchlyApi, MaintenanceResult, PortableResult } from '../../../shared/types';

export type UpdatePhase = 'checking' | 'updating' | 'saving';
type Message = MaintenanceResult | PortableResult | 'unknown' | 'partial';
export interface UpdateOutcome { available: boolean; messages: Message[]; preview?: string }
type Api = Pick<FetchlyApi, 'checkUpdates' | 'downloadPortable' | 'updateComponents'>;

/** One user gesture. Each offer is consumed at most once, even on a lost reply. */
export async function applyUpdates(api: Api, phase: (step: UpdatePhase) => void): Promise<UpdateOutcome> {
  phase('checking');
  const check = await api.checkUpdates().catch(() => null);
  if (!check?.ok) return { available: false, messages: [check?.code === 'updateBusy' ? 'busy' : 'unknown'] };

  const { portable, support, incomplete } = check.value;
  const messages = new Set<Message>();
  let available = false;
  let promoted = false;
  if (support) {
    phase('updating');
    const result = await api.updateComponents().catch(() => null);
    const outcome = result?.ok ? result.value : result?.code === 'updateBusy' ? 'busy' : 'failed';
    promoted = outcome === 'updated';
    if (outcome !== 'updated' && outcome !== 'current') {
      messages.add(outcome);
      available = true;
    }
  }
  if (portable.state === 'available') {
    phase('saving');
    const result = await api.downloadPortable().catch(() => null);
    const outcome = result?.ok ? result.value : 'failed';
    if (outcome !== 'saved') available = true;
    messages.add(outcome);
  }
  if (incomplete || portable.state === 'unknown') {
    messages.add(promoted ? 'partial' : 'unknown');
  }
  const preview = portable.state === 'preview' ? portable.version : undefined;
  if (!messages.size && (promoted || !preview)) messages.add(promoted ? 'updated' : 'current');
  return { available: available || !!preview, messages: [...messages].reverse(), ...(preview && { preview }) };
}
