import { expect, it } from 'vitest';
import { browserSource } from '../../src/renderer/src/model/smartPaste';

it.each([
  ['https://www.youtube.com/watch?v=A1234567890&other=private', 'www.youtube.com/watch?v=A1234567890'],
  ['https://www.youtube.com/watch?v=bad', 'www.youtube.com'],
  ['https://cdn.example.org/private?key=private#private', 'cdn.example.org'],
  ['https://youtube.com.example.org/watch?v=A1234567890', 'youtube.com.example.org'],
  ['https://user@example.org/private', null],
  ['data:text/plain,x', null],
  ['https://[invalid', null],
])('limits the hand-off display for %s', (url, expected) => {
  expect(browserSource(url)).toBe(expected);
});
