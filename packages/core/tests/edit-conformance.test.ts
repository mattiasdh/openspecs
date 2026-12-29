// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
// The shared cases of edits (conformance/edit): what the writer makes of an article whose
// blocks were inserted, changed, moved or removed, and that reading it gives those blocks back.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newBlock, type RawBlock } from '../src/model/blocks.ts';
import { allBlocks, parseDoc, writeDoc, type Doc } from '../src/model/doc.ts';
import { applyEdit, type Edit } from './edits.ts';

const ROOT = join(import.meta.dirname, '../../../conformance/edit');
const read = (name: string, file: string): string => readFileSync(join(ROOT, name, file), 'utf8');

describe('edit/', () => {
  it.each(readdirSync(ROOT))('%s', (name) => {
    const doc = parseDoc(read(name, 'input.md'));
    for (const e of JSON.parse(read(name, 'edits.json')) as Edit[]) applyEdit(doc, e);
    const out = writeDoc(doc);
    expect(out).toBe(read(name, 'expected.md'));
    expect(writeDoc(parseDoc(out))).toBe(out);
  });
});

describe('what Markdown cannot say', () => {
  const doc = (...blocks: RawBlock[]): Doc => {
    const d = parseDoc('## T {#scope}\n');
    d.rubrics[0]!.items.push(...blocks);
    return d;
  };
  it.each(['para', 'item'] as const)('a blank line in the text of a block is refused: %s', (kind) => {
    expect(() => writeDoc(doc(newBlock({ id: null, kind, raw: 'a\n\nb' })))).toThrow(RangeError);
  });
  it('an item without text takes the block that follows in it', () => {
    const out = writeDoc(doc(newBlock({ id: null, kind: 'item', raw: '', marker: '-' }), newBlock({ id: 'b1', kind: 'para', raw: 'a', depth: 1 })));
    expect(allBlocks(parseDoc(out))).toMatchObject([{ kind: 'item', raw: 'a', id: 'b1' }]);
  });
});
