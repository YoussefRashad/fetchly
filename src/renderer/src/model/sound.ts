import type { Job, Snapshot } from '../../../shared/types';
import type { CommandEvent } from '../queueCommand';
import type { FinishedEvent } from './finished';
import type { Studio } from './studio';

export const cues = ['pause', 'resume', 'finish'] as const;
export type Cue = (typeof cues)[number];

export interface SoundSink {
  resume(): Promise<void>;
  play(cue: Cue, previewPack?: Studio['pack']): void | Promise<void>;
  stop(): void;
  dispose(): void;
}

type Cancel = () => void;
type Command = CommandEvent['command'];

interface Intent {
  verb: 'pause' | 'resume';
  candidates: Set<string>;
  observed: Set<string>;
  accepted: boolean;
  playing: boolean;
  deadline: number;
  cancelExpiry: Cancel;
}

const BURST_MS = 500;
// A late IPC result must not turn an unrelated future state change into a local action.
const INTENT_MS = 10_000;

/** A group toast can also mean its last unfinished member disappeared or was skipped. */
function successfulFinish(prev: Snapshot, next: Snapshot, events: readonly FinishedEvent[]): boolean {
  if (events.length === 0) return false;
  const groups = new Set<string>();
  for (const event of events) {
    if (event.kind === 'job') return true;
    if (event.failed === 0) groups.add(event.group.id);
  }
  if (!groups.size) return false;
  const previous = new Map<string, Job>();
  for (const job of prev.jobs) {
    if (job.groupId !== null && !previous.has(job.id)) previous.set(job.id, job);
  }
  const seen = new Set<string>();
  for (const job of next.jobs) {
    if (job.groupId === null || seen.has(job.id)) continue;
    seen.add(job.id);
    if (job.state !== 'done' || !groups.has(job.groupId)) continue;
    const before = previous.get(job.id);
    if (before?.groupId === job.groupId && before.state !== 'done') return true;
  }
  return false;
}

function active(job: Job): boolean {
  return job.state === 'queued' || job.state === 'probing' || job.state === 'downloading';
}

function forgetMember(intent: Intent, id: string): void {
  intent.candidates.delete(id);
  intent.observed.delete(id);
}

/** Keep looking only while the original subjects could still confirm the requested transition. */
function observe(intent: Intent, prev: Map<string, Job>, next: Map<string, Job>): void {
  for (const id of intent.candidates) {
    const before = prev.get(id);
    const after = next.get(id);
    if (before && after && !before.interrupted && !after.interrupted) {
      const pause = intent.verb === 'pause';
      const reached = pause ? after.state === 'paused' : active(after);
      const eligible = pause ? active(before) : before.state === 'paused';
      if (reached && (eligible || intent.observed.has(id))) {
        intent.observed.add(id);
        continue;
      }
      if (eligible && (pause ? active(after) : after.state === 'paused')) continue;
    }
    forgetMember(intent, id);
  }
}

/** One window session. Timers, foreground checks and all Web Audio operations are injected. */
export class SoundSession {
  private mode: 'muted' | 'unlocking' | 'enabled' | 'disposed' = 'muted';
  private generation = 0;
  private previewId = 0;
  private previewing = false;
  private burst: Cancel | null = null;
  private readonly intents = new Map<Command, Intent>();

  constructor(
    private readonly sink: SoundSink,
    private readonly foreground: () => boolean,
    private readonly after: (delay: number, run: () => void) => Cancel,
    private readonly status: (enabled: boolean, failed: boolean) => void,
    private readonly now: () => number,
  ) {}

  private clear(): void {
    this.generation++;
    this.previewId++;
    this.previewing = false;
    this.burst?.();
    this.burst = null;
    for (const intent of this.intents.values()) intent.cancelExpiry();
    this.intents.clear();
    this.sink.stop();
  }

  private mute(failed: boolean): void {
    this.mode = 'muted';
    this.clear();
    this.status(false, failed);
  }

  background(): void {
    if (this.mode === 'unlocking') this.mute(false);
    else if (this.mode === 'enabled') this.clear();
  }

  dispose(): void {
    this.mode = 'disposed';
    this.clear();
    this.sink.dispose();
  }

  /** Called directly from the enable button. No snapshot or focus event can unlock audio. */
  async toggle(): Promise<void> {
    if (this.mode === 'disposed') return;
    if (this.mode !== 'muted') return this.mute(false);
    if (!this.foreground()) return;
    const generation = this.generation;
    this.mode = 'unlocking';
    this.status(true, false);
    try {
      await this.sink.resume();
      if (this.generation !== generation) return;
      if (!this.foreground()) return this.mute(false);
      this.mode = 'enabled';
    } catch {
      if (this.generation === generation) this.mute(true);
    }
  }

  private ready(): boolean {
    if (this.mode !== 'enabled') return false;
    if (this.foreground()) return true;
    this.background();
    return false;
  }

  endPreview(): void {
    this.previewId++;
    if (this.previewing) this.sink.stop();
    this.previewing = false;
  }

  /** Only the explicit session toggle may unlock audio. A preview never changes transfer intents. */
  async preview(cue: Cue, pack: Studio['pack']): Promise<void> {
    if (!this.ready()) return;
    this.endPreview();
    const id = this.previewId;
    try {
      await this.sink.resume();
      if (id !== this.previewId || !this.ready()) return;
      this.previewing = true;
      await this.sink.play(cue, pack);
    } catch {
      if (id === this.previewId) this.mute(true);
    }
  }

  private async play(cue: Cue, command?: Command): Promise<void> {
    const generation = this.generation;
    try {
      if (!this.ready()) return;
      await this.sink.resume();
      if (generation !== this.generation || !this.ready()) return;
      if (command) {
        const intent = this.intents.get(command);
        if (!intent || this.expired(command, intent)) return;
        // The only confirmed group member may have failed while Web Audio was resuming.
        if (!intent.observed.size) {
          intent.playing = false;
          return;
        }
        this.drop(command);
      }
      this.endPreview();
      await this.sink.play(cue);
    } catch {
      if (generation === this.generation) this.mute(true);
    }
  }

  private drop(command: Command): void {
    this.intents.get(command)?.cancelExpiry();
    this.intents.delete(command);
  }

  // IPC and AudioContext.resume() can settle ahead of an overdue timer.
  private expired(command: Command, intent: Intent): boolean {
    if (this.now() < intent.deadline) return false;
    this.drop(command);
    return true;
  }

  private confirm(command: Command, intent: Intent): void {
    if (this.expired(command, intent)) return;
    if (!intent.accepted || !intent.observed.size || intent.playing) return;
    intent.playing = true;
    void this.play(intent.verb, command);
  }

  command({ command, phase }: CommandEvent): void {
    if (!this.ready()) return;
    if (phase === 'failed') {
      this.drop(command);
    } else if (phase === 'accepted') {
      const intent = this.intents.get(command);
      if (!intent) return;
      intent.accepted = true;
      this.confirm(command, intent);
    } else {
      const { verb } = command;
      if (verb === 'openFile' || verb === 'openFolder') return;
      const deadline = this.now() + INTENT_MS;
      for (const [older, intent] of this.intents) {
        // A command on one playlist member cannot supersede a sibling's pending transition.
        for (const id of command.jobIds) forgetMember(intent, id);
        if (!intent.candidates.size) this.drop(older);
      }
      if (verb !== 'pause' && verb !== 'resume') return;
      const candidates = new Set(command.jobIds);
      const remaining = deadline - this.now();
      if (remaining <= 0) return;
      this.intents.set(command, {
        verb, candidates, observed: new Set(), accepted: false, playing: false,
        deadline,
        cancelExpiry: this.after(remaining, () => this.drop(command)),
      });
    }
  }

  receive(prev: Snapshot, next: Snapshot, events: readonly FinishedEvent[]): void {
    if (!this.ready()) return;
    if (this.intents.size) {
      const before = new Map(prev.jobs.map(job => [job.id, job]));
      const after = new Map(next.jobs.map(job => [job.id, job]));
      for (const [command, intent] of this.intents) {
        observe(intent, before, after);
        if (!intent.candidates.size) this.drop(command);
        else this.confirm(command, intent);
      }
    }
    if (this.burst || !successfulFinish(prev, next, events)) return;
    const generation = this.generation;
    this.burst = this.after(BURST_MS, () => {
      if (generation !== this.generation) return;
      this.burst = null;
      void this.play('finish');
    });
  }
}
