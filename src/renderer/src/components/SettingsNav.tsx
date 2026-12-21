import { useEffect, useState, type RefObject } from 'react';
import { S } from '../strings';
import { Icon } from './Icon';

const targets = '[data-section], [data-jump]';
const keyOf = (el: HTMLElement) => el.dataset.section ?? el.dataset.jump;

export function SettingsNav({ body }: { body: RefObject<HTMLDivElement | null> }) {
  const [active, setActive] = useState('appearance');
  const items = [
    ['appearance', 'palette', S.appearance],
    ['downloads', 'download', S.downloadsSection],
    ['folders', 'folder', S.organize.title],
    ['speed', 'pulse', S.settingsNav.speed],
    ['schedule', 'clock', S.settingsNav.schedule],
    ['media', 'film', S.settingsNav.media],
    ['browser', 'globe', S.browserTitle],
  ] as const;

  // The panel is a later sibling. Its ref is assigned after this component's layout effects.
  useEffect(() => {
    const panel = body.current;
    if (!panel) return;
    const track = () => {
      const headings = Array.from(panel.querySelectorAll<HTMLElement>(targets));
      const top = panel.getBoundingClientRect().top;
      const atEnd = panel.scrollTop > 0 && panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 1;
      // Several destinations can share the last scroll position in a tall window.
      const focused = headings.find(el => el === document.activeElement && el.getBoundingClientRect().top >= top - 1);
      const current = atEnd ? focused ?? headings.at(-1) : headings.reverse().find(el => el.getBoundingClientRect().top <= top + 34);
      setActive(current && keyOf(current) || 'appearance');
    };
    panel.addEventListener('scroll', track);
    track();
    return () => panel.removeEventListener('scroll', track);
  }, [body]);

  function jump(key: string) {
    const target = body.current?.querySelector<HTMLElement>(`[data-section="${key}"], [data-jump="${key}"]`);
    if (!target) return;
    target.scrollIntoView({ block: 'start' });
    target.focus({ preventScroll: true });
    setActive(key);
  }

  return (
    <nav className="settings-nav" aria-label={S.settingsTitle}>
      {items.map(([key, icon, text]) => (
        <button key={key} type="button" data-target={key} aria-current={active === key ? 'location' : undefined}
          onClick={() => jump(key)}>
          <Icon name={icon} size={18} />{text}
        </button>
      ))}
    </nav>
  );
}
