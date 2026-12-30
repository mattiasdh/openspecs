// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, utimesSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Refused, withFolders, writeAll, writeWhole } from '../src/files.ts';
import { all, ARTICLE, at, file, OUTLINE, program, project, read } from './program.ts';

it('writeAll writes every file or none, and leaves nothing behind', () => {
  file('a', 'old');
  file('b', 'theirs');
  const before = all();
  const a = { path: at('a'), was: 'old', now: 'new' };
  expect(() => writeAll([a, { path: at('none/c'), was: null, now: 'x' }])).toThrow('ENOENT');
  expect(() => writeAll([a, { path: at('b'), was: 'what we read', now: 'x' }])).toThrow(Refused);
  expect(() => writeAll([a, { path: at('b'), was: null, now: 'x' }])).toThrow(Refused);
  expect(all()).toEqual(before);
  if (process.platform !== 'win32') chmodSync(at('a'), 0o640);
  writeAll([a, { path: at('c'), was: null, now: 'x' }]);
  expect(all()).toEqual({ a: 'new', b: 'theirs', c: 'x' });
  if (process.platform !== 'win32') expect(statSync(at('a')).mode & 0o777).toBe(0o640);
});

it('writeAll does not touch a file that stays the same', () => {
  file('a', 'old');
  const { ino, mtimeMs } = statSync(at('a'));
  writeAll([{ path: at('a'), was: 'old', now: 'old' }]);
  expect(statSync(at('a'))).toMatchObject({ ino, mtimeMs });
});

it('withFolders takes away what it made when the work fails', () => {
  file('p/x', '');
  expect(() => withFolders([at('p/a/b'), at('q')], () => { throw new Error('no'); })).toThrow('no');
  expect([existsSync(at('p/a')), existsSync(at('q')), read('p/x')]).toEqual([false, false, '']);
});

it.skipIf(process.platform === 'win32')('a file keeps its mode when it is put back, and one that is read-only is not overwritten', () => {
  file('a', 'old');
  chmodSync(at('a'), 0o640);
  let asked = 0;
  // the second cannot be put in its place: when it is written, a folder stands there
  const second = { path: at('d'), was: null, get now() { if ((asked += 1) > 1) mkdirSync(at('d/x'), { recursive: true }); return 'x'; } };
  expect(() => writeAll([{ path: at('a'), was: 'old', now: 'new' }, second])).toThrow(/EISDIR|ENOTEMPTY|EEXIST/);
  expect([read('a'), statSync(at('a')).mode & 0o777]).toEqual(['old', 0o640]);
  chmodSync(at('a'), 0o440);
  expect(() => writeAll([{ path: at('a'), was: 'old', now: 'new' }])).toThrow('read-only; nothing written');
  expect(() => writeWhole(at('a'), 'new')).toThrow(Refused);
  expect([read('a'), readdirSync(at('.')).sort()]).toEqual(['old', ['a', 'd']]);
});

it('a run clears what one that was killed left behind an hour ago, and nothing else', () => {
  const uuid = '01234567-89ab-cdef-0123-456789abcdef';
  const [dead, recent, other] = [`.a.${uuid}.openspecs.tmp`, `.b.${uuid}.openspecs.tmp`, '.c.tmp'];
  for (const name of [dead, recent, other]) file(name, 'x');
  for (const name of [dead, other]) utimesSync(at(name), new Date(0), new Date(0));
  writeAll([{ path: at('a'), was: null, now: 'x' }]);
  expect(readdirSync(at('.')).sort()).toEqual([recent, other, 'a'].sort());
});

describe('a signal to stop while many files are written', () => {
  const N = 300;
  it.skipIf(process.platform === 'win32').each(['SIGINT', 'SIGTERM'] as const)('%s: all of them or none, no lock and no temporary file', async (signal) => {
    const ids = Array.from({ length: N }, (_x, i) => `z:${i}`);
    project(OUTLINE.replace('    - article: demo:26-41\n', ids.map((id) => `    - article: ${id}\n`).join('')));
    const text = read(ARTICLE);
    ids.forEach((id, i) => file(`p/lot-01/${i}.fr.md`, text.replace('demo:26-41', id)));
    const run = spawn(process.execPath, [program, 'renumber', 'p'], { cwd: at('.'), stdio: 'ignore' });
    const ended = new Promise((done) => run.on('exit', (code, by) => done(code ?? by)));
    while (!readdirSync(at('p/lot-01')).some((f) => f.endsWith('.lock'))) await new Promise((go) => setTimeout(go, 1));
    run.kill(signal);
    expect(await ended).toBe(0);
    expect(readdirSync(at('p/lot-01')).filter((f) => !/^[\w-]+\.fr\.md$/.test(f))).toEqual([]);
    expect(ids.filter((_id, i) => /^project_number: /m.test(read(`p/lot-01/${i}.fr.md`)))).toHaveLength(N);
  }, 30_000);
});
