import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { FolderRule } from '../../../shared/types';
import { unsupportedFolder } from '../model/folderChoice';
import { canonicalRuleValue } from '../model/settingsDraft';
import { S } from '../strings';
import { Icon } from './Icon';

interface Props {
  rules: FolderRule[];
  disabled: boolean;
  checked: boolean;
  onChange(rules: FolderRule[]): void;
  onPicking(picking: boolean): void;
}

export function SmartFolders({ rules, disabled, checked, onChange, onPicking }: Props) {
  const text = S.organize;
  const kinds = {
    host: { hint: text.hostHint, placeholder: 'files.example.com' },
    extension: { hint: text.extensionHint, placeholder: 'zip' },
    channel: { hint: text.channelHint, placeholder: 'UC…' },
  } satisfies Record<FolderRule['kind'], { hint: string; placeholder: string }>;
  const options = Object.keys(kinds) as FolderRule['kind'][];
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const focus = useRef<number | null>(null);
  const picker = useRef<HTMLButtonElement | null>(null);
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    if (disabled) return;
    // The native picker temporarily disables the controls. Restore keyboard focus after cancellation too.
    if (picker.current && document.activeElement === document.body) picker.current.focus();
    picker.current = null;
    if (focus.current === null) return;
    const fields = root.current?.querySelectorAll<HTMLInputElement>('.sf-value');
    (fields?.[focus.current] ?? root.current?.querySelector<HTMLButtonElement>('.sf-add'))?.focus();
    focus.current = null;
  }, [disabled, rules]);

  function change(index: number, patch: Partial<FolderRule>) {
    onChange(rules.map((rule, i) => i === index ? { ...rule, ...patch } : rule));
  }

  function move(from: number, to: number) {
    const next = rules.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    focus.current = to;
    onChange(next);
  }

  async function browse(index: number, button: HTMLButtonElement) {
    picker.current = button;
    onPicking(true);
    setFailed(false);
    try {
      const dir = await window.fetchly.pickFolder();
      if (dir) change(index, { dir });
    } catch {
      setFailed(true);
    } finally {
      onPicking(false);
    }
  }

  return (
    <div className="smart-folders" ref={root} role="group" aria-labelledby={id}>
      <div className="sf-heading">
        <strong id={id} data-jump="folders" tabIndex={-1}><Icon name="folder" size={18} />{text.title}</strong>
        <button type="button" className="sf-add" disabled={disabled || rules.length >= 32} onClick={() => {
          focus.current = rules.length;
          onChange([...rules, { kind: 'host', enabled: true, value: '', dir: '' }]);
        }}>{text.add}</button>
      </div>
      <small>{text.hint}</small>
      {rules.length >= 32 && <small role="status">{text.limit}</small>}
      {rules.map((rule, index) => {
        const name = text.rule(index + 1);
        const invalid = canonicalRuleValue(rule) === null;
        const { hint, placeholder } = kinds[rule.kind];
        const blocked = unsupportedFolder(rule.dir);
        const issue = invalid ? hint : blocked ? S.destination.unsupported : rule.dir ? null : text.destination;
        const showIssue = checked || (blocked && !invalid);
        const showChannelHint = rule.kind === 'channel' && invalid && !checked;
        const issueId = id + '-' + index;
        return (
          <div className="sf-rule" key={index} role="group" aria-label={name}>
            <div className="sf-actions">
              <b>{name}</b>
              <label className="check">
                <input type="checkbox" disabled={disabled} checked={rule.enabled}
                  onChange={event => change(index, { enabled: event.target.checked })} />
                {text.enabled}
              </label>
              <button type="button" data-rule="up" title={text.up} aria-label={text.up}
                disabled={disabled || index === 0} onClick={() => move(index, index - 1)}>
                <Icon name="chevronDown" />
              </button>
              <button type="button" data-rule="down" title={text.down} aria-label={text.down}
                disabled={disabled || index === rules.length - 1} onClick={() => move(index, index + 1)}>
                <Icon name="chevronDown" />
              </button>
              <button type="button" data-rule="remove" title={text.remove} aria-label={text.remove}
                disabled={disabled} onClick={() => {
                  focus.current = Math.min(index, rules.length - 2);
                  onChange(rules.filter((_, i) => index !== i));
                }}>
                <Icon name="trash" />
              </button>
            </div>
            <div className="sf-condition">
              <select disabled={disabled} aria-label={text.kind} value={rule.kind} onChange={event => {
                const kind = options.find(option => option === event.target.value);
                if (kind) change(index, { kind });
              }}>
                {options.map(kind => <option key={kind} value={kind}>{text[kind]}</option>)}
              </select>
              <input className="sf-value" type="text" dir="ltr" spellCheck={false} disabled={disabled}
                aria-label={text[rule.kind]} placeholder={placeholder}
                value={rule.value} onChange={event => change(index, { value: event.target.value })}
                data-setting-invalid={invalid} aria-invalid={checked && invalid}
                aria-describedby={showChannelHint || (checked && invalid) ? issueId : undefined} />
            </div>
            {showChannelHint && <small id={issueId}>{hint}</small>}
            <div className="sf-destination">
              <button type="button" className="sf-browse" disabled={disabled} onClick={event => void browse(index, event.currentTarget)}
                data-setting-invalid={!rule.dir || blocked} aria-invalid={blocked || (checked && !rule.dir)}
                aria-describedby={showIssue && !invalid && issue ? issueId : undefined}>
                <Icon name="folder" />{S.browse}
              </button>
              {rule.dir && <bdi dir="ltr">{rule.dir}</bdi>}
            </div>
            {showIssue && issue && <small className={blocked && !invalid ? 'folder-warning' : undefined} role="alert" id={issueId}>{issue}</small>}
          </div>
        );
      })}
      {failed && <small role="alert">{S.paste.folderFailed}</small>}
    </div>
  );
}
