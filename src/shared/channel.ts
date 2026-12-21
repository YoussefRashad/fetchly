/** Keep case. YouTube channel IDs are stable across changes to display names and handles. */
export function isChannelId(value: unknown): value is string {
  return typeof value === 'string' && /^UC[A-Za-z0-9_-]{22}$/u.test(value);
}

/** Settings accept a bare ID or a canonical channel page. Never store the URL. */
export function channelRuleValue(raw: string): string | null {
  if (isChannelId(raw)) return raw;
  const id = /^https:\/\/(?:(?:www|m)\.)?youtube\.com\/channel\/([^/]+)\/?$/u.exec(raw)?.[1];
  return isChannelId(id) ? id : null;
}

export function channelSource(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(url.hostname);
  } catch {
    return false;
  }
}
