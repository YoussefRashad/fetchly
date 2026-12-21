import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Job } from '../../../shared/types';
import { formatEta } from '../format';
import { isCloseKey } from '../model/dialogFocus';
import { safeDockName } from '../model/followTransfer';
import { S } from '../strings';
import { Icon } from './Icon';
import '../dock.css';
import '../miniPlayer.css';

interface Props {
  job: Job | null;
  onClose(): void;
}

const initialVolume = 75;

function durationOf(media: HTMLVideoElement) {
  return Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
}

export function MiniPlayer({ job, onClose }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  // Only the menu activation that mounted this player may start playback.
  const [source] = useState(() => job?.state === 'done' && job.fileName
    ? { id: job.id, dir: job.dir, fileName: job.fileName } : null);
  const [failure, setFailure] = useState<'missing' | 'unavailable' | 'unsupported' | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(true);
  const [volume, setVolume] = useState(initialVolume);
  const text = S.player;
  const selected = source && job?.state === 'done' && job.id === source.id && job.dir === source.dir
    && job.fileName === source.fileName ? job : null;
  const problem = selected ? failure : 'missing';
  const name = selected ? safeDockName(selected) ?? text.title : text.title;

  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !isCloseKey(event)) return;
    event.preventDefault();
    onClose();
  });
  useEffect(() => {
    close.current?.focus({ preventScroll: true });
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, []);

  useEffect(() => {
    const media = video.current;
    if (!media || !source || problem) {
      // A removed file reappearing in a later snapshot must not reopen the player.
      if (problem === 'missing') setFailure('missing');
      if (document.activeElement === document.body) close.current?.focus({ preventScroll: true });
      return;
    }
    let live = true;
    let startPlaying = !document.hidden;
    function pauseWhenHidden() {
      if (document.hidden) {
        startPlaying = false;
        media?.pause();
      }
    }
    document.addEventListener('visibilitychange', pauseWhenHidden);
    async function open(element: HTMLVideoElement, jobId: string) {
      const result = await window.fetchly.dockPlayback(jobId);
      if (!live) return;
      if (!result.ok || !result.value?.startsWith('fetchly-video://local/')) {
        setFailure('unavailable');
        return;
      }
      element.muted = true;
      element.volume = initialVolume / 100;
      element.src = result.value;
      if (!startPlaying || document.hidden) return;
      try {
        await element.play();
      } catch (error) {
        // A paused or autoplay-blocked video can still be played manually.
        if (live && !(error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name))) {
          setFailure('unsupported');
        }
      }
    }
    void open(media, source.id).catch(() => { if (live) setFailure('unavailable'); });
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      media.pause();
      media.removeAttribute('src');
      media.load();
      void window.fetchly.dockPlayback(null).catch(() => {});
    };
  }, [source, problem]);

  function togglePlayback() {
    const media = video.current;
    if (!media || document.hidden) return;
    if (!media.paused) media.pause();
    else void media.play().catch(error => {
      if (media === video.current && error?.name !== 'AbortError') setFailure('unsupported');
    });
  }

  function updateVolume(value: number, silent: boolean) {
    const media = video.current;
    if (!media) return;
    media.volume = value / 100;
    media.muted = silent;
    setVolume(value);
    setMuted(silent);
  }

  const playLabel = playing ? text.pause : text.start;
  const muteLabel = muted ? text.unmute : text.mute;
  const currentTime = formatEta(Math.floor(elapsed));
  const totalTime = duration ? formatEta(Math.floor(duration)) : '—';

  return (
    <section className="fd-shell mini-player" data-expanded="true" aria-label={text.title}
      onDragOver={event => event.preventDefault()} onDrop={event => event.preventDefault()}>
      <div className="fd-handle" aria-hidden="true" />
      <header className="fd-head">
        <Icon name="film" size={18} />
        <bdi dir="auto" title={name}>{name}</bdi>
        <button ref={close} type="button" className="fd-open" data-player="close" onClick={onClose}
          title={text.close} aria-label={text.back} aria-keyshortcuts="Escape">
          <span>{text.back}</span><Icon name="open" size={17} />
        </button>
      </header>
      {problem ? (
        <div className="mp-message" role="alert" data-player="error">
          <Icon name="errorCircle" size={30} />
          <span>{text[problem]}</span>
        </div>
      ) : (
        <>
          <div className="mp-screen">
            <video ref={video} playsInline preload="metadata" disablePictureInPicture disableRemotePlayback
              aria-label={name} onContextMenu={event => event.preventDefault()}
              onLoadedMetadata={({ currentTarget: media }) => {
                if (!media.videoWidth || !media.videoHeight) setFailure('unsupported');
                else {
                  setDuration(durationOf(media));
                  setReady(true);
                }
              }}
              onDurationChange={event => setDuration(durationOf(event.currentTarget))}
              onTimeUpdate={event => setElapsed(event.currentTarget.currentTime)}
              onPlay={event => {
                if (document.hidden) event.currentTarget.pause();
                else setPlaying(true);
              }} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
              onError={() => setFailure('unsupported')} />
            {!ready && <div className="mp-message" role="status">{text.loading}</div>}
          </div>
          <div className="mp-controls">
            <input data-player="seek" type="range" dir="ltr" min={0} max={duration} step={0.1}
              value={Math.min(elapsed, duration)} disabled={!ready || !duration}
              aria-label={text.seek} aria-valuetext={currentTime + ' / ' + totalTime}
              onChange={event => {
                if (!video.current) return;
                video.current.currentTime = event.currentTarget.valueAsNumber;
                setElapsed(video.current.currentTime);
              }} />
            <button type="button" data-player="play" aria-label={playLabel} title={playLabel}
              disabled={!ready} onClick={togglePlayback}>
              <Icon name={playing ? 'pause' : 'play'} size={24} />
            </button>
            <bdi dir="ltr">{currentTime} <span>/ {totalTime}</span></bdi>
            <button type="button" data-player="mute" aria-label={muteLabel} title={muteLabel}
              disabled={!ready} onClick={() => updateVolume(volume || initialVolume, !muted)}>
              <Icon name={muted ? 'muted' : 'sound'} size={20} />
            </button>
            <input data-player="volume" type="range" dir="ltr" min={0} max={100} value={muted ? 0 : volume}
              disabled={!ready} aria-label={text.volume} aria-valuetext={(muted ? 0 : volume) + '%'}
              onChange={event => updateVolume(event.currentTarget.valueAsNumber, event.currentTarget.valueAsNumber === 0)} />
          </div>
        </>
      )}
    </section>
  );
}
