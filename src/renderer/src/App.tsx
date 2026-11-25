import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { dirOf, resolveLang } from '../../shared/i18n';
import type { AppStatus, ProbeResult, Settings, Snapshot } from '../../shared/types';
import { banners, type BannerAction } from './banners';
import { AddDialog } from './components/AddDialog';
import { Banners } from './components/Banners';
import { InstallScreen } from './components/InstallScreen';
import { JobList } from './components/JobList';
import { Rail } from './components/Rail';
import { SettingsDialog } from './components/SettingsDialog';
import { ShowAllContext } from './components/showAllContext';
import { SummaryStrip } from './components/SummaryStrip';
import { UrlBar } from './components/UrlBar';
import { filterCounts, type Filter } from './format';
import { isDocumentHidden, sectionForOpens } from './frame';
import { summary } from './model/summary';
import type { SettingsSection } from './model/settingsSection';
import { S, setLanguage } from './strings';

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>({ jobs: [], groups: [] });
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState<{ url: string; probe: ProbeResult } | null>(null);
  // null: Settings is closed. Open: the section to scroll to, null for the top.
  const [settingsAt, setSettingsAt] = useState<{ section: SettingsSection | null } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<BannerAction | null>(null);

  // The language is known once the settings are; everything below reads S in it.
  const lang = settings === null ? null : resolveLang(settings.language, navigator.language);
  if (lang !== null) setLanguage(lang);

  useLayoutEffect(() => {
    if (lang === null) return;
    document.documentElement.lang = lang;
    document.documentElement.dir = dirOf(lang);
  }, [lang]);

  const refresh = useCallback(async () => {
    setSnapshot(await window.fetchly.snapshot());
  }, []);

  useEffect(() => {
    const stopChanged = window.fetchly.onChanged(setSnapshot);
    // Subscribe first, then ask: the status is state, so whichever answer arrives last is current.
    const stopStatus = window.fetchly.onStatus(setStatus);
    void window.fetchly.status().then(setStatus);
    void refresh();
    void window.fetchly.getSettings().then(setSettings);
    void window.fetchly.startupNotice().then((n) => n && setMessage(n));
    return () => {
      stopChanged();
      stopStatus();
    };
  }, [refresh]);

  // D4: <html> has data-hidden exactly while the page is hidden (minimised, in the tray, or fully covered); the
  // style sheet pauses every animation under it. Set on mount from the state at that moment, then on every change.
  useEffect(() => {
    const apply = () => document.documentElement.toggleAttribute('data-hidden', isDocumentHidden(document.visibilityState));
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => document.removeEventListener('visibilitychange', apply);
  }, []);

  // "Show all" in the no-match state: back to All, with the focus on the All filter, not on the removed button.
  // No dependency, so the context value is the same on every render.
  const showAll = useCallback(() => {
    setFilter('all');
    document.querySelector<HTMLElement>('nav.rail .rail-item')?.focus();
  }, []);

  async function runBannerAction(action: BannerAction) {
    if (action === 'confirmStraysGone' && !window.confirm(S.confirmStraysGone)) return;
    setPending(action);
    try {
      const res = await window.fetchly[action]();
      if (!res.ok) setMessage(res.error);
    } finally {
      setPending(null);
    }
  }

  if (status === null || lang === null || settings === null) return null;
  if (status.engine.state === 'notInstalled') {
    return (
      <InstallScreen
        key={lang}
        onInstalled={() => {
          void window.fetchly.status().then(setStatus);
          void refresh();
        }}
      />
    );
  }

  const counts = filterCounts(snapshot.jobs);
  const totals = summary(snapshot.jobs);

  return (
    <div className="app" key={lang}>
      <Rail filter={filter} counts={counts} onFilter={setFilter} onOpenSettings={() => setSettingsAt({ section: null })} />

      <div className="frame">
        <UrlBar onProbed={(url, probe) => setAdding({ url, probe })} shortcutEnabled={adding === null && settingsAt === null} />
        <SummaryStrip summary={totals} />
        <Banners
          banners={banners(status, snapshot)}
          pending={pending}
          message={message}
          onAction={(action) => void runBannerAction(action)}
          onOpenSettings={(opens) => setSettingsAt({ section: sectionForOpens(opens) })}
          onCloseMessage={() => setMessage(null)}
        />
        <main>
          <ShowAllContext value={showAll}>
            <JobList snapshot={snapshot} filter={filter} onError={setMessage} />
          </ShowAllContext>
        </main>
      </div>

      {adding && <AddDialog url={adding.url} probe={adding.probe} settings={settings} onClose={() => setAdding(null)} />}
      {settingsAt && (
        <SettingsDialog settings={settings} onSaved={setSettings} initialSection={settingsAt.section} onClose={() => setSettingsAt(null)} />
      )}
    </div>
  );
}
