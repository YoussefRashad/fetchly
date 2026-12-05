import type { WireCookie } from '../../src/shared/protocol';

export const cookie: WireCookie = {
  name: 'a5-fixture-name', value: 'fixture-marker', domain: 'a.example', hostOnly: true,
  path: '/', secure: true, httpOnly: false, expires: null,
};
