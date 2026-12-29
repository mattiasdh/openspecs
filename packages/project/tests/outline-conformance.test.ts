// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The shared cases of an outline (conformance/project): issues, numbers, nodes, and the same bytes
// after reading and writing.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { flatNodes, level1Refusal } from '../src/nodes.ts';
import { indexArticles } from '../src/index-articles.ts';
import { computeNumbers, manualNumbers } from '../src/numbers.ts';
import { OutlineError, parseOutline, writeOutline, type Outline } from '../src/outline.ts';

const DIR = join(import.meta.dirname, '../../../conformance/project');
const CASES = readdirSync(DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

interface Expected {
  issues: string[];
  numbers?: Record<string, string>;
  outline?: [string, number, string, string][];
  written?: string;
}

/** `E-PROJECT-LEVEL1` when a text of a node of level 1, in any language, holds a measurement. */
function level1Issues(dir: string, o: Outline): string[] {
  const refused = o.lots.some((lot) => {
    const folder = join(dir, lot.key);
    return lot.article && existsSync(folder) && readdirSync(folder).some((f) => level1Refusal(readFileSync(join(folder, f), 'utf8')) !== null);
  });
  return refused ? ['E-PROJECT-LEVEL1'] : [];
}

/** The article files beside the outline. */
const filesOf = (dir: string, o: Outline): { rel: string; text: string }[] =>
  o.lots.filter((l) => existsSync(join(dir, l.key))).flatMap((l) => readdirSync(join(dir, l.key)).map((f) => ({ rel: `${l.key}/${f}`, text: readFileSync(join(dir, l.key, f), 'utf8') })));

describe('project/', () => {
  it('holds the cases', () => expect(CASES.length).toBeGreaterThanOrEqual(23));
  it.each(CASES)('%s', (name) => {
    const text = readFileSync(join(DIR, name, '_project.yaml'), 'utf8');
    const want = JSON.parse(readFileSync(join(DIR, name, 'expected.json'), 'utf8')) as Expected;
    let o: Outline;
    try {
      o = parseOutline(text);
    } catch (e) {
      if (!(e instanceof OutlineError)) throw e;
      expect([e.code]).toEqual(want.issues);
      return;
    }
    expect(level1Issues(join(DIR, name), o)).toEqual(want.issues);
    expect(writeOutline(o)).toBe(want.written ?? text);
    if (want.issues.length) return;
    expect(Object.fromEntries(computeNumbers(o, manualNumbers(indexArticles(filesOf(join(DIR, name), o)))))).toEqual(want.numbers);
    expect(flatNodes(o).map((f) => [f.number, f.level, f.node.code ?? '', f.node.article ?? ''])).toEqual(want.outline);
  });
});
