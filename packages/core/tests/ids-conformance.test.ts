// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The shared cases of conformance/ids, for the blocks that have no id yet.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allBlocks, ensureBlockIds, parseDoc, writeDoc } from '../src/model/doc.ts';

const IDS = join(import.meta.dirname, '..', '..', '..', 'conformance', 'ids');

describe('ensureBlockIds', () => {
  it.each(readdirSync(IDS))('%s', (name) => {
    const text = readFileSync(join(IDS, name, 'input.md'), 'utf8');
    const { used, blocks } = JSON.parse(readFileSync(join(IDS, name, 'expected.json'), 'utf8')) as { used: string[]; blocks: string[] };
    const doc = parseDoc(text);
    expect(ensureBlockIds(doc, used)).toEqual(blocks);
    const ids = (d: typeof doc) => allBlocks(d).map((b) => b.id);
    const again = parseDoc(writeDoc(doc));
    expect(ids(again)).toEqual(ids(doc));
    expect(ensureBlockIds(again)).toEqual([]);
  });

  it('leaves what can carry no id: comments, an empty item, a paragraph with a comment that nothing closes', () => {
    const doc = parseDoc('## A {#scope}\n\n%% x %%\n\n---\n\n[^1]: Note.\n\n-\n\nTexte %% sans fin\n');
    expect(ensureBlockIds(doc)).toEqual([]);
  });
});
