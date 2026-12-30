// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every issue code is described in one place: the codes about files of the format in section 9 of the format, the
// others in the table of the README, with their level.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { LEVELS } from '../src/issues.ts';

const text = (path: string): string => readFileSync(join(import.meta.dirname, '..', path), 'utf8');
const section9 = /^## 9\..*?(?=^## )/ms.exec(text('../../format/openspecs-1.0.md'))![0];
const inFormat = new Set(section9.match(/\b[EWI]-[A-Z0-9]+(?:-[A-Z0-9]+)*/g));
const table = [...text('README.md').matchAll(/^\| `([EWI]-[A-Z0-9-]+)` \| (\w+) \| (.+) \|$/gm)].map((m) => ({ code: m[1]!, level: m[2]! }));

it('the table of the README holds, once and with its level, each code that section 9 of the format does not list', () => {
  const others = Object.entries(LEVELS).filter(([code]) => !inFormat.has(code));
  expect(table.map((r) => `${r.code} ${r.level}`).sort()).toEqual(others.map(([code, level]) => `${code} ${level}`).sort());
});
