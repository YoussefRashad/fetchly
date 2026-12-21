import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { isLanguageSetting, isThemeSetting } from '../../../shared/i18n';
import type { AppStatus, BinStatus, ErrorInfo, PairingsView, ServerStatus, Settings } from '../../../shared/types';
import { errorText, settingsOutcome, statusMessage } from '../errors';
import { unsupportedFolder } from '../model/folderChoice';
import { presets } from '../model/dock';
import { matchesSettings, pendingEdits, rebaseSettings } from '../model/settingsDraft';
import type { SettingsSection } from '../model/settingsSection';
import { S } from '../strings';
import { Icon } from './Icon';
import { SmartFolders } from './SmartFolders';
import { DownloadSchedule } from './DownloadSchedule';
import { decodeQuality, encodeQuality, parseLangs, qualityOptions } from './quality';
import { useDialogFocus } from './useDialogFocus';
import '../settingsControls.css';
import '../organization.css';

import type { Updates } from '../useUpdates';

interface Props {
  updates: Updates;
  settings: Settings;
  schedule: AppStatus['schedule'];
  onSaved(s: Settings): void;
  onPreviewLanguage(language: Settings['language']): void;
  pendingSave: Partial<Settings> | null;
  onPendingSave(request: Partial<Settings> | null): void;
  /** Something to tell after the dialog closed (a save that worked with a warning); App shows it in its banner. */
  onNotice(info: ErrorInfo): void;
  onClose(): void;
  /** On mount only: the section whose heading is scrolled into view (as near the top as the scroll range allows) and focused. null or absent: none. */
  initialSection?: SettingsSection | null;
  /** True while the Add sheet is open over the drawer: the drawer can then take no focus and no click. */
  inert: boolean;
}

/** Where focus goes back when the drawer closes and its opener cannot take it (a language change remounts the rail). */
const SETTINGS_RETURN_FOCUS: readonly string[] = ['nav.rail .rail-settings'];

const EMPTY_VIEW: PairingsView = { pairings: [], codeOpen: false, unsaved: false };

/**
 * The "Browser" panel: the server state, pairing with a code, the paired browsers and Unpair.
 * Pairing is offered only while the server listens on the port in the form (a changed port is saved first).
 */
function BrowserPanel({ draftPort }: { draftPort: number }) {
  const [server, setServer] = useState<ServerStatus | null>(null);
  const [view, setView] = useState<PairingsView>(EMPTY_VIEW);
  const [code, setCode] = useState<{ text: string; until: number } | null>(null);
  // Monotonic (performance.now()), so a change of the Windows clock does not move the countdown.
  const [now, setNow] = useState(() => performance.now());
  const [error, setError] = useState<string | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [statusFailed, setStatusFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const reading = useRef(false);
  const acting = useRef(false);
  const revision = useRef(0);

  // A poll that started before a mutation must never restore the old code or browser list.
  const refresh = useCallback(async () => {
    if (reading.current || acting.current) return;
    const request = ++revision.current;
    reading.current = true;
    try {
      const next = await window.fetchly.pairings();
      if (request !== revision.current) return;
      setView(next);
      setLoaded(true);
      setReadFailed(false);
      if (!next.codeOpen) setCode(null);
    } catch {
      if (request !== revision.current) return;
      setReadFailed(true);
      setCode(null);
    } finally {
      if (request === revision.current) reading.current = false;
    }
  }, []);

  useEffect(() => {
    let active = true;
    let needStatus = true;
    function receive(server: ServerStatus) {
      if (!active) return;
      needStatus = false;
      setServer(server);
      setStatusFailed(false);
    }
    let pushed = false;
    const stop = window.fetchly.onStatus(s => {
      pushed = true;
      receive(s.server);
    });
    function poll() {
      if (needStatus) {
        needStatus = false;
        void window.fetchly.status().then(
          s => { if (active && !pushed) receive(s.server); },
          () => {
            if (!active || pushed) return;
            needStatus = true;
            setStatusFailed(true);
          },
        );
      }
      void refresh();
    }
    poll();
    const timer = setInterval(poll, 1000);
    return () => {
      active = false;
      revision.current++;
      reading.current = false;
      clearInterval(timer);
      stop();
    };
  }, [refresh]);

  useEffect(() => {
    if (!code) return undefined;
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [code]);

  async function change(action: 'start' | 'cancel' | { unpair: string }) {
    if (acting.current) return;
    acting.current = true;
    const request = ++revision.current;
    reading.current = false;
    setBusy(true);
    setError(null);
    if (action === 'cancel') setCode(null);
    try {
      const res = action === 'start' ? await window.fetchly.pairingStart()
        : action === 'cancel' ? await window.fetchly.pairingCancel()
        : await window.fetchly.unpair(action.unpair);
      if (request !== revision.current) return;
      if (!res.ok) setError(errorText(res));
      else if (res.value) {
        const at = performance.now();
        setNow(at);
        setCode({ text: res.value.pairingString, until: at + res.value.lifetimeMs });
      }
    } catch {
      if (request !== revision.current) return;
      setCode(null);
      setError(S.pairingUnchecked);
    } finally {
      if (request === revision.current) {
        acting.current = false;
        await refresh();
        setBusy(false);
      }
    }
  }

  const unavailable = readFailed || statusFailed;
  const disabled = busy || !loaded || unavailable;
  const listening = server?.state === 'listening';
  const canPair = server?.state === 'listening' && server.port === draftPort;
  const left = code ? Math.max(0, Math.ceil((code.until - now) / 1000)) : 0;

  let line: string;
  if (server === null) line = S.serverChecking;
  else if (server.state === 'listening') line = S.serverListening(server.port);
  else if (server.state === 'portBusy') line = S.serverPortBusy(server.port);
  else line = statusMessage(server);

  return (
    <>
      <p className="note">{line}</p>
      {code || view.codeOpen ? (
        <div className="row">
          {!code ? <span>{S.codeHidden}</span> : left > 0 ? (
            <>
              <span>{S.pairEnter}</span>
              <strong style={{ fontFamily: 'monospace', fontSize: '1.25em', userSelect: 'all' }}>{code.text}</strong>
              <small>{S.pairExpiresIn(left)}</small>
            </>
          ) : (
            <span>{S.pairExpired}</span>
          )}
          <button type="button" disabled={busy} onClick={() => void change('cancel')}>
            {S.pairCancel}
          </button>
        </div>
      ) : (
        <>
          <button type="button" disabled={disabled || !canPair} onClick={() => void change('start')}>
            {S.pairBrowser}
          </button>
          {listening && !canPair && <small>{S.pairSaveFirst}</small>}
        </>
      )}
      {loaded && (view.pairings.length === 0 ? (
        <p className="muted">{S.noPairings}</p>
      ) : (
        <ul className="tools">
          {view.pairings.map((p) => (
            <li key={p.id}>
              <strong>{p.label}</strong> <span>{S.pairedAt(new Date(p.pairedAt).toLocaleString(S.dateLocale))}</span>{' '}
              <button type="button" disabled={disabled} onClick={() => void change({ unpair: p.id })}>
                {S.unpair}
              </button>
            </li>
          ))}
        </ul>
      ))}
      {view.unsaved && (
        <p className="error" role="status">
          {S.pairingsUnsaved}
        </p>
      )}
      {(error || unavailable) && (
        <p className="error" role="alert">
          {unavailable ? S.browserUnavailable : error}
        </p>
      )}
    </>
  );
}

export function SettingsDialog({ updates, settings, schedule, pendingSave, onPendingSave, onSaved, onPreviewLanguage, onNotice, onClose: closeDrawer, initialSection, inert }: Props) {
  const root = useRef<HTMLDivElement>(null);
  // True while a Save is pending: the drawer then refuses to close, so it cannot be reopened over a stale draft or
  // remounted by that Save's language change (amendment 2, A4). The close function reads the ref (Esc's document
  // listener keeps the first render's function); the state disables Save and Close.
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const restoreSaveFocus = useRef(false);
  // Disabling Save sends keyboard focus to the body. Restore it only if the drawer stayed
  // open and focus hasn't moved to a different control or a browser hand-off sheet.
  useLayoutEffect(() => {
    if (saving || !restoreSaveFocus.current) return;
    restoreSaveFocus.current = false;
    if (!inert && document.activeElement === document.body) saveButton.current?.focus();
  }, [saving, inert]);
  // Esc (both handlers) and the Close button all go through this.
  const onClose = (): void => {
    if (savingRef.current) return;
    closeDrawer();
  };
  const onKeyDown = useDialogFocus(root, onClose, SETTINGS_RETURN_FOCUS);
  const [edits, setEdits] = useState<Partial<Settings>>(() => pendingSave ?? {});
  const draft = rebaseSettings(settings, edits);
  const folderHintId = useId();
  const showFolderHint = unsupportedFolder(draft.downloadDir);
  const invalidFolder = showFolderHint && draft.downloadDir !== settings.downloadDir;
  const [picking, setPicking] = useState(false);
  const [checked, setChecked] = useState(false);
  // Keep the editing mode independent of the number. Typing 2048 must not unmount the field.
  const [customMode, setCustomLimit] = useState<boolean | null>(null);
  const customLimit = customMode ?? !presets.includes(draft.speedLimitKbps);
  const [invalidLimit, setInvalidLimit] = useState(false);
  const limitField = useRef<HTMLInputElement>(null);
  const revealLimit = useRef(false);
  const limitHintId = useId();
  const limitUnitsId = useId();
  const limitErrorId = useId();
  const [typedLangs, setLangs] = useState<string | null>(null);
  const langs = typedLangs ?? draft.subtitleLangs.join(', ');
  const [verified, setVerified] = useState(false);
  const [binsUnavailable, setBinsUnavailable] = useState(false);
  const [readingBins, setReadingBins] = useState(false);
  const [bins, setBins] = useState<BinStatus[]>([]);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  // False once this drawer is unmounted: a Save that resolves later must not close or mark a drawer opened since
  // (amendment 1, A2). Set in the effect body, so StrictMode's replay leaves it true.
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Keep the drawer mounted throughout RTL changes, including a recovered draft.
  useLayoutEffect(() => onPreviewLanguage(draft.language), [draft.language, onPreviewLanguage]);

  const [previewFailed, setPreviewFailed] = useState(false);
  const previewed = useRef(false);
  useEffect(() => {
    if (!previewed.current && draft.theme === settings.theme) return;
    previewed.current = true;
    let current = true;
    void window.fetchly.previewTheme(draft.theme).then(
      result => { if (current) setPreviewFailed(!result.ok); },
      () => { if (current) setPreviewFailed(true); },
    );
    return () => { current = false; };
  }, [draft.theme, settings.theme]);

  useEffect(() => () => {
    // The main process knows whether a Save succeeded even if its reply was lost.
    if (previewed.current) void window.fetchly.previewTheme(null).catch(() => undefined);
  }, []);

  const binRevision = useRef(0);
  const readBins = useCallback(async () => {
    const request = ++binRevision.current;
    setReadingBins(true);
    try {
      const next = await window.fetchly.binaries();
      if (request !== binRevision.current) return;
      setBins(next);
      setBinsUnavailable(false);
    } catch {
      if (request === binRevision.current) setBinsUnavailable(true);
    } finally {
      if (request === binRevision.current) setReadingBins(false);
    }
  }, []);

  // A newly opened drawer must also read the versions when an earlier drawer’s update finishes.
  const replacing = updates.busy === 'video' || updates.busy === 'maintenance';
  useEffect(() => {
    if (replacing) return;
    void readBins();
    return () => { binRevision.current++; };
  }, [readBins, replacing]);

  // On mount only: a later change of initialSection while the dialog is open does nothing. A section with no heading
  // does nothing either. The scroll is instant, so nothing moves under reduced motion.
  useEffect(() => {
    if (initialSection === null || initialSection === undefined) return;
    const heading = dialog.current?.querySelector<HTMLElement>(`[data-section="${initialSection}"]`);
    if (!heading) return;
    heading.scrollIntoView({ block: 'start' });
    heading.focus({ preventScroll: true });
  }, []);

  // A saved custom limit must not steal focus when the user opens another section.
  useLayoutEffect(() => {
    if (customLimit && (revealLimit.current || invalidLimit)) {
      revealLimit.current = false;
      limitField.current?.focus({ preventScroll: true });
      limitField.current?.closest('.limit-custom')?.scrollIntoView({ block: 'nearest' });
    }
  }, [customLimit, invalidLimit]);

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setVerified(false);
    setEdits(d => ({ ...d, [key]: value }));
  };

  async function browse() {
    try {
      const picked = await window.fetchly.pickFolder();
      if (picked) {
        setVerified(false);
        set('downloadDir', picked);
        setError(null);
      }
    } catch {
      setError(S.paste.folderFailed);
    }
  }

  async function verify(request: Partial<Settings>) {
    try {
      const stored = await window.fetchly.getSettings();
      onSaved(stored);
      onPendingSave(null);
      if (mounted.current) setVerified(true);
    } catch {
      // Keep this guard in App so closing and reopening cannot turn a read retry into another write.
      onPendingSave(request);
    }
  }

  async function save() {
    if (savingRef.current || picking) return;
    // A pending write is always checked before validating an unrelated, newer draft.
    if (!pendingSave) {
      setChecked(true);
      const invalid = dialog.current?.querySelector<HTMLElement>('[data-setting-invalid="true"]');
      if (invalid) {
        invalid.focus({ preventScroll: true });
        invalid.scrollIntoView({ block: 'center' });
        return;
      }
    }
    if (!pendingSave && limitField.current && !limitField.current.validity.valid) {
      setInvalidLimit(true);
      limitField.current.focus();
      return;
    }
    restoreSaveFocus.current = document.activeElement === saveButton.current;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    setVerified(false);
    try {
      if (pendingSave) {
        await verify(pendingSave);
        return;
      }
      const request = { ...draft, subtitleLangs: parseLangs(langs) };
      let res;
      try {
        res = await window.fetchly.setSettings(request);
      } catch {
        // Capture intent against the submission baseline. A later Dock speed edit must survive reopening.
        await verify(pendingEdits(settings, request));
        return;
      }
      const { saved, notice, failure } = settingsOutcome(res);
      if (failure !== null) {
        if (mounted.current) setError(errorText(failure));
        return;
      }
      if (saved !== null) onSaved(saved);
      if (notice !== null) onNotice(notice);
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
    if (mounted.current) onClose();
  }

  // The draft can change while the read is outstanding. Compare the values the user sees now.
  const verification = verified && matchesSettings({ ...draft, subtitleLangs: parseLangs(langs) }, settings)
    ? S.saveMatches : S.saveDiffers;
  const previewing = draft.language !== settings.language || (draft.theme !== settings.theme && !previewFailed);
  const saveNotice = pendingSave ? S.saveUnchecked : verified ? verification : null;
  const texts = S.updates;
  const report = updates.report;
  const locked = !!updates.busy;
  const updateUnknown = updates.video === 'unknown';
  const updateNote = updates.video === 'updated' ? S.videoUpdated
    : typeof updates.video === 'object' ? errorText(updates.video) : null;
  const missingComponents = !binsUnavailable && bins.some(b => !b.installed);
  const refreshVersions = (
    <button type="button" disabled={readingBins || locked} onClick={() => void readBins()}>{S.refreshVersions}</button>
  );

  return (
    <div className="backdrop" ref={root} tabIndex={-1} onKeyDown={onKeyDown} inert={inert} role="dialog" aria-modal="true" aria-label={S.settingsTitle}>
      <div className="dialog drawer" ref={dialog}>
        <h2 tabIndex={-1}>{S.settingsTitle}</h2>

        <div className="dialog-body" onChange={() => setVerified(false)}>
          <h3 data-section="appearance" tabIndex={-1}>
            <Icon name="palette" />
            {S.appearance}
            {previewing && (
              <small className="appearance-preview" key={draft.language + draft.theme} role="status">
                {S.appearancePreview}
              </small>
            )}
          </h3>
          <div className="row">
            <label>
              {S.language}
              <select disabled={saving} value={draft.language} onChange={(e) => isLanguageSetting(e.target.value) && set('language', e.target.value)}>
                <option value="system">{S.languageSystem}</option>
                {/* Each language is named in itself, so it can be found from either. */}
                <option value="en" lang="en">
                  English
                </option>
                <option value="ar" lang="ar">
                  العربية
                </option>
              </select>
            </label>
            <label>
              {S.theme}
              <select disabled={saving} value={draft.theme} onChange={(e) => isThemeSetting(e.target.value) && set('theme', e.target.value)}>
                <option value="system">{S.themeSystem}</option>
                <option value="light">{S.themeLight}</option>
                <option value="dark">{S.themeDark}</option>
              </select>
            </label>
          </div>

          {previewFailed && <p role="alert" className="note">{S.themePreviewFailed}</p>}

          <h3 data-section="downloads" tabIndex={-1}>
            <Icon name="download" />
            {S.downloadsSection}
          </h3>
          <label>
            {S.downloadDir}
            <span className="row">
              <input disabled={saving} type="text" dir="ltr" value={draft.downloadDir}
                data-setting-invalid={invalidFolder} aria-invalid={invalidFolder}
                aria-describedby={showFolderHint ? folderHintId : undefined}
                onChange={(e) => set('downloadDir', e.target.value)} spellCheck={false} />
              <button disabled={saving} type="button" onClick={() => void browse()}>
                {S.browse}
              </button>
            </span>
          </label>
          {showFolderHint && <small className="folder-warning" id={folderHintId} role="alert">{S.destination.unsupported}</small>}
          <label className="check">
            <input disabled={saving} type="checkbox" checked={draft.askEveryTime} onChange={(e) => set('askEveryTime', e.target.checked)} />
            {S.askEveryTime}
          </label>
          <SmartFolders rules={draft.folderRules} saved={settings.folderRules} disabled={saving || picking} checked={checked}
            onPicking={setPicking} onChange={rules => set('folderRules', rules)} />

          <label className="concurrency">
            {S.maxConcurrent}
            <input
              disabled={saving}
              type="number"
              dir="ltr"
              min={1}
              max={8}
              value={draft.maxConcurrent}
              onChange={(e) => set('maxConcurrent', Number(e.target.value))}
            />
          </label>
          <div className="speed-control" role="group" aria-label={S.dock.cap} aria-describedby={limitHintId}>
            <span>{S.dock.cap}</span>
            <div className="limit-presets">
              {presets.map(limit => (
                <button disabled={saving} key={limit} type="button" aria-pressed={!customLimit && limit === draft.speedLimitKbps}
                  onClick={() => {
                    setVerified(false);
                    setInvalidLimit(false);
                    setCustomLimit(false);
                    set('speedLimitKbps', limit);
                  }}>
                  {limit ? <bdi dir="ltr">{limit / 1024} MB/s</bdi> : S.dock.unlimited}
                </button>
              ))}
              <button disabled={saving} type="button" data-speed="custom" aria-pressed={customLimit} aria-expanded={customLimit}
                onClick={() => {
                  if (customLimit) return limitField.current?.focus();
                  revealLimit.current = true;
                  setCustomLimit(true);
                }}>
                {S.speedCustom}
              </button>
            </div>
            {customLimit && (
              <div className="limit-custom">
                <label>
                  {S.speedValue}
                  <input
                    disabled={saving}
                    ref={limitField}
                    type="number"
                    dir="ltr"
                    min={1}
                    max={Number.MAX_SAFE_INTEGER}
                    step={1}
                    required
                    defaultValue={draft.speedLimitKbps || ''}
                    aria-invalid={invalidLimit}
                    aria-describedby={invalidLimit ? limitErrorId : limitUnitsId}
                    onChange={(e) => {
                      setCustomLimit(true);
                      setInvalidLimit(false);
                      set('speedLimitKbps', Number(e.target.value));
                    }}
                  />
                </label>
                <small id={limitUnitsId}><bdi dir="ltr">1 MB/s = 1024 KB/s</bdi></small>
                {invalidLimit && <small id={limitErrorId} role="alert">{S.speedInvalid}</small>}
              </div>
            )}
            <small id={limitHintId}>{S.speedLimitHint}</small>
          </div>
          <DownloadSchedule settings={settings} draft={draft} schedule={schedule} disabled={saving}
            checked={checked} onChange={set} />

          <label>
            {S.defaultQuality}
            <select disabled={saving} value={encodeQuality(draft.defaultQuality)} onChange={(e) => set('defaultQuality', decodeQuality(e.target.value))}>
              {qualityOptions(null).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {S.defaultSubtitles}
            <input disabled={saving} type="text" dir="ltr" value={langs} onChange={(e) => setLangs(e.target.value)} spellCheck={false} />
            <small>{S.subtitlesHint}</small>
          </label>
          <label className="check">
            <input disabled={saving} type="checkbox" checked={draft.preferMp4Max1080} onChange={(e) => set('preferMp4Max1080', e.target.checked)} />
            {S.preferMp4}
          </label>
          <label className="check">
            <input data-auto-resume="" disabled={saving || (!!draft.startWindow && !draft.autoResumeOnStart)} type="checkbox"
              checked={draft.autoResumeOnStart} onChange={(e) => set('autoResumeOnStart', e.target.checked)} />
            {S.autoResume}
          </label>
          {draft.startWindow && !draft.autoResumeOnStart && <small>{S.scheduler.restricted}</small>}

          <h3 data-section="browser" tabIndex={-1}>
            <Icon name="globe" />
            {S.browserTitle}
          </h3>
          <label>
            {S.serverPort}
            <input
              disabled={saving}
              type="number"
              min={1024}
              max={65535}
              value={Number.isFinite(draft.serverPort) ? draft.serverPort : ''}
              onChange={(e) => set('serverPort', e.target.valueAsNumber)}
            />
            <small>{S.serverPortHint}</small>
          </label>

          <BrowserPanel draftPort={draft.serverPort} />

          <h3 data-section="tools" tabIndex={-1}>
            <Icon name="wrench" />
            {S.tools}
          </h3>
          <div className="update-panel">
            <p className="update-hint">{texts.scope}</p>
            <button type="button" data-update-action="check" disabled={locked} onClick={() => void updates.run('check')}>
              {updates.busy === 'check' ? texts.checking : texts.check}
            </button>
            <div className="update-results" role="status">
              {updates.failure && <p>{texts.unknown}</p>}
              {report && <>
                <strong dir="ltr">Fetchly {report.installed}</strong>
                <p>{report.portable.state === 'available'
                  ? updates.saved !== 'saved' && texts.available(report.portable.version)
                  : texts[report.portable.state]}</p>
                <p>{texts.video[report.video]}</p>
              </>}
              {updates.saved && <p>{texts[updates.saved]}</p>}
            </div>
            {updates.offered && (
              <button type="button" data-update-action="portable" disabled={locked}
                onClick={() => void updates.run('save')}>{updates.busy === 'save' ? texts.saving : texts.save}</button>
            )}
            <p className="update-hint">{S.videoUpdateHint}</p>
            <button type="button" disabled={locked} onClick={() => void updates.run('video')}>
              {updates.busy === 'video' ? S.updating : S.updateVideo}
            </button>
            {updateNote && <p className="note" role="status">{updateNote}</p>}
            <p className="update-hint">{texts.hint}</p>
            <button type="button" data-update-action="components" disabled={locked}
              onClick={() => void updates.run('maintenance')}>{updates.busy === 'maintenance' ? texts.working : texts.components}</button>
            {updates.maintenance && <p role="status">{texts.maintenance[updates.maintenance]}</p>}
          </div>
          {!binsUnavailable && bins.some(b => b.installed && b.version === null) && (
            <div>{S.versionUnreadable} {refreshVersions}</div>
          )}
          <details className="update-details">
            <summary tabIndex={0}>{S.technicalDetails}</summary>
            <ul className="tools">
              {bins.map((b) => (
                <li key={b.name}>
                  <strong dir="ltr">{b.name}</strong> <span dir="auto">{b.installed ? (b.version ?? S.versionUnreadable) : S.notInstalled}</span>
                </li>
              ))}
            </ul>
          </details>
        </div>

        {(updateUnknown || binsUnavailable || missingComponents) && (
          <p className="error" role="alert">
            {updateUnknown && S.updateUnchecked} {binsUnavailable && S.versionsUnavailable}{' '}
            {missingComponents && S.missingComponents}
            {binsUnavailable && refreshVersions}
          </p>
        )}

        {(error || saveNotice) && (
          <p className="error" role="alert">
            {error ?? saveNotice}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" disabled={saving} onClick={onClose}>
            {previewing ? S.cancelAppearance : S.close}
          </button>
          <button type="button" ref={saveButton} className="primary" disabled={saving || picking} onClick={() => void save()}>
            {pendingSave ? S.checkAgain : S.save}
          </button>
        </div>
      </div>
    </div>
  );
}
