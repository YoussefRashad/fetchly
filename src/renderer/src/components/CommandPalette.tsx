import { useLayoutEffect, useRef, useState } from 'react';
import { matchingCommands, moveOption } from '../model/commandPalette';
import type { IconName } from '../model/icons';
import { S } from '../strings';
import { Icon } from './Icon';
import { useDialogFocus } from './useDialogFocus';
import '../commandPalette.css';

export type Command = { id: string; label: string; aliases: string; icon: IconName; run(): void };
const fallback = ['[data-control=commands]', 'main h1'];

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose(): void }) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const onKeyDown = useDialogFocus(root, onClose, fallback);
  const matches = matchingCommands(commands, query);
  const active = matches[index] ?? matches[0];
  const copy = S.commands;
  useLayoutEffect(() => { input.current?.focus(); }, []);
  useLayoutEffect(() => {
    root.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [active?.id, query]);

  function choose(item: Command) {
    onClose();
    item.run();
  }

  return <div className="backdrop command-shade" role="dialog" aria-modal="true" aria-label={copy.title}
    ref={root} onKeyDown={onKeyDown} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="command-palette">
      <header>
        <Icon name="search" size={21} />
        <input ref={input} role="combobox" aria-expanded="true" aria-autocomplete="list" aria-label={copy.search}
          aria-controls="command-results" aria-activedescendant={active ? 'cmd-' + active.id : undefined}
          autoComplete="off" spellCheck={false} maxLength={100} dir={query ? 'auto' : undefined} placeholder={copy.search}
          value={query} onChange={e => { setQuery(e.target.value); setIndex(0); }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex(moveOption(index, e.key === 'ArrowDown' ? 1 : -1, matches.length));
            } else if (e.key === 'Enter' && active && !e.repeat) {
              e.preventDefault();
              choose(active);
            }
          }} />
        <button type="button" aria-label={S.close} onClick={onClose}><Icon name="close" /></button>
      </header>
      <div role="listbox" aria-label={copy.title} id="command-results">
        {matches.map((item, i) => <div key={item.id} id={'cmd-' + item.id} data-command={item.id}
          role="option" aria-selected={item === active} onMouseMove={() => setIndex(i)}
          onMouseDown={e => e.preventDefault()} onClick={() => choose(item)}>
          <Icon name={item.icon} size={18} /><span>{item.label}</span>
          {item === active && <kbd aria-hidden="true">Enter</kbd>}
        </div>)}
      </div>
      {!active && <p role="status">{copy.empty}</p>}
      <footer><span><kbd>↑ ↓</kbd> {copy.move}</span><span><kbd>Esc</kbd> {S.close}</span></footer>
    </div>
  </div>;
}
