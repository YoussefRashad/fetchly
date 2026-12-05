import { randomBytes } from 'node:crypto';
import { closeSync, lstatSync, openSync, readdirSync, readSync, rmSync, statSync, writeSync } from 'node:fs';
import { createCookieFiles } from '../../src/main/logins/cookieFile';

export const cookieFileDeps = { randomBytes, closeSync, lstatSync, openSync, readdirSync, readSync, rmSync, statSync, writeSync };

export const testCookieFiles = (dir: string) => createCookieFiles(dir, cookieFileDeps);
