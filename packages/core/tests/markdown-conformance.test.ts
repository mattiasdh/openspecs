// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
// The shared cases of format 1.0 (conformance/markdown, frontmatter, notation, measure, critic): what
// the reader makes of a text, whether it is readable, and that writing gives it back.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ArticleError, isRawDiv, newBlock, parseTree, type Quote, type RawBlock } from '../src/model/blocks.ts';
import { allBlocks, isDiv, parseDoc, writeDoc, type Doc, type DocBlock } from '../src/model/doc.ts';
import { readableError, readError } from '../src/readable.ts';

const ROOT = join(import.meta.dirname, '../../../conformance');
interface Expected {
  rubrics: unknown[]; blocks: { id: string | null; kind: string }[]; quotes: unknown[]; error: { code: string; line: number } | null; readable?: string[];
}
const cases = (folder: string): [string, string, Expected][] => readdirSync(join(ROOT, folder), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => {
    const dir = join(ROOT, folder, d.name);
    return [d.name, readFileSync(join(dir, 'input.md'), 'utf8'), JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as Expected];
  });

/** The reading as `expected.json` writes it. */
function view(md: string) {
  const { rubrics } = parseTree(md);
  const quotes: Quote[] = [];
  const blocks: Record<string, unknown>[] = [];
  const block = (b: RawBlock, rubric: number, div: string | null) => {
    for (const q of b.quote) if (!quotes.includes(q)) quotes.push(q);
    blocks.push({
      id: b.id, kind: b.kind, raw: b.raw, rubric, div, depth: b.depth, quote: b.quote.map((q) => quotes.indexOf(q)),
      ...(b.kind === 'item' ? { marker: b.marker, number: b.number, task: b.task } : {}),
      ...(b.kind === 'heading' ? { level: b.level } : {}),
      ...(b.kind === 'code' ? { info: b.info } : {}),
      ...(b.kind === 'footnote' ? { label: b.label } : {}),
    });
  };
  rubrics.forEach((r, i) => r.items.forEach((it) => {
    if (isRawDiv(it)) it.blocks.forEach((b) => block(b, i, `${it.kind}#${it.id}`));
    else block(it, i, null);
  }));
  return {
    rubrics: rubrics.map((r) => ({ key: r.key, title: r.title, level: r.level, classes: r.classes, ...(r.id ? { id: r.id } : {}) })),
    blocks,
    quotes: quotes.map((q) => ({ callout: q.kind, fold: q.fold, title: q.title, ...(q.id ? { id: q.id } : {}) })),
  };
}

describe('markdown/: rubrics, blocks and quotes', () => {
  it.each(cases('markdown'))('%s', (_name, md, want) => {
    const error = readError(md);
    expect(error && { code: error.code, line: error.line }).toEqual(want.error);
    if (want.readable) expect([readableError(md)?.code ?? []].flat()).toEqual(want.readable.filter((code) => /^E-(?:PARSE|CRITIC|FORMAT|RUBRIC)$/.test(code)));
    if (want.error) {
      // a malformed part stops the reader, at its line; what else is malformed (a construct, a mark, the front matter) does not
      try { parseTree(md); } catch (e) {
        expect(e).toBeInstanceOf(ArticleError);
        expect({ code: 'E-PARSE', line: (e as ArticleError).line }).toEqual(want.error);
      }
      return;
    }
    expect(view(md)).toEqual({ rubrics: want.rubrics, blocks: want.blocks, quotes: want.quotes });
  });
});

const texts = ['markdown', 'frontmatter', 'notation', 'measure', 'critic'].flatMap((f) => cases(f).map(([n, md]) => [`${f}/${n}`, md] as const));
const structural = texts.filter(([, md]) => { try { parseDoc(md); return true; } catch { return false; } });

describe('reading then writing gives the text back', () => {
  it('reads every case but the five with a malformed part', () => {
    expect(texts.length - structural.length).toBe(5);
  });
  it.each(structural)('%s', (_name, md) => {
    expect(writeDoc(parseDoc(md))).toBe(md);
    expect(writeDoc(structuredClone(parseDoc(md)))).toBe(md);
    const { rubrics, ...rest } = parseDoc(md);
    expect(writeDoc({ ...rest, rubrics: rubrics.map((r) => ({ ...r, items: r.items.map((i) => ({ ...i })) })) })).toBe(md);
  });
});

/** A text without the backslashes of the writer: an edit may turn a line into what would open a block. */
const plain = (raw: string): string => raw.replace(/\\(?=[!-/:-@[-`{-~])/g, '');

/** Fields of the blocks but the raw of one, to see that an edit leaves the others alone. */
const others = (md: string, i: number) => allBlocks(parseDoc(md)).map(({ src: _src, quote, raw, ...b }, k) => ({ ...b, raw: k === i ? '' : raw, quote: quote.length }));

describe('an edit of one block', () => {
  it.each(structural)('%s', (_name, md) => {
    const n = allBlocks(parseDoc(md)).length;
    for (let i = 0; i < n; i += 1) {
      const doc = parseDoc(md);
      const b = allBlocks(doc)[i]!;
      if (!['para', 'item', 'heading', 'footnote'].includes(b.kind) || !b.raw || /%%|<!--/.test(b.raw)) continue;
      const { line } = b.src!;
      const lines = b.src!.rest.split('\n').length;
      b.raw = `Texte neuf\n${b.raw.replace(/ {2,}\n/g, '\n')}`.replace(b.kind === 'heading' ? '\n' : /$^/, ' ');
      const out = writeDoc(doc);
      // the lines before and after the block are the same characters
      const [was, now] = [md.split('\n'), out.split('\n')];
      expect(now.slice(0, line - 1)).toEqual(was.slice(0, line - 1));
      const after = was.slice(line - 1 + lines);
      expect(now.slice(now.length - after.length)).toEqual(after);
      expect(others(out, i)).toEqual(others(md, i));
      expect(plain(allBlocks(parseDoc(out))[i]!.raw)).toBe(plain(b.raw));
    }
  });
});

/** A new paragraph right after `target`, among the same quotes and items. */
function insertAfter(doc: Doc, target: DocBlock): void {
  const lists: unknown[][] = doc.rubrics.flatMap((r) => [r.items, ...r.items.filter(isDiv).map((d) => d.blocks)]);
  const list = lists.find((l) => l.includes(target))!;
  list.splice(list.indexOf(target) + 1, 0, newBlock({
    id: 'neuf', kind: 'para', raw: 'Neuf.', quote: target.quote, depth: target.depth + (target.kind === 'item' ? 1 : 0),
  }));
}

describe('a new block', () => {
  it.each(structural)('%s', (_name, md) => {
    const n = allBlocks(parseDoc(md)).length;
    for (let i = 0; i < n; i += 1) {
      const doc = parseDoc(md);
      const target = allBlocks(doc)[i]!;
      if (!target.raw) continue; // text there becomes that of the item, or of the callout
      insertAfter(doc, target);
      const back = allBlocks(parseDoc(writeDoc(doc)));
      const found = back.find((b) => b.id === 'neuf')!;
      expect(found, `${i} ${JSON.stringify(writeDoc(doc))}`).toMatchObject({ kind: 'para', raw: 'Neuf.' });
      expect(back.filter((b) => b !== found).map((b) => [b.id, b.kind, b.quote.length])).toEqual(allBlocks(parseDoc(md)).map((b) => [b.id, b.kind, b.quote.length]));
    }
  });
});

/** Numbers that follow from a seed, the same at every run. */
function random(seed: number): (n: number) => number {
  let x = seed;
  return (n) => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return Math.floor((x / 2147483648) * n);
  };
}

describe('lines of the cases in any order', () => {
  const lines = texts.flatMap(([, md]) => md.split('\n'));
  const extra = ['', '', '', '    ', '\t- a', '>', '> ', '>> b', '- ', '1.', '   > c', '-   d', '%%', '-->', '$$', '```', ':::', '^b9', '  - > e', '\t\tf', 'g  ', '- [ ] ', '===', '---'];
  it('are written back as read, and an edit or a new block leaves the others', () => {
    let read = 0;
    for (let seed = 1; seed <= 1500; seed += 1) {
      const next = random(seed);
      const md = Array.from({ length: 1 + next(12) }, () => (next(3) ? lines[next(lines.length)] : extra[next(extra.length)])).join('\n') + (next(4) ? '\n' : '');
      let doc: Doc;
      try { doc = parseDoc(md); } catch (e) { expect(e).toBeInstanceOf(ArticleError); continue; }
      read += 1;
      expect(writeDoc(doc)).toBe(md);
      const kinds = allBlocks(doc).map((b) => [b.id, b.kind, b.raw, b.depth, b.number, b.quote.length]);
      const words = allBlocks(doc).findIndex((b) => (b.kind === 'para' || b.kind === 'item') && /^[A-Za-zÀ-ÿ. ]+$/.test(b.raw));
      if (words < 0) continue;
      allBlocks(doc)[words]!.raw = 'Texte neuf.';
      const after = allBlocks(parseDoc(writeDoc(doc))).map((b) => [b.id, b.kind, b.raw, b.depth, b.number, b.quote.length]);
      kinds[words]![2] = 'Texte neuf.';
      expect(after, JSON.stringify(md)).toEqual(kinds);
      const target = allBlocks(doc)[words]!;
      if (/^[ \t]*>[ \t]*$/m.test(md)) continue; // a quote without text is blank space, which a new block next to it does not keep
      insertAfter(doc, target);
      const back = allBlocks(parseDoc(writeDoc(doc)));
      const k = back.findIndex((b) => b.id === 'neuf');
      expect(back[k], JSON.stringify([md, writeDoc(doc)])).toMatchObject({ kind: 'para', raw: 'Neuf.' });
      back.splice(k, 1);
      expect(back.map((b) => [b.id, b.kind, plain(b.raw), b.quote.length]), JSON.stringify([md, writeDoc(doc)])).toEqual(kinds.map((b) => [b[0], b[1], plain(b[2] as string), b[5]]));
    }
    expect(read).toBeGreaterThan(700);
  });
});
