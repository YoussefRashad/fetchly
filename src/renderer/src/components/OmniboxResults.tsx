import { useLayoutEffect, useRef } from 'react';
import { statusText } from '../format';
import type { Choice, ResultSection } from '../model/omniboxResults';
import type { IconName } from '../model/icons';
import { nameParts } from '../model/presentation';
import { S } from '../strings';
import { Icon } from './Icon';

/** A stable name for a choice, so a queue update never moves the highlight to another result. */
export function choiceKey(choice: Choice): string {
  switch (choice.kind) {
    case 'job': return 'job-' + choice.job.id;
    case 'group': return 'group-' + choice.id;
    case 'command': return 'command-' + choice.command.id;
    default: return choice.kind;
  }
}

/** Icon, text and side note of a choice. A link shows its host only, and never its path or login. */
function view(choice: Choice): { icon: IconName; text: string; note?: string; name?: boolean } {
  const t = S.omnibox;
  switch (choice.kind) {
    case 'check': return { icon: 'link', text: choice.host ? t.check(choice.host) : t.checkPlain };
    case 'review': return { icon: 'stack', text: t.review };
    case 'back': return { icon: 'link', text: choice.host ? t.back(choice.host) : t.backPlain };
    case 'job': return { icon: choice.job.kind === 'file' ? 'file' : 'film', text: choice.job.fileName ?? choice.job.title,
      note: statusText(choice.job), name: true };
    case 'group': return { icon: 'stack', text: choice.title, name: true };
    case 'all': return { icon: 'list', text: t.all(choice.count) };
    case 'command': return { icon: choice.command.icon, text: choice.command.label,
      ...(choice.command.on !== undefined && { note: choice.command.on ? t.on : t.off }) };
  }
}

interface Props {
  sections: ResultSection[];
  chosen: Choice | undefined;
  bad: boolean;
  onActive(choice: Choice): void;
  onChoose(choice: Choice): void;
}

export function OmniboxResults({ sections, chosen, bad, onActive, onChoose }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const t = S.omnibox;
  const count = sections.reduce((sum, section) => sum + section.choices.length, 0);
  const key = chosen && choiceKey(chosen);

  // The field sits below the summary, so the space left depends on the window and on the scroll.
  useLayoutEffect(() => {
    const panel = root.current;
    if (!panel) return;
    const fit = () => {
      const room = window.innerHeight - panel.getBoundingClientRect().top - 12;
      panel.style.maxBlockSize = Math.max(150, Math.min(room, 460)) + 'px';
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  useLayoutEffect(() => {
    root.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [key]);

  return <div className="omnibox-results" ref={root} onMouseDown={e => e.preventDefault()}>
    <div role="listbox" id="omnibox-results" aria-label={t.results}>
      {sections.map(section => <div role="group" key={section.name} aria-labelledby={'omnibox-section-' + section.name}>
        <div className="omnibox-section" role="presentation" id={'omnibox-section-' + section.name}>{t[section.name]}</div>
        {section.choices.map(choice => {
          const { icon, text, note, name } = view(choice);
          const held = choice.kind === 'check' && choice.held;
          const id = choiceKey(choice);
          const [stem, suffix] = nameParts(text);
          return <div key={id} id={'omnibox-' + id} role="option" aria-selected={id === key} aria-disabled={held || undefined}
            data-choice={choice.kind} data-command={choice.kind === 'command' ? choice.command.id : undefined}
            onMouseMove={() => { if (id !== key) onActive(choice); }} onClick={() => onChoose(choice)}>
            <Icon name={icon} size={18} />
            {name ? <span className="omnibox-text" title={text}>
              <bdi className="omnibox-name"><span className="name-stem">{stem}</span>{suffix && <bdi className="name-suffix">{suffix}</bdi>}</bdi>
            </span> : <span className="omnibox-text">{text}</span>}
            {held ? <small>{t.held}</small> : note ? <small>{note}</small> : id === key && <kbd aria-hidden="true">Enter</kbd>}
          </div>;
        })}
      </div>)}
    </div>
    {count === 0 && <p>{bad ? t.badLink : t.empty}</p>}
    <span role="status" className="sr-only">{count ? t.count(count) : bad ? t.badLink : t.empty}</span>
  </div>;
}
