// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What `renderArticle` prints, run by run, equals what the cases in render-cases/ say: blocks, gaps
// and unselected variants. `UNDECIDED` gaps are not in them: see render.test.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OpenMarkError, renderArticle } from '../src/render/article.ts';
import type { Block, Gap, Run } from 'openspecs-core/render/types';

const DIR = join(import.meta.dirname, 'render-cases');
const CASES = readdirSync(DIR).sort();

interface Expected {
  lang: string;
  refs: Record<string, string>;
  article: string | null;
  blocks: unknown[];
  gaps: [kind: string, text: string][];
  unselected: string[];
  error?: string;
}

const pyRuns = (runs: Run[]) => runs.map((r) => [
  r.text,
  [r.bold && 'bold', r.code && 'code', r.highlight && 'highlight', r.italic && 'italic', r.script, r.strike && 'strike'].filter(Boolean).join(' '),
  ...(r.address ? [r.address] : []),
]);

function content(b: Block): [style: string, content: unknown] {
  switch (b.kind) {
    case 'heading': return [`heading${b.level}`, pyRuns(b.runs)];
    case 'title': return ['heading', pyRuns(b.runs)];
    case 'table': return ['table', [b.header, ...b.rows].map((row) => row.map(pyRuns))];
    case 'figure': return ['figure', { src: b.src, alt: b.alt, ...(b.width && { width: b.width }) }];
    case 'code': return ['code', [[b.text, 'code']]];
    case 'rule': return ['rule', []];
    default: return [b.kind, pyRuns(b.runs)];
  }
}

/** The blocks as the cases write them. */
const toPairs = (blocks: Block[]) => blocks.map((b) => {
  const place = {
    ...(b.kind === 'title' && { level: b.level }), ...(b.kind === 'item' && b.label && { label: b.label }),
    ...(b.kind === 'item' && b.task !== null && { task: b.task }), ...(b.depth && { depth: b.depth }),
    ...(b.frames?.length && { quote: b.frames.map((f) => f.callout) }),
  };
  return [...content(b), ...(Object.keys(place).length ? [place] : [])];
});

/** What is not printed. A gap names an image within text by its source and a diagram by its language, where the cases have them as typed. */
const toGaps = (gaps: Gap[]) => gaps.flatMap((g) => (g.code === 'NOT_PRINTED' ? [[g.detail.kind, g.detail.text]] : g.code === 'FIGURE_MISSING' ? [['image', g.detail.src]] : []));
const named = ([kind, text]: [string, string]) => [kind, (kind === 'image' ? /\]\((.*)\)$/s : kind === 'code' ? /^[`~]+(\S+)/ : /^(.*)$/s).exec(text)?.[1] ?? text];

const toLines = (gaps: Gap[]) => gaps.filter((g) => g.code === 'VARIANT_UNSELECTED').map((g) =>
  `W-VARIANT-UNSELECTED article ${g.article} rubric ${g.detail.rubric}: no variant selected and no default among ${g.detail.variants}`);

describe('render conformance cases', () => {
  it('holds the cases', () => expect(CASES.length).toBeGreaterThanOrEqual(70));
  it.each(CASES)('%s', (name) => {
    const input = readFileSync(join(DIR, name, 'input.md'), 'utf8');
    const exp = JSON.parse(readFileSync(join(DIR, name, 'expected.json'), 'utf8')) as Expected;
    const render = () => renderArticle(input, { lang: exp.lang, refs: new Map(Object.entries(exp.refs)), articleId: exp.article ?? 'None' });
    if (exp.error) {
      expect(render).toThrow(OpenMarkError);
      return;
    }
    const got = render();
    expect(toPairs(got.blocks)).toEqual(exp.blocks);
    expect(toGaps(got.gaps)).toEqual(exp.gaps.map(named));
    expect(toLines(got.gaps)).toEqual(exp.unselected);
  });
});
