// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
// The writer beside blocks that were inserted, moved or removed (format 1.0, section 4.8): the blocks that stay keep their meaning, whatever their indentation was.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newBlock, type RawBlock } from '../src/model/blocks.ts';
import { allBlocks, parseDoc, writeDoc, type Doc } from '../src/model/doc.ts';
import { applyEdit, places, type Edit } from './edits.ts';

const HEAD = '## T {#scope}\n';
/** The text after an edit, read back as [kind, raw, depth]. */
const after = (body: string, ...edits: Edit[]) => {
  const doc = parseDoc(HEAD + body);
  for (const e of edits) applyEdit(doc, e);
  const out = writeDoc(doc).slice(HEAD.length);
  return { out, blocks: allBlocks(parseDoc(HEAD + out)).map((b) => [b.kind, b.raw, b.depth]) };
};
const item: Edit = { op: 'insert', at: 0, block: { kind: 'item', raw: 'neuf', marker: '-' } };
const para: Edit = { op: 'insert', at: 0, block: { kind: 'para', raw: 'neuf' } };

describe('a new item does not take the blocks under it', () => {
  it.each([
    ['   ```\na\n```\n', ['code', '```\na\n```', 0]],
    ['\n    x\n', ['code', '```\nx\n```', 0]],
    ['  Texte\n', ['para', 'Texte', 0]],
    ['   > c\n', ['para', 'c', 0]],
  ])('%j', (body, want) => {
    expect(after(body, item).blocks).toEqual([['item', 'neuf', 0], want]);
  });
});

describe('a new paragraph leaves the text under it text', () => {
  it.each(['| a |\n    x\n', '![[n]]\n    x\n', '---\n    x\n'])('%j', (body) => {
    const was = after(body).blocks;
    expect(after(body, para).blocks).toEqual([['para', 'neuf', 0], ...was]);
    expect(after(body, { ...para, at: 1 }).blocks.filter(([, raw]) => raw !== 'neuf')).toEqual(was);
  });
});

describe('a text that would open another block', () => {
  it.each(['---', '- b', '1. b', '# b', '> b', '^b1', '```', '$$x$$', '%%', '<div>', '| a |', '[a]: b', 'a\n===', 'a\n---', '===', '!foo ![[n]]', '::: x', 'a ^b7'])('%j', (raw) => {
    for (const kind of ['para', 'item'] as const) {
      const { blocks } = after('Un.\n', { op: 'insert', at: 1, block: { kind, raw, ...(kind === 'item' ? { marker: '-' } : {}) } }, { op: 'insert', at: 2, block: { kind: 'para', raw: 'fin $$ %%x%%' } });
      // a comment alone in an item without an id stays one, a block of the item
      const read = kind === 'item' && raw === '%%' ? [['item', ''], ['comment', '%% %%']] : [[kind, raw]];
      expect(blocks.map(([k, r]) => [k, String(r).replace(/\\(?=[!-/:-@[-`{-~])/g, '')])).toEqual([['para', 'Un.'], ...read, ['para', 'fin $$ %%x%%']]);
    }
  });
});

describe('what was never closed is closed before what follows', () => {
  it.each([['```\na', 'code'], ['~~~\na\n```', 'code'], ['%%\na', 'comment'], ['<!-- a', 'comment'], ['<pre>\na', 'html']])('%j', (body, kind) => {
    const { out, blocks } = after(body, { ...para, at: 1 });
    expect(blocks.map(([k]) => k)).toEqual([kind, 'para']);
    expect(out.startsWith(body)).toBe(true);
  });
  it('a fence in the code gets a longer one around it', () => {
    expect(after('Un.\n', { op: 'insert', at: 1, block: { kind: 'code', raw: '```\n```\na\n```' } }).out).toBe('Un.\n\n````\n```\na\n````\n');
  });
});

it('a table whose heading row looks like an item stays one in another place', () => {
  expect(after('Un\n2. x\n| --- |\n', { op: 'delete', at: 0 }).out).toBe('\n2\\. x\n| --- |\n');
});

it('an item with a task box alone may stand above a blank line and what it holds', () => {
  const text = '- [ ] \n\n\n    - a\n';
  expect(after(text).out).toBe(text);
});

describe('edits in any order', () => {
  const DIR = join(import.meta.dirname, '../../../conformance');
  const texts = ['markdown', 'notation', 'measure', 'critic'].flatMap((f) => readdirSync(join(DIR, f)).filter((n) => !n.startsWith('_')).map((n) => readFileSync(join(DIR, f, n, 'input.md'), 'utf8')))
    .filter((md) => { try { return allBlocks(parseDoc(md)).length > 1; } catch { return false; } });
  /** What an edit may not change: comments and code may be closed or fenced, an empty item takes what follows it. */
  const view = (doc: Doc) => allBlocks(doc).filter((b) => b.id !== null || ['rule', 'table', 'figure', 'footnote'].includes(b.kind))
    .map((b: RawBlock) => [b.id, b.kind === 'item' || b.kind === 'para' ? 'text' : b.kind, b.kind === 'code' || b.kind === 'comment' ? '' : b.raw.replace(/\\(?=[!-/:-@[-`{-~])/g, '').replace(/[ \t]*\n[ \t]*/g, '\n').trim()]);

  it('leave the other blocks as they are', () => {
    let seed = 7;
    const below = (n: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return Math.floor((seed / 0x80000000) * n);
    };
    for (let i = 0; i < 4000; i += 1) {
      const md = texts[below(texts.length)]!;
      const doc = parseDoc(md);
      const log: Edit[] = [];
      for (let k = 0; k <= below(2); k += 1) {
        const n = places(doc).length;
        if (!n) break;
        const at = below(n);
        const e: Edit = [
          (): Edit => ({ op: 'delete', at }),
          (): Edit => ({ op: 'move', at, to: below(n) }),
          (): Edit => ({ op: 'insert', at, block: newBlock({ id: `n${k}`, kind: 'para', raw: 'Neuf.' }) }),
          (): Edit => ({ op: 'insert', at, block: newBlock({ id: `n${k}`, kind: 'item', raw: 'Neuf.', marker: '-' }) }),
        ][below(4)]!();
        log.push(e);
        applyEdit(doc, e);
      }
      // a heading out of its list or quote becomes that of a rubric
      if (allBlocks(doc).some((b) => b.kind === 'heading' && (b.level === 2 || b.level === 3))) continue;
      const out = writeDoc(doc);
      const back = parseDoc(out);
      expect(view(back), JSON.stringify([md, log, out])).toEqual(view(doc));
      expect(writeDoc(back)).toBe(out);
    }
  });
});
