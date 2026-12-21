import { describe, expect, it } from 'vitest';
import { channelRuleValue, channelSource } from '../src/shared/channel';
import { parseProbe } from '../src/main/ytdlp/parse';

const id = 'UC' + 'aB-_90'.repeat(3) + 'XyZ7';
const watch = 'https://www.youtube.com/watch?v=01234567890';

describe('channel folder identity', () => {
  it.each([id, 'https://www.youtube.com/channel/' + id, 'https://youtube.com/channel/' + id + '/',
    'https://m.youtube.com/channel/' + id])('normalizes the exact channel %s', raw => {
    expect(channelRuleValue(raw)).toBe(id);
  });

  it.each(['', 'UC', id.toLowerCase(), id + 'A', id + '\n', '@someone', 'https://youtu.be/channel/' + id,
    'https://youtube.com/channel/' + id + '?feature=share', 'https://youtube.com/@channel',
    'https://evil.test/channel/' + id, 'https://youtube.com/x/../channel/' + id,
    'https://youtube.com/channel/' + id + '/videos', 'https://x@youtube.com/channel/' + id])('rejects %j', raw => {
    expect(channelRuleValue(raw)).toBeNull();
  });

  it.each(['https://youtu.be/abcdefghijk', watch, 'https://m.youtube.com/playlist?list=abc'])('accepts %s', url => {
    expect(channelSource(url)).toBe(true);
  });

  it.each(['data:,', 'http://youtube.com/watch', 'https://youtube.com:8080/watch',
    'https://youtube.com.invalid/watch', 'https://foo@www.youtube.com/watch', 'https://foo.youtube.com/', ''])('ignores unrelated source %s', url => expect(channelSource(url)).toBe(false));

  it('keeps the owner ID on YouTube media and playlists only', () => {
    const fields = { channel_id: id, uploader: 'Display name' };
    expect(parseProbe(JSON.stringify(fields), watch)).toMatchObject({ kind: 'media', channelId: id });
    expect(parseProbe(JSON.stringify({ ...fields, _type: 'playlist', entries: [{ channel_id: 'UC' + 'X'.repeat(22) }] }), watch))
      .toMatchObject({ kind: 'playlist', channelId: id });
    expect(parseProbe(JSON.stringify(fields), 'https://example.org/watch')).not.toHaveProperty('channelId');
    expect(parseProbe(JSON.stringify(fields))).not.toHaveProperty('channelId');
  });

  it('never guesses from an entry, display name, handle, malformed ID or channel page', () => {
    for (const channel_id of [false, null, 3, {}, id + ' ', 'https://youtube.com/channel/' + id, undefined]) {
      expect(parseProbe(JSON.stringify({ channel_id, _type: 'playlist', channel: id, uploader_id: id,
        entries: [{ channel_id: id }] }), watch)).not.toHaveProperty('channelId');
    }
  });
});
