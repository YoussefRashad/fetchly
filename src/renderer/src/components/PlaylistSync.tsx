import { createContext, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { Group, PlaylistEntry } from '../../../shared/types';
import { playlistId, playlistLink, playlistStore } from '../model/playlistSync';
import { S } from '../strings';
import { Icon } from './Icon';
import '../playlistSync.css';

export const PlaylistGroups = createContext<readonly Group[]>([]);
export const savedPlaylists = playlistStore(() => window.localStorage);

export function SavePlaylist({ id, entries }: { id: string; entries: PlaylistEntry[] }) {
  const t = S.playlistSync;
  const { lists, issue } = useSyncExternalStore(savedPlaylists.subscribe, savedPlaylists.read);
  const saved = lists.some(list => list.id === id);
  const allowed = issue !== 'blocked' && issue !== 'corrupt' && issue !== 'unsaved';
  return <div className="sync-save">
    {saved ? <span role="status">{t.savedHere}</span> : <>
      {allowed && <button type="button" data-sync="save" onClick={() => savedPlaylists.save(id, entries)}>
        {t.save}
      </button>}
      <small>{issue ? <span role="alert">{t[issue]}</span> : t.explain}</small>
    </>}
  </div>;
}

/** Whether Saved playlists has something to show: a list, or saved data that cannot be read. */
export function hasSavedPlaylists(): boolean {
  const { lists, issue } = savedPlaylists.read();
  return lists.length > 0 || issue === 'corrupt';
}

interface Props {
  /** The Tools button, which gets the focus back. */
  opener: RefObject<HTMLButtonElement | null>;
  blocked(value: string): boolean;
  check(value: string): void;
  onClose(): void;
}

export function SavedPlaylists({ opener, blocked, check, onClose }: Props) {
  const t = S.playlistSync;
  const { lists, issue } = useSyncExternalStore(savedPlaylists.subscribe, savedPlaylists.read);
  const groups = useContext(PlaylistGroups);
  const [chosen, choose] = useState('');
  const [confirm, setConfirm] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const selected = lists.find(list => list.id === chosen) ?? lists[0];
  const corrupt = issue === 'corrupt';
  useLayoutEffect(() => { panel.current?.querySelector<HTMLElement>('select, button')?.focus(); }, []);

  function close() {
    opener.current?.focus();
    onClose();
  }

  return <section className="sync-panel" ref={panel} aria-label={t.saved} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) onClose();
  }} onKeyDown={event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }}>
      {selected && <>
        <select aria-label={t.saved} value={selected.id}
          onChange={event => { choose(event.target.value); setConfirm(false); }}>
          {lists.map(list => {
            const group = groups.find(group => playlistId(group.url) === list.id);
            return <option key={list.id} value={list.id} dir="auto">
              {group ? group.title + ' · ' + list.id.slice(-6) : list.id}
            </option>;
          })}
        </select>
        <button type="button" data-sync="check" disabled={blocked(playlistLink(selected.id))}
          onClick={() => { close(); check(playlistLink(selected.id)); }}>
          <Icon name="retry" />{t.check}
        </button>
      </>}
      {(corrupt || issue === 'failed' || issue === 'unsaved') && <span role="alert">{t[issue]}</span>}
      <button type="button" data-sync={confirm ? 'confirm' : 'forget'} onClick={() => {
        if (!confirm) return setConfirm(true);
        if (selected) savedPlaylists.forget(selected.id);
        else savedPlaylists.reset();
        setConfirm(false);
        if (!savedPlaylists.read().lists.length && !savedPlaylists.read().issue) close();
      }}>{confirm ? t.confirm : corrupt ? t.reset : t.forget}</button>
  </section>;
}

export function SyncNotice() {
  const { issue } = useSyncExternalStore(savedPlaylists.subscribe, savedPlaylists.read);
  if (issue !== 'unsaved') return null;
  return <p role="alert" className="paste-warning">{S.playlistSync.unsaved}
    <button type="button" onClick={savedPlaylists.retry}>{S.retry}</button>
  </p>;
}
