// No playlists, credentials, tracking parameters, shortened redirects with queries or browser hand-offs.
export function videoId(url: string): string | null {
  return /^https:\/\/(?:(?:(?:www|m)\.)?youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([\w-]{11})$/u.exec(url)?.[1] ?? null;
}
