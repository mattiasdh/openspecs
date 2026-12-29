// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { chmodSync, existsSync, statSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Refused, withFolders, writeAll } from '../src/files.ts';
import { all, at, file, read } from './program.ts';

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
