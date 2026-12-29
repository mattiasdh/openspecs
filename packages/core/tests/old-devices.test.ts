// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { methodLines } from '../src/measure';

const src = join(import.meta.dirname, '..', 'src');

// Safari before 16.4 cannot read a file that holds one.
test('no regular expression looks behind', () => {
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  expect(files.filter((f) => /\(\?<[!=]/.test(readFileSync(join(src, f), 'utf8')))).toEqual([]);
});
test('a <br> parts the method, an escaped one does not', () => expect(methodLines('a<br>b <BR /> c\\<br>d')).toEqual(['a', 'b', 'c\\<br>d']));
