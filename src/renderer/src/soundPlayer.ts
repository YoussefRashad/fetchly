import type { Cue, SoundSink } from './model/sound';

// Frequency sweep (Hz) and duration (s). One quiet sine per cue.
const tones: Record<Cue, [number, number, number]> = {
  pause: [440, 330, 0.1],
  resume: [330, 494, 0.12],
  finish: [659, 988, 0.22],
};

export function soundPlayer(): SoundSink {
  let context: AudioContext | undefined;
  let master: GainNode | undefined;
  const voices = new Map<OscillatorNode, GainNode>();

  function release(voice: OscillatorNode): void {
    voice.onended = null;
    voice.disconnect();
    voices.get(voice)?.disconnect();
    voices.delete(voice);
  }

  function stop(): void {
    for (const voice of voices.keys()) {
      release(voice);
      try { voice.stop(); } catch { /* The voice may have failed before start. */ }
    }
  }

  return {
    async resume() {
      context ??= new AudioContext();
      if (context.state !== 'running') await context.resume();
      if (context.state !== 'running') throw new Error('Audio unavailable');
      if (!master) {
        const gain = context.createGain();
        gain.gain.value = 0.04;
        gain.connect(context.destination);
        master = gain;
      }
    },
    play(cue) {
      if (!context || !master || context.state !== 'running') return;
      const [start, end, duration] = tones[cue];
      const now = context.currentTime;
      const voice = context.createOscillator();
      const envelope = context.createGain();
      voices.set(voice, envelope);
      voice.onended = () => release(voice);
      voice.frequency.setValueAtTime(start, now);
      voice.frequency.exponentialRampToValueAtTime(end, now + duration * 0.65);
      envelope.gain.setValueAtTime(0, now);
      envelope.gain.linearRampToValueAtTime(1, now + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.001, now + duration);
      voice.connect(envelope);
      envelope.connect(master);
      voice.start(now);
      voice.stop(now + duration);
    },
    stop,
    dispose() {
      stop();
      master?.disconnect();
      void context?.close().catch(() => {});
    },
  };
}
