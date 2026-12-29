// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The shared cases of format 1.0 on what an article prints (conformance/README.md): the lines of
// the whole article, the gaps, and where a comment opens that nothing closes; for measure/, which
// measurements there are, the one in use, and their printed text.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isLumpSum, listMeasures, measureUse } from 'openspecs-core/measure';
import { isRawDiv, parseTree, type RawBlock } from 'openspecs-core/model/blocks';
import { parseDoc } from 'openspecs-core/model/doc';
import { readError } from 'openspecs-core/readable';
import { OpenMarkError, renderArticle } from '../src/render/article.ts';
import type { Block, Gap, Run } from 'openspecs-core/render/types';

const ROOT = join(import.meta.dirname, '../../../conformance');
const cases = <T>(folder: string): [string, string, T][] => readdirSync(join(ROOT, folder), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => {
  const input = readFileSync(join(ROOT, folder, d.name, 'input.md'), 'utf8');
  return [d.name, d.name.endsWith('-crlf') ? input.replaceAll('\n', '\r\n') : input, JSON.parse(readFileSync(join(ROOT, folder, d.name, 'expected.json'), 'utf8')) as T];
});
const options = { refs: new Map<string, string>(), articleId: 'a:1' };

type Runs = [string, string][];
interface Expected {
  rubrics: { level: number }[];
  blocks: { kind: string; raw: string; number?: number | null; rubric: number; quote: number[] }[];
  titles: (Runs | null)[] | null; callouts: (Runs | null)[] | null; runs: (Runs | Runs[][] | null)[] | null;
  gaps: { block: number; kind: string }[] | null;
  error: unknown; open_comment?: number;
}

/** The list the README describes. */
function wanted(x: Expected): unknown[] {
  const lines: unknown[] = [];
  const opened = new Set<number>();
  x.rubrics.forEach((r, i) => {
    const title = x.titles![i];
    if (r.level && !title) return;
    if (title) lines.push([`heading${r.level}`, null, title]);
    x.blocks.forEach((b, k) => {
      if (b.rubric !== i) return;
      for (const q of b.quote) {
        if (x.callouts![q] && !opened.has(q)) lines.push(['callout', null, x.callouts![q]]);
        opened.add(q);
      }
      if (b.kind === 'figure') lines.push(['figure', null, b.raw]);
      else if (b.kind === 'rule') lines.push(['rule', null, []]);
      else if (x.runs![k]) lines.push([b.kind, b.number ?? null, x.runs![k]]);
    });
  });
  return lines;
}

const pairs = (runs: Run[]): Runs => runs.map((r) => [
  r.text,
  [r.bold && 'bold', r.code && 'code', r.highlight && 'highlight', r.italic && 'italic', r.address && 'link', r.strike && 'strike', r.script].filter(Boolean).join(' '),
]);

/** The same list from what is printed; `figures`: the source of each figure, which the block holds in parts. */
function printed(blocks: Block[], figures: string[]): unknown[] {
  return blocks.map((b) => {
    switch (b.kind) {
      case 'heading': return [`heading${b.level}`, null, pairs(b.runs)];
      case 'title': return ['heading', null, pairs(b.runs)];
      case 'item': return ['item', b.label ? parseInt(b.label, 10) : null, pairs(b.runs)];
      case 'table': return ['table', null, [b.header, ...b.rows].map((row) => row.map(pairs))];
      case 'code': return ['code', null, [[b.text, 'code']]];
      case 'rule': return ['rule', null, []];
      case 'figure': {
        const raw = figures.shift()!;
        expect(raw).toContain(b.src);
        return ['figure', null, raw];
      }
      default: return [b.kind, null, pairs(b.runs)];
    }
  });
}

/** The gaps as [kind, text], one per kind and block; the text is checked against the block it is said to be of. */
const gapKinds = (gaps: Gap[]) => gaps.map((g) => (g.code === 'FIGURE_MISSING' ? { kind: 'image', text: g.detail.src! } : { kind: g.detail.kind!, text: g.detail.text! }));

describe('markdown/: what prints, and what cannot', () => {
  it.each(cases<Expected>('markdown'))('%s', (_name, md, want) => {
    if (want.error) {
      expect(readError(md)).not.toBeNull();
      expect(() => renderArticle(md, { ...options, lang: 'fr', mode: 'base' })).toThrow();
      return;
    }
    expect(parseTree(md).openComment).toBe(want.open_comment ?? null);
    const render = () => renderArticle(md, { ...options, lang: 'fr', mode: 'base' });
    if (!want.runs) {
      expect(render).toThrow(OpenMarkError);
      return;
    }
    const { blocks, gaps } = render();
    const all: RawBlock[] = parseTree(md).rubrics.flatMap((r) => r.items.flatMap((it) => (isRawDiv(it) ? it.blocks : [it])));
    expect(printed(blocks, all.filter((b) => b.kind === 'figure').map((b) => b.raw))).toEqual(wanted(want));
    const got = gapKinds(gaps.filter((g) => g.code === 'NOT_PRINTED' || g.code === 'FIGURE_MISSING'));
    const lines: { block: number; kind: string }[] = [];
    let at = 0;
    for (const g of got) {
      // the gaps come in the order of the blocks, and tags once in each
      if (g.kind === 'html' && lines.some((l) => l.block === at && l.kind === 'html')) at += 1;
      while (!`${all[at]!.raw} ${all[at]!.info}`.replace(/\s+/g, ' ').includes(g.text)) at += 1;
      if (!lines.some((l) => l.block === at && l.kind === g.kind)) lines.push({ block: at, kind: g.kind });
      if (['html', 'math', 'embed', 'code'].includes(all[at]!.kind)) at += 1;
    }
    expect(lines.sort((a, b) => a.block - b.block || a.kind.localeCompare(b.kind))).toEqual(want.gaps);
  });
});

interface Measured {
  measures: (Record<string, unknown> & { attrs: Record<string, string> })[]; in_use: string | null; lump_sums?: string[];
  print_base: Record<string, string[]>; print_project: Record<string, string[]>; error: { code: string; line: number } | null;
}

describe('measure/: the measurements, the one in use, what they print', () => {
  it.each(cases<Measured>('measure'))('%s', (name, md, want) => {
    const error = readError(md);
    expect(error && { code: error.code, line: error.line }).toEqual(want.error);
    if (want.error) return;
    const doc = parseDoc(md);
    expect(listMeasures(doc).map(({ isDefault, attrs, ...m }) => ({ ...m, default: isDefault, attrs: Object.fromEntries(attrs) }))).toEqual(want.measures);
    expect(measureUse(doc).used?.id ?? null).toBe(want.in_use);
    expect(listMeasures(doc).filter((m) => isLumpSum(m)).map((m) => m.id)).toEqual(want.lump_sums ?? []);
    for (const [mode, texts] of [['base', want.print_base], ['project', want.print_project]] as const) {
      for (const [lang, lines] of Object.entries(texts)) {
        const { blocks } = renderArticle(md, { ...options, lang, mode });
        const from = blocks.findIndex((b) => b.kind === 'heading' && b.rubric === 'measure');
        const under = from < 0 ? [] : blocks.slice(from + 1);
        expect(under.map((b) => ('runs' in b ? b.runs.map((r) => r.text).join('') : b.kind)), `${name} ${mode} ${lang}`).toEqual(lines);
      }
    }
  });
});
