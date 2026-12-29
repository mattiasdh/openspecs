// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
// @vitest-environment node
// The shared notation cases (conformance/notation): sub- and
// superscripts, tags without a partner, quotes and callouts. `issues` is Python only.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Quote } from '../src/model/blocks.ts';
import { parseConstruct } from '../src/notation/constructs.ts';
import { cellText, constructSpans, tableCells } from '../src/notation/scan.ts';
import { findScripts, findValueScripts, plainValue } from '../src/notation/script.ts';
import { parseBlocks } from '../src/model/blocks.ts';

const DIR = join(import.meta.dirname, '..', '..', '..', 'conformance', 'notation');
const CASES = readdirSync(DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

/** The visible values of a text's constructs, in order. */
function values(text: string) {
  const seen = constructSpans(text).map(({ start, end }) => parseConstruct(text.slice(start, end))).flatMap((s): (string | null | undefined)[] => {
    const labels = 'model' in s && 'options' in s.model ? (s.model.options as { label: string }[]).map((o) => o.label) : [];
    if (s.type === 'choice') return labels;
    if (s.type === 'fill') return [s.model.value, s.model.hint];
    if (s.type === 'prop') return [s.model.value, s.model.name, s.model.attrs.find(([k]) => k === 'value')?.[1], ...labels];
    return [];
  });
  return seen.filter((v): v is string => !!v).map((v) => {
    const { spans, open } = findValueScripts(v);
    return { plain: plainValue(v), spans: spans.map((s) => [s.kind, v.slice(s.textStart, s.textEnd)]), open: open.length };
  });
}

function view(md: string) {
  const quotes: Quote[] = [];
  const blocks = parseBlocks(md).blocks.map((b) => {
    for (const q of b.quote) if (!quotes.includes(q)) quotes.push(q);
    const table = b.kind === 'table';
    const vals = table ? b.raw.split('\n').flatMap((row) => tableCells(row).flatMap((c) => values(cellText(c.text)))) : values(b.raw);
    const { spans, open } = findScripts(b.raw, table);
    return {
      ...(vals.length ? { values: vals } : {}),
      id: b.id, kind: b.kind, raw: b.raw, quote: b.quote.map((q) => quotes.indexOf(q)),
      spans: spans.map((s) => [s.kind, b.raw.slice(s.start, s.end)]), open: open.length,
    };
  });
  return { quotes: quotes.map((q) => ({ callout: q.kind, fold: q.fold, title: q.title, ...(q.id ? { id: q.id } : {}) })), blocks };
}

describe('shared notation conformance cases', () => {
  it('holds the cases', () => expect(CASES.length).toBeGreaterThanOrEqual(20));
  it.each(CASES)('%s', (name) => {
    const { issues: _issues, ...exp } = JSON.parse(readFileSync(join(DIR, name, 'expected.json'), 'utf8')) as Record<string, unknown>;
    expect(view(readFileSync(join(DIR, name, 'input.md'), 'utf8'))).toEqual(exp);
  });
});
