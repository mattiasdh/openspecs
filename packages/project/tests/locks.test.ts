// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The lock of an article: its file, who holds it, and processes that ask at once.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acquire, LockHeld, lockPath, lockPaths, readLock, release } from '../src/locks.ts';

const T0 = Date.parse('2026-12-14T12:00:00Z');
const at = (seconds: number): Date => new Date(T0 + seconds * 1000);
const SESSION = '0123456789abcdef0123456789abcdef';
/** The bytes of a lock as the app and the first implementation write it. */
const WRITTEN = `{"user": "H\\u00e9l\\u00e8ne \\u00ab\\u00e7\\u00bb \\u2019\\"\\\\\\n\\t\\u007f\\ud83d\\ude00", "since": "2026-12-14T12:00:00+00:00", "expires": "2026-12-14T12:30:00+00:00", "session": "${SESSION}"}`;
const USER = 'Hélène «ç» ’"\\\n\t\u007f😀';

let dir: string;
let file: string;
let lock: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'openspecs-locks-'));
  file = join(dir, '31.fr.md');
  lock = `${file}.lock`;
  writeFileSync(file, '---\nmain_lang: fr\n---\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Puts a lock file that nobody is writing any more. */
function put(content: string): void {
  writeFileSync(lock, content);
  utimesSync(lock, new Date(0), new Date(0));
}
const held = (f: () => unknown): LockHeld => {
  try {
    f();
  } catch (e) {
    if (e instanceof LockHeld) return e;
    throw e;
  }
  throw new Error('not held');
};

describe('the file', () => {
  it('is the one that the app writes, byte for byte', () => {
    acquire(file, USER, { now: at(0), session: SESSION });
    expect(readFileSync(lock, 'utf8')).toBe(WRITTEN);
    expect(readdirSync(dir).sort()).toEqual(['31.fr.md', '31.fr.md.lock']);
  });
  it('is read as the app writes it', () => {
    put(WRITTEN);
    expect(readLock(file, at(60))).toEqual({ user: USER, since: '2026-12-14T12:00:00+00:00', expires: '2026-12-14T12:30:00+00:00', session: SESSION });
  });
  it('stands beside the file in the main language, whatever language is asked for', () => {
    const nl = join(dir, '31.nl.md');
    expect(lockPath(nl)).toBe(lock); // the French file says so, there is no Dutch one
    writeFileSync(nl, '---\nmain_lang: nl\n---\n');
    expect(lockPath(nl)).toBe(`${nl}.lock`);
    writeFileSync(nl, '---\nmain_lang: fr\n---\n');
    expect(lockPath(nl)).toBe(lock);
    expect(lockPath(join(dir, '_project.yaml'))).toBe(join(dir, '_project.yaml.lock'));
    expect(lockPath(join(dir, '99.nl.md'))).toBe(join(dir, '99.nl.md.lock'));
  });
  it('is found for many articles at once, and given to the others', () => {
    const [nl, other] = [join(dir, '31.nl.md'), join(dir, '32.fr.md')];
    writeFileSync(nl, 'x');
    expect(lockPaths([file, nl, other])).toEqual(new Map([[file, lock], [nl, lock], [other, `${other}.lock`]]));
    const given = join(dir, 'given.lock');
    acquire(file, 'Ann', { file: given });
    expect([existsSync(lock), readLock(file), readLock(file, undefined, given)!.user]).toEqual([false, null, 'Ann']);
    release(file, 'Ann', { file: given });
    expect(existsSync(given)).toBe(false);
  });
});

describe('a free article', () => {
  it.each([
    ['empty', ''], ['no JSON', '{not json'], ['no object', '[1]'], ['a field missing', '{"user": "x"}'],
    ['no time', JSON.stringify({ user: 'a', since: 'x', expires: 'soon', session: 's' })],
    ['no such day', JSON.stringify({ user: 'a', since: 'x', expires: '2099-02-30T00:00:00+00:00', session: 's' })],
    ['expired', WRITTEN.replace('T12:30', 'T11:30')],
  ])('%s', (_what, content) => {
    put(content);
    expect(readLock(file, at(0))).toBeNull();
    expect(acquire(file, 'bob', { now: at(0) }).user).toBe('bob');
    expect(readLock(file, at(0))!.user).toBe('bob');
    expect(readdirSync(dir)).toHaveLength(2);
  });
  it('has no lock file', () => expect(readLock(file)).toBeNull());
  it('is not one whose lock cannot be read', () => {
    mkdirSync(lock);
    expect(() => readLock(file)).toThrow(/EISDIR|EPERM/);
    expect(() => acquire(file, 'bob')).toThrow(/EISDIR|EPERM/);
  });
  it.each(['2026-12-14T12:00:01Z', '2026-12-14 12:00:01', '2026-12-14T13:00:01.5+01:00', '2026-12-14T10:30:01-0130', '2026-12-15'])('reads the time %s', (expires) => {
    put(JSON.stringify({ user: 'a', since: 'x', expires, session: 's' }));
    expect(readLock(file, at(0))?.user).toBe('a');
    expect(readLock(file, at(24 * 3600))).toBeNull();
  });
});

describe('an article that somebody holds', () => {
  it('is refused with the holder and the end, and nothing is written', () => {
    const own = acquire(file, 'alice', { now: at(0) });
    const before = readFileSync(lock, 'utf8');
    const e = held(() => acquire(file, 'bob', { now: at(10) }));
    expect(e.holder).toEqual(own);
    expect(e.message).toBe('locked by alice until 2026-12-14T12:30:00+00:00');
    expect(readFileSync(lock, 'utf8')).toBe(before);
    expect(held(() => release(file, 'bob', { now: at(10) })).holder.user).toBe('alice');
    expect(existsSync(lock)).toBe(true);
  });
  it('is renewed by its holder, in the same session', () => {
    const own = acquire(file, 'alice', { now: at(0) });
    const next = acquire(file, 'alice', { now: at(100), ttl: 1800 });
    expect(next).toEqual({ ...own, expires: '2026-12-14T12:31:40+00:00' });
    expect(readLock(file, at(100))).toEqual(next);
  });
  it('is refused to another session of the same user, when the session is given', () => {
    acquire(file, 'alice', { now: at(0) });
    expect(held(() => acquire(file, 'alice', { now: at(1), session: SESSION })).holder.user).toBe('alice');
    expect(held(() => release(file, 'alice', { now: at(1), session: SESSION })).holder.user).toBe('alice');
    release(file, 'alice', { now: at(1) });
    acquire(file, 'alice', { now: at(2), session: SESSION });
    expect(acquire(file, 'alice', { now: at(3), session: SESSION }).session).toBe(SESSION);
  });
  it('is free once it is released or has expired', () => {
    acquire(file, 'alice', { now: at(0), ttl: 60 });
    expect(acquire(file, 'bob', { now: at(120) }).user).toBe('bob');
    release(file, 'bob', { now: at(121) });
    expect(existsSync(lock)).toBe(false);
    release(file, 'bob');
  });
  it('keeps what is not ours to remove: the expired lock of another, a damaged file', () => {
    for (const content of [WRITTEN, '']) {
      put(content);
      release(file, 'bob', { now: at(7200) });
      expect(readFileSync(lock, 'utf8')).toBe(content);
    }
  });
});

it('is the only module that needs Node: the others also run in a browser', () => {
  const src = join(import.meta.dirname, '../src');
  expect(readdirSync(src).filter((f) => /from 'node:|\b(?:process|Buffer|require)\b\./.test(readFileSync(join(src, f), 'utf8')))).toEqual(['locks.ts']);
  expect(readFileSync(join(src, 'index.ts'), 'utf8')).not.toContain('./locks.ts');
});

describe('several processes that ask at once', () => {
  const URL_ = new URL('../src/locks.ts', import.meta.url).href;
  /** What each of `n` processes got: `took <user>` or `held by <user>`. */
  async function race(n: number): Promise<string[]> {
    const start = Date.now() + 1000;
    const code = (user: string): string => `
      import { acquire, LockHeld } from ${JSON.stringify(URL_)};
      while (Date.now() < ${start});
      try { console.log('took ' + acquire(${JSON.stringify(file)}, '${user}').user); }
      catch (e) { if (!(e instanceof LockHeld)) throw e; console.log('held by ' + e.holder.user); }`;
    const all = Array.from({ length: n }, (_x, i) => promisify(execFile)(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', code(`u${i}`)]));
    return (await Promise.all(all)).map((x) => x.stdout.trim());
  }
  it.each([['no lock', null], ['an expired one', WRITTEN.replaceAll('2026', '2020')], ['an empty file', '']])('one gets it, the others hear who: %s', async (_what, content) => {
    if (content !== null) put(content);
    const said = await race(4);
    const holder = readLock(file)!.user;
    expect(said.filter((x) => x === `took ${holder}`)).toHaveLength(1);
    expect(said.filter((x) => x === `held by ${holder}`)).toHaveLength(3);
    expect(readdirSync(dir)).toHaveLength(2);
  }, 20_000);
  it('a file that is still being written is waited for', async () => {
    writeFileSync(lock, '');
    const code = `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(lock)}, ${JSON.stringify(WRITTEN.replaceAll('2026', '2099'))}), 100)`;
    const writer = promisify(execFile)(process.execPath, ['-e', code]);
    expect(held(() => acquire(file, 'bob')).holder.user).toBe(USER);
    await writer;
  });
});
