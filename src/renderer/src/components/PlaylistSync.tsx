import { createContext, useContext, useRef, useState, useSyncExternalStore } from 'react';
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

interface Props {
  disabled: boolean;
  blocked(value: string): boolean;
  check(value: string): void;
}

export function SavedPlaylists({ disabled, blocked, check }: Props) {
  const t = S.playlistSync;
  const { lists, issue } = useSyncExternalStore(savedPlaylists.subscribe, savedPlaylists.read);
  const groups = useContext(PlaylistGroups);
  const [open, setOpen] = useState(false);
  const [chosen, choose] = useState('');
  const [confirm, setConfirm] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = lists.find(list => list.id === chosen) ?? lists[0];
  const corrupt = issue === 'corrupt';
  if (!selected && !corrupt) return null;

  function close() {
    setOpen(false);
    setConfirm(false);
  }

  return <div className="sync-picker" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) close();
  }} onKeyDown={event => {
    if (!open || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
    trigger.current?.focus();
  }}>
    <button type="button" data-sync="saved" ref={trigger} aria-expanded={open} title={t.saved}
      disabled={disabled} aria-label={t.saved} onClick={() => open ? close() : setOpen(true)}>
      <Icon name="stack" />
      <span>{t.saved}</span>
    </button>
    {open && !disabled && <section className="sync-panel" aria-label={t.saved}>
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
        if (!savedPlaylists.read().lists.length && !savedPlaylists.read().issue) {
          close();
          trigger.current?.closest('form')?.querySelector('input')?.focus();
        } else trigger.current?.focus();
      }}>{confirm ? t.confirm : corrupt ? t.reset : t.forget}</button>
    </section>}
  </div>;
}

export function SyncNotice() {
  const { issue } = useSyncExternalStore(savedPlaylists.subscribe, savedPlaylists.read);
  if (issue !== 'unsaved') return null;
  return <p role="alert" className="paste-warning">{S.playlistSync.unsaved}
    <button type="button" onClick={savedPlaylists.retry}>{S.retry}</button>
  </p>;
}
