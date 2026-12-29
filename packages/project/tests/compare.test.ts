// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The three-way comparison. `fixtures/compare.json` holds what the first implementation, in Python, gave
// for its own test cases and for variations of the articles in `examples/`. A change is
// `[path, status, value]` where the three have the same value, else `[path, status, old, new, project]`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDoc } from 'openspecs-core/model/doc';
import { ArticleFormatError } from '../src/meta.ts';
import { readRejected, reportMarkdown, threeWay, type Change } from '../src/compare.ts';

interface Case { name: string; old: string; new: string; project: string; changes: (string | null)[][]; title?: string; report?: string }
const CASES = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/compare.json'), 'utf8')) as Case[];

describe('the results of the first implementation', () => {
  it.each(CASES)('$name', (c) => {
    const changes = threeWay(readRejected(c.old), readRejected(c.new), readRejected(c.project));
    expect(changes.map((x) => (x.old === x.new && x.new === x.project ? [x.path, x.status, x.old] : [x.path, x.status, x.old, x.new, x.project]))).toEqual(c.changes);
    if (c.report) expect(reportMarkdown(changes, c.title!)).toBe(c.report);
  });
});

describe('threeWay', () => {
  it('leaves its articles as they are', () => {
    const docs = [CASES[0]!.old, CASES[0]!.new, CASES[0]!.project].map(parseDoc);
    const before = JSON.stringify(docs);
    threeWay(docs[0]!, docs[1]!, docs[2]!);
    expect(JSON.stringify(docs)).toBe(before);
  });

  it('reads line ends of Windows as any other', () => {
    const { old } = CASES[0]!;
    expect(threeWay(readRejected(old), readRejected(old), readRejected(old.replaceAll('\n', '\r\n'))).every((x) => x.status === 'same')).toBe(true);
  });

  it('refuses an article of another version of the format', () => {
    expect(() => readRejected("---\nspec_format: '2.0'\n---\n\nTexte.\n")).toThrow(ArticleFormatError);
  });
});

describe('reportMarkdown', () => {
  it('counts every status and lists what is not the same, shortened and with its pipes escaped', () => {
    const changes: Change[] = [
      { path: 'block:b1', status: 'same', old: 'a', new: 'a', project: 'a' },
      { path: 'block:b2', status: 'both', old: 'x|y', new: 'n'.repeat(300), project: null },
      { path: 'block:b3', status: 'new_in_base', old: null, new: 'z', project: null },
    ];
    const md = reportMarkdown(changes, 'Slope');
    expect(md.startsWith('# Slope\n')).toBe(true);
    expect(md).toContain('| same | 1 |\n| base_only | 0 |');
    expect(md).toContain(`| block:b2 | both | x\\|y | ${'n'.repeat(199)}… | — |\n| block:b3 | new_in_base | — | z | — |\n`);
    expect(md).not.toContain('block:b1');
  });
  it('says so when nothing differs', () => expect(reportMarkdown([], 'Slope')).toMatch(/No differences\.\n$/));
});

it('a nested title is no title', () => {
  const article = "---\nspec_format: '1.0'\ntitle: {fr: Porte}\n---\n\nTexte. ^b1\n";
  const doc = readRejected(article);
  expect(threeWay(doc, doc, doc).map((c) => c.path)).toEqual(['rubric:?1.title', 'block:b1']);
});
