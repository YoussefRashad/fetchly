import { describe, expect, it } from 'vitest';
import { cookieHeader, cookiesFor } from '../../src/main/logins/cookiesFor';
import { cookie } from './fixtures';

describe('C15 cookie scope', () => {
  it.each([
    ['https://a.example', true, 'a.example', true],
    ['https://sub.a.example', true, 'a.example', false],
    ['https://sub.a.example', false, 'a.example', true],
    ['https://sub.a.example', false, '.a.example', true],
    ['https://a.example', false, '.a.example', true],
    ['https://bada.example', false, 'a.example', false],
    ['https://192.0.2.1', false, '.192.0.2.1', true],
    ['https://192.0.2.1', false, '2.1', false],
    ['https://a.example.', true, 'a.example.', false],
    ['https://[::1]', true, '[::1]', false],
    ['bad url', true, 'a.example', false],
    ['ftp://a.example', true, 'a.example', false],
  ] as const)('%s hostOnly=%s domain=%s', (url, hostOnly, domain, match) => {
    const c = { ...cookie, hostOnly, domain, secure: false };
    expect(cookiesFor(url, [c])).toEqual(match ? [c] : []);
  });
  it.each([
    ['/a', '/a', true], ['/ab', '/a', false], ['/a/', '/a', true],
    ['/a/b', '/a', true], ['/a/b', '/a/', true], ['/a', '/a/', false], ['', '/', true],
  ] as const)('request %j and cookie path %j', (request, path, match) => {
    const c = { ...cookie, path };
    expect(cookiesFor('https://a.example' + request, [c])).toEqual(match ? [c] : []);
  });
  it('filters secure cookies at each scheme, ignoring expiry and keeping order', () => {
    const list = [cookie, { ...cookie, value: 'two', expires: 0, secure: false }, { ...cookie, value: 'three' }];
    expect(cookiesFor('https://a.example', list)).toEqual(list);
    expect(cookiesFor('http://a.example', list)).toEqual([list[1]]);
  });
  it('renders the header in order including nameless and empty values', () => {
    expect(cookieHeader([])).toBeNull();
    expect(cookieHeader([cookie, { ...cookie, name: '', value: 'two' }, { ...cookie, value: '' }]))
      .toBe('a5-fixture-name=fixture-marker; two; a5-fixture-name=');
  });
});
