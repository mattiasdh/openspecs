// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { codesWith } from 'openspecs-core/office';
import { plainRun } from 'openspecs-core/render/runs';
import { describe, expect, it } from 'vitest';
import { articleBlocks, renderArticle } from '../src/index.ts';
import { OpenMarkError } from '../src/render/article.ts';
import { buildDocument, openMarks, type ArticleInput, type DocBlock, type DocumentInput, type Entry } from '../src/render/document.ts';

const text = (b: DocBlock) => ('runs' in b ? b.runs.map((r) => r.text).join('') : '');
const headings = (blocks: DocBlock[]) => blocks.filter((b) => b.kind === 'heading').map((b) => [text(b), b.level]);

const article = (id: string, body: string, title = 'Titre', meta = '') =>
  `---\nid: ${id}\ntitle: ${title}\nlang: fr\n${meta}---\n\n${body}\n`;
const DESC = '## Description {#description}\n\nTexte. ^b1';
/** A part that nothing closes: the article cannot be read. */
const BROKEN = ':::variant#v1\n\nTexte.';
const art = (source: string, o: { level?: number; number?: string; path?: string } = {}): Entry =>
  ({ kind: 'article', level: o.level ?? 2, path: o.path ?? 'lot-01/a.fr.md', text: source, ...(o.number !== undefined && { number: o.number }) });
const head = (title: string, level = 1, number?: string): Entry => ({ kind: 'heading', level, title, ...(number && { number }) });
const build = (entries: Entry[], o: Partial<DocumentInput> = {}) => buildDocument({ code: 'P1', title: '', lang: 'fr', entries, ...o });

describe('buildDocument', () => {
  it('numbers, levels and order', () => {
    const d = build([
      head('Toitures', 1, '1'),
      head('Toitures plates', 2, '1.1'),
      art(article('a:1', DESC, 'Forme de pente'), { level: 3, number: '1.1.1' }),
      art(article('a:2', DESC, 'Isolation'), { level: 3, number: '1.1.2' }),
    ], { code: 'DEMO' });
    expect([d.code, d.title, d.lang]).toEqual(['DEMO', 'DEMO', 'fr']);
    expect(headings(d.blocks).slice(0, 4)).toEqual([['1 Toitures', 1], ['1.1 Toitures plates', 2], ['1.1.1 Forme de pente', 3], ['Description', 4]]);
    expect(d.blocks[0]).toMatchObject({ article: null, number: null });
    expect(d.blocks[2]).toMatchObject({ article: 'a:1', number: '1.1.1' });
    expect(d.blocks[3]).toMatchObject({ article: 'a:1', number: '1.1.1' });
    const numbered = headings(d.blocks).map((h) => String(h[0]).split(' ')[0]).filter((n) => /^\d/.test(n!));
    expect(numbered).toEqual(['1', '1.1', '1.1.1', '1.1.2']);
  });

  it('takes its title, without marks of Markdown, else the code', () => {
    expect(build([], { title: 'Mon **projet**' }).title).toBe('Mon projet');
    expect(build([], { title: '' }).title).toBe('P1');
  });

  it('an article prints its own code without a number, and its title alone without either', () => {
    const coded = article('a:1', DESC, 'T', 'code: 31.10\n');
    expect(headings(build([art(coded)]).blocks)[0]).toEqual(['31.10 T', 2]);
    expect(headings(build([art(coded, { number: '7' })]).blocks)[0]).toEqual(['7 T', 2]);
    const d = build([art(article('a:1', DESC, 'T'))]);
    expect(headings(d.blocks)[0]).toEqual(['T', 2]);
    expect(d.blocks[0]).toMatchObject({ article: 'a:1', number: null });
  });

  it('a heading shows its number, else its title only', () => {
    const d = build([head('Lot', 1, 'T3'), head('A *x*', 2)]);
    expect(headings(d.blocks)).toEqual([['T3 Lot', 1], ['A x', 2]]);
    expect(d.gaps).toEqual([]);
  });

  it('an article whose title is no text is unreadable; a number is text', () => {
    for (const title of ['[a, b]', 'true']) {
      const d = build([art(article('a:1', DESC, title), { number: '1.1' })]);
      expect(d.blocks.map(text), title).toEqual(['1.1 a:1 (?)']);
      expect(d.gaps, title).toEqual([{ code: 'UNREADABLE', article: 'a:1', detail: {} }]);
    }
    expect(headings(build([art(article('a:1', DESC, '2024'), { number: '1.1' })]).blocks)[0]).toEqual(['1.1 2024', 2]);
  });

  it('highlighted words of a title, of an article or a heading, are so in its heading; its other signs do not print', () => {
    const titled = article('a:1', DESC, "'Toit ==*plat*== **nu**'");
    const d = build([head('==Lot== un', 1, '1'), head('Partie ==x==', 2, '1.1'), art(titled, { level: 3, number: '1.1.1' })]);
    const heads = d.blocks.flatMap((b) => (b.kind === 'heading' && b.rubric === null ? [b.runs.map((r) => (r.highlight ? `<${r.text}>` : r.text)).join('|')] : []));
    expect(heads).toEqual(['1 |<Lot>| un', '1.1 Partie |<x>', '1.1.1 Toit |<plat>| nu']);
  });

  it('unreadable article gives (?) and a gap, the rest is exported', () => {
    const d = build([
      head('Lot', 1, '1'),
      art(article('a:1', BROKEN), { number: '1.1' }),
      art('---\nid: a:2\ntitle: [\n---\n\n## D {#description}\n', { number: '1.2', path: 'lot-01/b.fr.md' }),
      art(article('a:3', DESC), { number: '1.3' }),
      art(article('a:4', '## D {#description}\n\n{choice#c1: cassé ^b1'), { number: '1.4' }),
    ]);
    // without front matter to read, the path stands for the id
    expect(d.blocks.filter((b) => b.kind === 'para').map(text)).toEqual(['1.1 a:1 (?)', '1.2 lot-01/b.fr.md (?)', 'Texte.', '1.4 a:4 (?)']);
    expect(d.gaps.map((g) => [g.code, g.article])).toEqual([['UNREADABLE', 'a:1'], ['UNREADABLE', 'lot-01/b.fr.md'], ['UNREADABLE', 'a:4']]);
  });

  it.each(['{++x++}', '{--x', '{author="a"==x==}'])('refuses the mark %s in an article, heading or document title', (mark) => {
    expect(() => build([art(article('a:1', DESC, `'${mark}'`))])).toThrow(OpenMarkError);
    expect(() => build([head(mark, 1, '1.1')])).toThrow(/title of heading 1\.1/);
    expect(() => build([head(mark)])).toThrow(OpenMarkError);
    expect(() => build([], { title: mark })).toThrow(/title of the document/);
  });

  it('a mark in a title says whose title', () => {
    const owner = (entries: Entry[], o: Partial<DocumentInput> = {}) => {
      try {
        build(entries, o);
      } catch (e) {
        return (e as OpenMarkError).title;
      }
    };
    expect(owner([head('{--x')])).toEqual({ kind: 'heading', title: '{--x' });
    expect(owner([head('{--x', 2, '1.1')])).toEqual({ kind: 'heading', title: '{--x', number: '1.1' });
    expect(owner([], { title: '{--x' })).toEqual({ kind: 'document' });
    expect(new OpenMarkError('a:1').title).toBeNull();
  });

  it('accepts an escaped mark in a title', () => {
    expect(headings(build([head('\\{++x', 1, '1')]).blocks)).toEqual([['1 {++x', 1]]);
  });

  it('refuses an article with an open mark', () => {
    expect(() => build([art(article('a:1', '## D {#description}\n\n{++x++} ^b1'))])).toThrow(OpenMarkError);
  });

  it('a rubric below level 9 is a bold paragraph', () => {
    const d = build([art(article('a:1', `${DESC}\n\n### Sub {#description.sub}\n\nx ^b2`), { level: 8 })]);
    // the article is level 8: its rubric is 9, its sub-rubric 10
    expect(headings(d.blocks).slice(-3).map((h) => h[1])).toEqual([8, 9, 10]);
  });

  it('a level of an entry stays between 1 and 9', () => {
    expect(headings(build([head('a', 0), head('b', 12)]).blocks).map((h) => h[1])).toEqual([1, 9]);
  });

  it('[reformulation proposée] is reported with its article', () => {
    const body = `${DESC}\n\nA [reformulation proposée] ^b2\n\n| B [reformulation proposée] |\n| --- |\n`;
    expect(build([art(article('a:1', body))]).gaps).toEqual([{ code: 'SIMULATED_TEXT', article: 'a:1', detail: {} }]);
  });

  it('passes on the gaps of the article and resolves references', () => {
    const d = build([art(article('a:1', '## D {#description}\n\n{ref#K} {fill#f1: } ^b1'))], { refs: new Map([['K', 'NBN 1']]) });
    expect(d.blocks.map(text).at(-1)).toBe('NBN 1 …');
    expect(d.gaps).toMatchObject([{ code: 'UNDECIDED', article: 'a:1' }]);
  });

  it('rewrites figure paths to the root of the files; one that leaves it is reported', () => {
    const links = ['../_media/a%20b.png', 'c.png', '<..\\media\\d.png>', '../../x.png', 'https://a.be/x.png', '/etc/x.png', 'C:/x.png', '%2e%2e/%2e%2e/x.png'];
    const body = `## D {#description}\n\n${links.map((l) => `![alt](${l})`).join('\n\n')}`;
    const d = build([art(article('a:1', body))]);
    expect(d.blocks.filter((b) => b.kind === 'figure').map((b) => b.src)).toEqual(['_media/a b.png', 'lot-01/c.png', 'media/d.png', '', '', '', '', '']);
    expect(d.gaps.map((g) => [g.code, g.article, g.detail.src])).toEqual(links.slice(3).map((l) => ['FIGURE_MISSING', 'a:1', l]));
  });

  it.each(['', '<>', '.', './', '..', '../_media/', '../_media/.'])('a figure link « %s », empty or to a folder, is reported', (link) => {
    const d = build([art(article('a:1', `## D {#description}\n\n![alt](${link})`))]);
    expect(d.blocks.filter((b) => b.kind === 'figure').map((b) => b.src)).toEqual(['']);
    expect(d.gaps).toEqual([{ code: 'FIGURE_MISSING', article: 'a:1', detail: { src: link } }]);
  });
});

describe('articleBlocks', () => {
  const source = "---\nspec_format: '1.0'\nid: a:1\ncode: '31'\ntitle: Toitures\nlang: fr\n---\n\n## Description {#scope}\n\nTexte.\n";
  const one = (o: Partial<ArticleInput> = {}) => articleBlocks({ text: source, path: 'l/a.fr.md', level: 2, lang: 'fr', ...o });
  const first = (r: ReturnType<typeof articleBlocks>) => {
    const b = r!.blocks[0]!;
    return b.kind === 'heading' ? [b.level, text(b), b.number] : null;
  };

  it('number, mark and title', () => {
    expect(first(one({ lang: 'nl', number: '1.4', mark: '[FR] ' }))).toEqual([2, '1.4 [FR] Toitures', '1.4']);
    expect(first(one({ number: '', mark: '[FR] ' }))).toEqual([2, '[FR] Toitures', null]);
  });

  it('a heading of the caller replaces number, mark and title, not the number of the blocks', () => {
    const r = one({ level: 1, number: '1', mark: '[FR] ', heading: [plainRun('T3 '), plainRun('Gros œuvre')] });
    expect(first(r)).toEqual([1, 'T3 Gros œuvre', '1']);
    expect(r!.blocks.map((b) => [b.article, b.number])).toEqual([['a:1', '1'], ['a:1', '1'], ['a:1', '1']]);
  });

  it('an open mark in its own title is refused, also when a heading replaces the title', () => {
    const marked = source.replace('Toitures', "'{++x++}'");
    expect(() => one({ text: marked })).toThrow(OpenMarkError);
    expect(() => one({ text: marked, heading: [plainRun('T3')] })).toThrow(/article a:1/);
  });

  it('an unreadable article is null', () => {
    expect(one({ text: source.replace("'1.0'", "'2.0'") })).toBeNull();
    expect(one({ text: article('a:1', BROKEN), heading: [plainRun('T3')] })).toBeNull();
  });

  it('the id of the caller stands in the blocks, the gaps and the refusal', () => {
    const r = one({ id: 'x', text: article('a:1', '## D {#description}\n\n{ref#K} {fill#f1: } ^b1') });
    expect(new Set([...r!.blocks, ...r!.gaps].map((x) => x.article))).toEqual(new Set(['x']));
    expect(r!.gaps.map((g) => g.code)).toEqual(['REF_UNKNOWN', 'UNDECIDED']);
    expect(() => one({ id: 'x', text: article('a:1', '{++x++}') })).toThrow(/article x/);
  });

  it('references, own unit codes and figures', () => {
    const body = '## D {#description}\n\n{ref#K} ^b1\n\n![alt](../_media/a.png)\n\n## M {#measure}\n\n- {measure#m1: Surface nette | unit=Stk} ^b2';
    const r = one({ text: article('a:1', body), refs: new Map([['K', 'NBN 1']]), codes: codesWith({ Stk: 'st' }, {}) })!;
    expect(r.gaps).toEqual([]);
    expect(r.blocks.map(text)).toContain('NBN 1');
    expect(r.blocks.find((b) => b.kind === 'figure')).toMatchObject({ src: '_media/a.png' });
    expect(text(r.blocks.at(-1)!)).toMatch(/^Unité de mesure : p\n/);
  });

  it('a level stays between 1 and 9', () => {
    expect([0, 12].map((level) => first(one({ level }))![0])).toEqual([1, 9]);
  });

  it('buildDocument gives the blocks and gaps of articleBlocks', () => {
    const gappy = article('a:1', '## D {#description}\n\n{ref#K} {fill#f1: } ^b1\n\n![alt](../../x.png)');
    const d = build([art(gappy, { path: 'l/a.fr.md' })]);
    const a = one({ text: gappy })!;
    expect(a.gaps.map((g) => g.code)).toEqual(['REF_UNKNOWN', 'UNDECIDED', 'FIGURE_MISSING']);
    expect([d.blocks, d.gaps]).toEqual([a.blocks, a.gaps]);
  });

  it('buildDocument takes of an entry only its text, path, level and number', () => {
    const entry = art(source, { path: 'l/a.fr.md', number: '1' });
    const stray = { ...entry, mark: '[FR] ', id: 'x', heading: [plainRun('T3')] };
    expect(build([stray])).toEqual(build([entry]));
  });

  it('the package also gives the article without its heading', () => {
    expect(renderArticle(source, { lang: 'fr', refs: new Map(), articleId: 'a:1' }).blocks).toHaveLength(2);
  });
});

describe('openMarks', () => {
  it('openMarks counts marks in files of every language', () => {
    const files = new Map([
      ['lot-01/b.nl.md', article('a:1', '{++x++} {--y--}{>>why<<} {++open')],
      ['lot-01/a.fr.md', article('a:1', 'clean, \\{++ escaped, {choice#c1: a|b}')],
      ['lot-09/unplaced.en.md', '\uFEFF---\r\nid: z\r\n---\r\n{~~a~>b~~}\r\n'],
      ['lot-01/broken.fr.md', '---\n{==no closing fence'],
      ['lot-01/meta.fr.md', '---\nx-note: "{++in the front matter++}"\n---\n'],
      ['lot-01/title.fr.md', '---\ntitle: "{++in the title++} {--open"\n---\n{++and in the body++}'],
      ['lot-01/yaml.fr.md', '---\ntitle: [\n---\n'],
      ['_history/a/x.fr.md', '{++x++}'],
      ['lot-01/notes.md', '{++x++}'],
      ['31.md', '---\nid: a\n---\n{++x++}'],
    ]);
    expect(openMarks(files)).toEqual([
      { rel: '31.md', open: 1, broken: 0 },
      { rel: 'lot-01/b.nl.md', open: 2, broken: 1 },
      { rel: 'lot-01/broken.fr.md', open: 0, broken: 1 },
      { rel: 'lot-01/title.fr.md', open: 2, broken: 1 },
      { rel: 'lot-09/unplaced.en.md', open: 1, broken: 0 },
    ]);
  });
});
