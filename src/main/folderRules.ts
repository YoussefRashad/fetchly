import { isIP } from 'node:net';
import { win32 } from 'node:path';
import { domainToASCII } from 'node:url';
import { channelRuleValue, channelSource } from '../shared/channel';
import type { FolderPreview, FolderRule, ProbeResult } from '../shared/types';
import { hostAllowed } from './fallback';
import { folderName } from './naming';
import { isFixedDir } from './reservedDir';

/** Syntax only. Reject URL delimiters before IDNA conversion, which can silently strip them. */
function publicName(raw: string): string | null {
  if (!/^[\p{L}\p{M}\p{N}.\u3002\uff0e\uff61-]+$/u.test(raw)) return null;
  const name = domainToASCII(raw).replace(/\.$/u, '');
  if (!name || name.length > 253 || isIP(name) || name.split('.').some(label =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))) return null;
  return hostAllowed('https://' + name) === null ? null : name;
}

const normalizers = {
  host: publicName,
  channel: channelRuleValue,
  extension: (raw: string) => /^\.?[A-Za-z0-9]{1,16}$/u.test(raw) ? raw.replace(/^\./u, '').toLowerCase() : null,
} satisfies Record<FolderRule['kind'], (raw: string) => string | null>;

function isRuleKind(value: unknown): value is FolderRule['kind'] {
  return typeof value === 'string' && Object.hasOwn(normalizers, value);
}

/** Both startup and IPC rebuild every rule. A missing drive does not invalidate saved settings. */
export function parseFolderRules(value: unknown): FolderRule[] | null {
  if (!Array.isArray(value) || value.length > 32) return null;
  const rules: FolderRule[] = [];
  for (let i = 0; i < value.length; i++) {
    const item: unknown = value[i];
    if (!Object.hasOwn(value, i) || !item || typeof item !== 'object' || Array.isArray(item)) return null;
    const { enabled, kind, value: raw, dir } = item as Record<string, unknown>;
    if (typeof enabled !== 'boolean' || typeof raw !== 'string' || typeof dir !== 'string' || !isFixedDir(dir)) return null;
    if (!isRuleKind(kind)) return null;
    const normalized = normalizers[kind](raw);
    if (normalized === null) return null;
    rules.push({ enabled, kind, value: normalized, dir });
  }
  return rules;
}

/** Inputs have already passed source checks and settings validation in main. No disk or network access. */
export function resolveFolder(url: string, probe: ProbeResult, rules: readonly FolderRule[], fallback: string): FolderPreview {
  const href = hostAllowed(url);
  const host = href && new URL(href).hostname.replace(/\.$/u, '');
  const extension = probe.kind === 'file' ? win32.extname(probe.fileName).slice(1).toLowerCase() : null;
  // Only the playlist owner's channel is relevant. Entries can span unrelated channels.
  const channel = probe.kind !== 'file' && probe.channelId && channelSource(url) ? probe.channelId : null;
  const candidates = { host, extension, channel } satisfies Record<FolderRule['kind'], string | null>;
  const child = probe.kind === 'playlist' ? folderName(probe.title) : null;
  for (const [ruleIndex, { enabled, kind, value, dir }] of rules.entries()) {
    if (enabled && value === candidates[kind]) return { dir, ruleIndex, matched: { kind, value }, child };
  }
  return { dir: fallback, ruleIndex: null, matched: null, child };
}
