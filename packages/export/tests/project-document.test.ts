// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { parseOutline } from 'openspecs-project';
import { describe, expect, it, vi } from 'vitest';
import { OpenMarkError } from '../src/render/article.ts';
import type { DocBlock } from '../src/render/document.ts';
import { projectDocument, projectDocumentSteps, projectMarks } from '../src/render/project.ts';

const text = (b: DocBlock) => ('runs' in b ? b.runs.map((r) => r.text).join('') : '');
const headings = (blocks: DocBlock[]) => blocks.filter((b) => b.kind === 'heading').map((b) => [text(b), b.level]);

const article = (id: string, lang: string, body: string, main = 'fr') =>
  `---\nspec_format: '1.0'\nid: ${id}\ntitle: Titre ${lang}\nlang: ${lang}\nmain_lang: ${main}\n---\n\n${body}\n`;
const DESC = '## Description {#description}\n\nTexte. ^b1';
/** A part that nothing closes: the article cannot be read. */
const BROKEN = ':::variant#v1\n\nTexte.';
const project = (lots: string) => parseOutline(`spec_format: '1.0'\ncode: P1\nlanguages:\n- fr\n- nl\nlots:\n${lots}`);
const parts = () => project('- key: lot-01\n  title:\n    fr: Lot\n  children:\n  - title:\n      fr: Partie\n    children:\n    - article: a:1\n    - article: a:2\n');
const PARTS = new Map([['lot-01/a.fr.md', article('a:1', 'fr', DESC)], ['lot-01/b.fr.md', article('a:2', 'fr', DESC)]]);
/** One lot « Lot » holding the article `a:1` as its child. */
const one = () => project('- key: lot-01\n  title:\n    fr: Lot\n  children:\n  - article: a:1\n');
const build = (files: Record<string, string>, lang = 'fr', p = one(), lotLabels?: ReadonlyMap<string, string>) =>
  projectDocument({ outline: p, files: new Map(Object.entries(files)), lang, lotLabels });

describe('projectDocument', () => {
  it('numbers, levels and order', () => {
    const p = parts();
    const d = projectDocument({ outline: p, files: PARTS, lang: 'fr' });
    expect([d.code, d.title, d.lang]).toEqual(['P1', 'P1', 'fr']);
    expect(headings(d.blocks)).toEqual([['1 Lot', 1], ['1.1 Partie', 2], ['1.1.1 Titre fr', 3], ['Description', 4], ['1.1.2 Titre fr', 3], ['Description', 4]]);
    expect(d.blocks[0]).toMatchObject({ article: null, number: null });
    expect(d.blocks[2]).toMatchObject({ article: 'a:1', number: '1.1.1' });
    expect(d.blocks[3]).toMatchObject({ article: 'a:1', number: '1.1.1' });
  });

  it('takes the title of the project file, else the code', () => {
    expect(build({}, 'fr', { ...one(), title: 'Mon *projet*' }).title).toBe('Mon projet');
    expect(build({}, 'fr', { ...one(), title: '' }).title).toBe('P1');
  });

  it('missing nl file falls back, marked and reported', () => {
    const d = build({ 'lot-01/a.fr.md': article('a:1', 'fr', DESC) }, 'nl');
    expect(headings(d.blocks)[1]).toEqual(['1.1 [FR – vertaling ontbreekt] Titre fr', 2]);
    expect(d.gaps).toContainEqual({ code: 'LANG_MISSING', article: 'a:1', detail: { used: 'fr' } });
    // the lot title has no nl either
    expect(headings(d.blocks)[0]).toEqual(['1 [FR – vertaling ontbreekt] Lot', 1]);
    expect(d.gaps).toContainEqual({ code: 'LANG_MISSING', article: '', detail: { lot: 'lot-01', used: 'fr' } });
  });

  it('a translation that does not parse falls back and names the file', () => {
    const d = build({ 'lot-01/a.fr.md': article('a:1', 'fr', DESC), 'lot-01/a.nl.md': article('a:1', 'nl', BROKEN) }, 'nl');
    expect(d.gaps).toContainEqual({ code: 'LANG_MISSING', article: 'a:1', detail: { used: 'fr', unreadable: 'lot-01/a.nl.md' } });
  });

  it('a node without article shows its code, else its number', () => {
    const p = project('- key: lot-01\n  code: T3\n  title:\n    fr: Lot\n  children:\n  - title:\n      fr: A *x*\n  - code: "43.5"\n    title:\n      nl: B\n');
    const d = build({}, 'fr', p);
    expect(headings(d.blocks)).toEqual([['T3 Lot', 1], ['1.1 A x', 2], ['43.5 [NL – traduction manquante] B', 2]]);
    expect(d.gaps).toEqual([{ code: 'LANG_MISSING', article: '', detail: { node: '1.2', used: 'nl' } }]);
  });

  it('a lot with its own article keeps the lot title and the text of the article', () => {
    const p = project('- key: lot-01\n  code: T3\n  title:\n    fr: Lot\n  article: a:1\n');
    const d = build({ 'lot-01/a.fr.md': article('a:1', 'fr', DESC) }, 'nl', p);
    expect(headings(d.blocks)).toEqual([['T3 [FR – vertaling ontbreekt] Lot', 1], ['Description', 2]]);
    expect(d.blocks[0]).toMatchObject({ article: 'a:1', number: '1' });
  });

  it('a lot prints its label given, else its code, else the number of its article or its position', () => {
    const lots = (code: string) => project(`- key: lot-01\n  title:\n    fr: A\n  article: a:1\n- key: lot-02\n${code}  title:\n    fr: B\n`);
    const manual = article('a:1', 'fr', DESC).replace('main_lang: fr\n', 'main_lang: fr\nproject_number: "07"\nproject_number_manual: true\n');
    const tops = (p: ReturnType<typeof lots>, labels?: ReadonlyMap<string, string>) =>
      headings(build({ 'lot-01/a.fr.md': manual }, 'fr', p, labels).blocks).filter((h) => h[1] === 1).map((h) => h[0]);
    expect(tops(lots(''))).toEqual(['07 A', '2 B']);
    expect(tops(lots('  code: X\n'))).toEqual(['07 A', 'X B']);
    expect(tops(lots('  code: X\n'), new Map([['lot-01', 'T3'], ['lot-02', 'T4']]))).toEqual(['T3 A', 'T4 B']);
  });

  it('an article whose title is no text is unreadable; a number is text', () => {
    const titled = (title: string) => ({ 'lot-01/a.fr.md': article('a:1', 'fr', DESC).replace('title: Titre fr', `title: ${title}`) });
    for (const title of ['{++x++}', '[a, b]', 'true']) {
      const d = build(titled(title));
      expect(d.blocks.map(text), title).toEqual(['1 Lot', '1.1 a:1 (?)']);
      expect(d.gaps, title).toEqual([{ code: 'UNREADABLE', article: 'a:1', detail: {} }]);
    }
    expect(headings(build(titled('2024')).blocks)[1]).toEqual(['1.1 2024', 2]);
    // a translation with such a title falls back
    const nl = build({ ...titled('x'), 'lot-01/a.nl.md': article('a:1', 'nl', DESC).replace('title: Titre nl', 'title: {a: b}') }, 'nl');
    expect(nl.gaps).toContainEqual({ code: 'LANG_MISSING', article: 'a:1', detail: { used: 'fr', unreadable: 'lot-01/a.nl.md' } });
  });

  it('highlighted words of a title, of an article, a lot or a node, are so in its heading; its other signs do not print', () => {
    const titled = article('a:1', 'fr', DESC).replace('title: Titre fr', "title: 'Toit ==*plat*== **nu**'");
    const p = project("- key: lot-01\n  title:\n    fr: '==Lot== un'\n  children:\n  - title:\n      fr: 'Partie ==x=='\n    children:\n    - article: a:1\n");
    const heads = (lang: string) => build({ 'lot-01/a.fr.md': titled }, lang, p).blocks.flatMap((b) => (b.kind === 'heading' && b.rubric === null ? [b.runs.map((r) => (r.highlight ? `<${r.text}>` : r.text)).join('|')] : []));
    expect(heads('fr')).toEqual(['1 |<Lot>| un', '1.1 Partie |<x>', '1.1.1 Toit |<plat>| nu']);
    expect(heads('nl')[1]).toBe('1.1 [FR – vertaling ontbreekt] Partie |<x>');
  });

  it('a file in a lot that is not named as an article is a gap', () => {
    const d = build({ 'lot-01/a.fr.md': article('a:1', 'fr', DESC), 'lot-01/a.fr (1).md': article('a:1', 'fr', DESC) });
    expect(d.gaps).toEqual([{ code: 'ARTICLE_FILE', article: '', detail: { file: 'lot-01/a.fr (1).md' } }]);
  });

  it('unreadable article gives (?) and a gap, the rest is exported', () => {
    const p = project('- key: lot-01\n  title:\n    fr: Lot\n  children:\n  - article: a:1\n  - article: a:2\n  - article: a:3\n  - article: a:4\n');
    const d = build({
      'lot-01/a.fr.md': article('a:1', 'fr', BROKEN),
      'lot-01/b.fr.md': '---\nid: a:2\ntitle: [\n---\n\n## D {#description}\n',
      'lot-01/c.fr.md': article('a:3', 'fr', DESC),
      'lot-01/d.fr.md': article('a:4', 'fr', '## D {#description}\n\n{choice#c1: cassé ^b1'),
    }, 'fr', p);
    expect(d.blocks.filter((b) => b.kind === 'para').map(text)).toEqual(['1.1 a:1 (?)', '1.2 a:2 (?)', 'Texte.', '1.4 a:4 (?)']);
    expect(d.gaps.map((g) => [g.code, g.article])).toEqual([['UNREADABLE', 'a:1'], ['UNREADABLE', 'a:2'], ['UNREADABLE', 'a:4']]);
  });

  it('an article in another version of the format is not read', () => {
    const next = article('a:1', 'fr', DESC).replace("'1.0'", "'2.0'");
    expect(build({ 'lot-01/a.fr.md': next }).gaps).toEqual([{ code: 'UNREADABLE', article: 'a:1', detail: {} }]);
    expect(build({ 'lot-01/a.fr.md': article('a:1', 'fr', DESC), 'lot-01/a.nl.md': next.replace('lang: fr', 'lang: nl') }, 'nl').gaps)
      .toContainEqual({ code: 'LANG_MISSING', article: 'a:1', detail: { used: 'fr', unreadable: 'lot-01/a.nl.md' } });
  });

  it('an unreadable article with an empty manual number prints no blank for it, and has no number', () => {
    const none = article('a:1', 'fr', BROKEN).replace('main_lang: fr\n', "main_lang: fr\nproject_number: ''\nproject_number_manual: true\n");
    const d = build({ 'lot-01/a.fr.md': none });
    expect(d.blocks.filter((b) => b.kind === 'para').map((b) => [text(b), b.number])).toEqual([['a:1 (?)', null]]);
    // the article that is a lot itself: the block of its heading has no number either
    const lot = build({ 'lot-01/a.fr.md': none }, 'fr', project('- key: lot-01\n  title:\n    fr: Lot\n  article: a:1\n'));
    expect(lot.blocks.map((b) => b.number)).toEqual([null, null]);
  });

  it('a lot whose article has an empty manual number prints its title without a blank before it', () => {
    const none = (body: string) => article('a:1', 'fr', body).replace('main_lang: fr\n', "main_lang: fr\nproject_number: ''\nproject_number_manual: true\n");
    const p = project('- key: lot-01\n  title:\n    fr: Lot\n  article: a:1\n');
    for (const body of [DESC, BROKEN]) expect(text(build({ 'lot-01/a.fr.md': none(body) }, 'fr', p).blocks[0]!)).toBe('Lot');
  });

  it('an article with a manual number keeps it, in the heading and in `number`, also in another language', () => {
    const manual = article('a:1', 'fr', DESC).replace('main_lang: fr\n', 'main_lang: fr\nproject_number: 31.12.1a\nproject_number_manual: true\n');
    const d = build({ 'lot-01/a.fr.md': manual });
    expect(headings(d.blocks)[1]).toEqual(['31.12.1a Titre fr', 2]);
    expect(d.blocks[1]).toMatchObject({ article: 'a:1', number: '31.12.1a' });
    // the translation says nothing of the number: it is the article's, in every language
    const nl = build({ 'lot-01/a.fr.md': manual, 'lot-01/a.nl.md': article('a:1', 'nl', DESC) }, 'nl');
    expect(headings(nl.blocks)[1]).toEqual(['31.12.1a Titre nl', 2]);
  });

  it.each(['{++x++}', '{--x', '{author="a"==x==}'])('refuses the mark %s in the title of an article', (mark) => {
    const files = { 'lot-01/a.fr.md': article('a:1', 'fr', DESC).replace('title: Titre fr', `title: '${mark}'`) };
    expect(() => build(files)).toThrow(OpenMarkError);
    // also where the title of its lot takes the place of its own
    expect(() => build(files, 'fr', project('- key: lot-01\n  title:\n    fr: Lot\n  article: a:1\n'))).toThrow(OpenMarkError);
  });

  it.each(['{++x++}', '{--x', '{author="a"==x==}'])('refuses the mark %s in the title of a lot, a section or the project, and says whose', (mark) => {
    const owner = (p: ReturnType<typeof one>, lang = 'fr') => {
      try {
        build({}, lang, p);
      } catch (e) {
        expect(e).toBeInstanceOf(OpenMarkError);
        return (e as OpenMarkError).title;
      }
    };
    const lot = project(`- key: '01'\n  title:\n    fr: '${mark}'\n`);
    expect(owner(lot)).toEqual({ kind: 'lot', key: '01' });
    // a fallback title is printed too
    expect(owner(lot, 'nl')).toEqual({ kind: 'lot', key: '01' });
    expect(owner(project(`- key: '01'\n  title:\n    fr: '${mark}'\n  article: a:1\n`))).toEqual({ kind: 'lot', key: '01' });
    expect(owner(project(`- key: '01'\n  title:\n    fr: Lot\n  children:\n  - article: a:1\n  - title:\n      fr: '${mark}'\n`))).toEqual({ kind: 'node', number: '1.2' });
    expect(owner({ ...one(), title: mark })).toEqual({ kind: 'document' });
  });

  it('can be built one node at a time', () => {
    const input = { outline: parts(), files: PARTS, lang: 'fr' };
    const steps = projectDocumentSteps(input);
    let n = 0;
    let step = steps.next();
    for (; !step.done; step = steps.next()) expect(step.value).toBe((n += 1));
    expect(n).toBe(4); // the lot, its section and two articles
    expect(step.value).toEqual(projectDocument(input));
  });

  it('reads an article only when its turn comes: one left half-way stops at once', () => {
    const ids = Array.from({ length: 500 }, (_, i) => `a:${i + 1}`);
    const p = project(`- key: lot-01\n  title:\n    fr: Lot\n  children:\n${ids.map((id) => `  - article: ${id}\n`).join('')}`);
    const files = new Map(ids.map((id, i) => [`lot-01/${i + 1}.fr.md`, article(id, 'fr', DESC)]));
    const printed = vi.spyOn(files, 'get');
    const steps = projectDocumentSteps({ outline: p, files, lang: 'fr' });
    for (let n = 1; n <= 250; n += 1) expect(steps.next()).toEqual({ done: false, value: n });
    expect(printed).toHaveBeenCalledTimes(249); // the lot is a step too
  });

  it('accepts an escaped mark in a title', () => {
    const p = project("- key: lot-01\n  title:\n    fr: '\\{++x'\n");
    expect(headings(build({}, 'fr', p).blocks)).toEqual([['1 {++x', 1]]);
  });

  it('refuses an article with an open mark', () => {
    expect(() => build({ 'lot-01/a.fr.md': article('a:1', 'fr', '## D {#description}\n\n{++x++} ^b1') })).toThrow(OpenMarkError);
  });

  it('a rubric below level 9 is a bold paragraph', () => {
    let children = '  - article: a:1\n';
    for (let depth = 8; depth > 2; depth -= 1) children = `  - title:\n      fr: S\n    children:\n${children.replace(/^/gm, '  ').trimEnd()}\n`;
    const p = project(`- key: lot-01\n  title:\n    fr: Lot\n  children:\n${children}`);
    const d = build({ 'lot-01/a.fr.md': article('a:1', 'fr', `${DESC}\n\n### Sub {#description.sub}\n\nx ^b2`) }, 'fr', p);
    // the article node is level 8: its rubric is 9, its sub-rubric 10
    expect(headings(d.blocks).slice(-3).map((h) => h[1])).toEqual([8, 9, 10]);
  });

  it('[reformulation proposée] is reported with its article', () => {
    const body = `${DESC}\n\nA [reformulation proposée] ^b2\n\n| B [reformulation proposée] |\n| --- |\n`;
    const d = build({ 'lot-01/a.fr.md': article('a:1', 'fr', body) });
    expect(d.gaps).toEqual([{ code: 'SIMULATED_TEXT', article: 'a:1', detail: {} }]);
  });

  it('passes on the gaps of the article and resolves references', () => {
    const p = one();
    const files = new Map([['lot-01/a.fr.md', article('a:1', 'fr', '## D {#description}\n\n{ref#K} {fill#f1: } ^b1')]]);
    const d = projectDocument({ outline: p, files, refs: new Map([['K', 'NBN 1']]), lang: 'fr' });
    expect(d.blocks.map(text).at(-1)).toBe('NBN 1 …');
    expect(d.gaps).toMatchObject([{ code: 'UNDECIDED', article: 'a:1' }]);
  });

  it('rewrites figure paths to the project folder; one that leaves it is reported', () => {
    const links = ['../_media/a%20b.png', 'c.png', '<..\\media\\d.png>', '../../x.png', 'https://a.be/x.png', '/etc/x.png', 'C:/x.png', '%2e%2e/%2e%2e/x.png'];
    const body = `## D {#description}\n\n${links.map((l) => `![alt](${l})`).join('\n\n')}`;
    const d = build({ 'lot-01/a.fr.md': article('a:1', 'fr', body) });
    expect(d.blocks.filter((b) => b.kind === 'figure').map((b) => b.src)).toEqual(['_media/a b.png', 'lot-01/c.png', 'media/d.png', '', '', '', '', '']);
    expect(d.gaps.map((g) => [g.code, g.article, g.detail.src])).toEqual(links.slice(3).map((l) => ['FIGURE_MISSING', 'a:1', l]));
  });

  it.each(['', '<>', '.', './', '..', '../_media/', '../_media/.'])('a figure link « %s », empty or to a folder, is reported', (link) => {
    const d = build({ 'lot-01/a.fr.md': article('a:1', 'fr', `## D {#description}\n\n![alt](${link})`) });
    expect(d.blocks.filter((b) => b.kind === 'figure').map((b) => b.src)).toEqual(['']);
    expect(d.gaps).toEqual([{ code: 'FIGURE_MISSING', article: 'a:1', detail: { src: link } }]);
  });
});

describe('two files for one article', () => {
  const file = (title: string) => article('a:1', 'fr', `## D {#description}\n\n${title}`).replace('Titre fr', title);
  const duplicate = (file_: string, other: string) => ({ code: 'DUPLICATE_FILE', article: 'a:1', detail: { file: file_, other } });

  it('prints the one that the index keeps, also from a folder that is no lot, and names both', () => {
    const d = build({ 'lot-01/t.fr.md': file('Du lot'), 'old/t.fr.md': file('Du vieux') });
    expect(headings(d.blocks)[1]).toEqual(['1.1 Du vieux', 2]);
    expect(d.gaps).toEqual([duplicate('old/t.fr.md', 'lot-01/t.fr.md')]);
  });
  it('a copy beside the original', () => {
    const d = build({ 'lot-01/t - Copie.fr.md': file('Copie'), 'lot-01/t.fr.md': file('Du lot') });
    expect(headings(d.blocks)[1]).toEqual(['1.1 Du lot', 2]);
    expect(d.gaps).toEqual([duplicate('lot-01/t.fr.md', 'lot-01/t - Copie.fr.md')]);
  });
  it('of a language that is not exported: nothing', () => {
    const nl = article('a:1', 'nl', DESC);
    expect(build({ 'lot-01/t.fr.md': file('Du lot'), 'lot-01/t.nl.md': nl, 'lot-01/t (1).nl.md': nl }).gaps).toEqual([]);
  });
  it('is told too when the one kept cannot be read', () => {
    const d = build({ 'lot-01/t.fr.md': article('a:1', 'fr', BROKEN), 'lot-01/t (1).fr.md': file('Copie') });
    expect(d.gaps).toEqual([{ code: 'UNREADABLE', article: 'a:1', detail: {} }, duplicate('lot-01/t.fr.md', 'lot-01/t (1).fr.md')]);
  });
});

describe('projectMarks', () => {
  it('counts marks in files of every language', () => {
    const files = new Map([
      ['lot-01/b.nl.md', article('a:1', 'nl', '{++x++} {--y--}{>>why<<} {++open')],
      ['lot-01/a.fr.md', article('a:1', 'fr', 'clean, \\{++ escaped, {choice#c1: a|b}')],
      ['lot-09/unplaced.en.md', '\uFEFF---\r\nid: z\r\n---\r\n{~~a~>b~~}\r\n'],
      ['lot-01/broken.fr.md', '---\n{==no closing fence'],
      ['lot-01/meta.fr.md', '---\nx-note: "{++in the front matter++}"\n---\n'],
      ['lot-01/title.fr.md', '---\ntitle: "{++in the title++} {--open"\n---\n{++and in the body++}'],
      ['lot-01/yaml.fr.md', '---\ntitle: [\n---\n'],
      ['_history/a/x.fr.md', '{++x++}'],
      ['lot-01/notes.md', '{++x++}'],
      ['lot-01/no-language.md', article('a:2', 'fr', '{++x++}')],
      ['lot-01/deeper/x.fr.md', article('a:3', 'fr', '{++x++}')],
      ['x.fr.md', article('a:4', 'fr', '{++x++}')],
    ]);
    expect(projectMarks(files)).toEqual([
      { rel: 'lot-01/b.nl.md', open: 2, broken: 1 },
      { rel: 'lot-01/broken.fr.md', open: 0, broken: 1 },
      { rel: 'lot-01/title.fr.md', open: 2, broken: 1 },
      { rel: 'lot-09/unplaced.en.md', open: 1, broken: 0 },
    ]);
  });
});
