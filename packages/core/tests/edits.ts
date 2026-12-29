// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
// Edits of an article as the shared cases of conformance/edit write them, on a `Doc`.
import { newBlock, type RawBlock } from '../src/model/blocks.ts';
import { isDiv, type Doc, type DocBlock } from '../src/model/doc.ts';

export type Edit =
  | { op: 'insert'; at: number; block: Pick<RawBlock, 'kind' | 'raw'> & Partial<RawBlock>; quote_of?: number }
  | { op: 'replace'; at: number; set: Partial<RawBlock> }
  | { op: 'delete'; at: number }
  | { op: 'move'; at: number; to: number };

/** The lists that hold blocks (rubrics and parts), with the place of each block. */
export function places(doc: Doc): { list: unknown[]; at: number; block: DocBlock }[] {
  return doc.rubrics.flatMap((r) => r.items.flatMap((it, at) => (isDiv(it)
    ? it.blocks.map((block, i) => ({ list: it.blocks as unknown[], at: i, block }))
    : [{ list: r.items as unknown[], at, block: it }])));
}

function put(doc: Doc, to: number, block: DocBlock): void {
  const place = places(doc)[to];
  if (place) place.list.splice(place.at, 0, block);
  else doc.rubrics.at(-1)!.items.push(block);
}

export function applyEdit(doc: Doc, e: Edit): void {
  const all = places(doc);
  if (e.op === 'insert') {
    put(doc, e.at, newBlock({ id: null, ...e.block, quote: e.quote_of === undefined ? [] : [...all[e.quote_of]!.block.quote] }));
    return;
  }
  const { list, at, block } = all[e.at]!;
  if (e.op === 'replace') Object.assign(block, e.set);
  else {
    list.splice(at, 1);
    if (e.op === 'move') put(doc, e.to, block);
  }
}
