import { useEffect, useState } from 'react';
import type { ProbePreview as Preview, Quality } from '../../../shared/types';
import { acceptThumbnail } from '../model/thumbnail';
import { S } from '../strings';
import { decodeQuality, encodeQuality, qualityOptions } from './quality';
import { Thumb } from './Thumb';
import '../probePreview.css';

/** A non-modal first step. A new paste, Settings or a browser offer can still take priority. */
interface Props {
  token: number;
  active: boolean;
  cancel(): void;
  defaultQuality: Quality | null;
  choose(value: Quality): void;
}

export function ProbePreview({ token, active, cancel, defaultQuality, choose }: Props) {
  // Settings can cover this check. Only a new token resets its selection and preview timers.
  const [selected, setSelected] = useState<Quality>();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    let live = true;
    const slowTimer = setTimeout(() => setSlow(true), 8000);
    // A cached result generally arrives before the timer. No extra request for those hits.
    const previewTimer = setTimeout(() => {
      void window.fetchly.previewProbe(token).then(
        value => { if (live && value?.title) setPreview(value); },
        () => { /* The full probe is authoritative and continues independently. */ },
      );
    }, 100);
    return () => {
      live = false;
      clearTimeout(previewTimer);
      clearTimeout(slowTimer);
    };
  }, [token]);
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      cancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, cancel]);

  if (!active) return null;

  return (
    <section className="probe-preview" aria-label={S.addTitle}>
      <span className="probe-preview-thumb" aria-hidden="true">
        {preview && <Thumb src={acceptThumbnail(preview.thumbnail)} icon="film" />}
      </span>
      <div role="status" aria-atomic="true">
        {preview ? <strong dir="auto">{preview.title}</strong> : <span className="probe-placeholder" aria-hidden="true" />}
        <span>{slow ? S.checkingSlow : preview ? S.checkingFormats : S.checking}</span>
      </div>
      {defaultQuality && (
        <label className="probe-quality">
          {S.preferredQuality}
          <span className="probe-choice">
            <select value={encodeQuality(selected ?? defaultQuality)} onChange={e => {
              const value = decodeQuality(e.target.value);
              setSelected(value);
              choose(value);
            }}>
              {qualityOptions(null).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </span>
        </label>
      )}
      <button type="button" onClick={cancel}>{S.stopCheck}</button>
    </section>
  );
}
