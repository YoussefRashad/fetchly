import { randomBytes } from 'node:crypto';
import { closeSync, lstatSync, openSync, readdirSync, rmSync, writeSync } from 'node:fs';
import { createCookieFiles } from '../../src/main/logins/cookieFile';

export const testCookieFiles = (dir: string) =>
  createCookieFiles(dir, { randomBytes, closeSync, lstatSync, openSync, readdirSync, rmSync, writeSync });
