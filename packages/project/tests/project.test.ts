// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A project of articles in two schemes: numbers, the index of its files and what does not fit, and the changes to its nodes.
import { describe, expect, it } from 'vitest';
import { NotEmpty, NotFound, TooDeep } from '../src/errors.ts';
import { indexArticles, projectWarnings } from '../src/index-articles.ts';
import { setNumber } from '../src/meta.ts';
import { lotArticles } from '../src/nodes.ts';
import { computeNumbers, manualNumbers } from '../src/numbers.ts';
import { addLot, addSection, moveArticle, removeLot, removeNode, renameLot, renameNode } from '../src/ops.ts';
import { parseOutline, writeOutline, type Outline } from '../src/outline.ts';

const IDS = ['demo:1', 'demo:2', 'demo:3', 'acme:30.10', 'acme:30.20'];
const DEMO = `spec_format: '1.0'
code: DEMO
languages:
- fr
- nl
lots:
- key: lot-01
  title:
    fr: Toitures
    nl: Daken
  children:
  - title:
      fr: Toitures plates
      nl: Platte daken
    children:
${IDS.map((id) => `    - article: ${id}\n`).join('')}`;
const article = (id: string, lang = 'fr', mainLang = lang, title = `Titre ${id}`): string =>
  `---\nspec_format: '1.0'\nid: ${id}\nscheme: ${id.split(':')[0]!.toUpperCase()}\ntitle: '${title}'\nlang: ${lang}\nmain_lang: ${mainLang}\nproject: DEMO\nproject_lot: lot-01\nproject_number: 1.1.${IDS.indexOf(id) + 1}\n---\n\n## Description {#scope}\n\nTexte.\n`;
const stem = (id: string): string => id.replace(/[:.]/g, '-');
const FILES = IDS.map((id) => ({ rel: `lot-01/${stem(id)}.fr.md`, text: article(id) }));
const demo = (): Outline => parseOutline(DEMO);

describe('numbers', () => {
  it('are those by position that the files hold', () => {
    const written = new Map([...indexArticles(FILES).byId.values()].map((e) => [e.id, e.number]));
    expect(written.size).toBe(5);
    expect(computeNumbers(demo(), new Map())).toEqual(written);
  });

  it('set by hand: the article keeps it, its neighbours keep their positions', () => {
    const n = computeNumbers(demo(), new Map([['demo:2', '1.9'], ['demo:0', '7']]));
    expect([...n]).toEqual([['demo:1', '1.1.1'], ['demo:2', '1.9'], ['demo:3', '1.1.3'], ['acme:30.10', '1.1.4'], ['acme:30.20', '1.1.5']]);
  });

  it('a listed id without file takes its position', () => {
    const n = computeNumbers(parseOutline(DEMO.replace('- article: demo:2\n', '- article: demo:2\n    - article: demo:9\n')), new Map());
    expect([n.get('demo:9'), n.get('demo:3')]).toEqual(['1.1.3', '1.1.4']);
  });

  it('set by hand are read from the index, from any language file, the main one first', () => {
    const files = FILES.map((f) => (f.rel.includes('demo-2') ? { ...f, text: setNumber(f.text, '1.9', true) } : f));
    expect(manualNumbers(indexArticles(files))).toEqual(new Map([['demo:2', '1.9']]));
    const nl = { rel: 'lot-01/demo-1.nl.md', text: setNumber(article('demo:1', 'nl', 'fr'), '1.8', true) };
    expect(manualNumbers(indexArticles([...FILES, nl]))).toEqual(new Map([['demo:1', '1.8']]));
    const both = [...FILES.filter((f) => !f.rel.includes('demo-1')), nl, { rel: 'lot-01/demo-1.fr.md', text: setNumber(article('demo:1'), '1.7', true) }];
    expect(manualNumbers(indexArticles(both))).toEqual(new Map([['demo:1', '1.7']]));
  });
});

describe('the index of the article files', () => {
  it('holds one main file per article, titles, folder and front matter', () => {
    const index = indexArticles(FILES);
    expect(index.byId.get('demo:3')).toMatchObject({
      lotKey: 'lot-01', mainRel: 'lot-01/demo-3.fr.md', number: '1.1.3', numberManual: false, title: { fr: 'Titre demo:3' }, meta: { scheme: 'DEMO' },
    });
    expect(projectWarnings(demo(), index)).toEqual([]);
  });

  it('pairs language files by id and keeps the main one', () => {
    const e = indexArticles([...FILES, { rel: 'lot-01/demo-3.de.md', text: article('demo:3', 'de', 'fr', 'Gefälle') }]).byId.get('demo:3')!;
    expect(e.files.map((f) => f.lang)).toEqual(['de', 'fr']);
    expect([e.mainRel, e.meta.lang, e.title.de]).toEqual(['lot-01/demo-3.fr.md', 'fr', 'Gefälle']);
  });

  it('warns and never throws', () => {
    const files = [
      ...FILES.filter((f) => !/30-20|demo-1\./.test(f.rel)),
      { rel: 'lot-01/demo-1.fr.md', text: article('demo:1').replace("'1.0'", "'2.0'") },
      { rel: 'lot-01/acme-30-20.nl.md', text: article('acme:30.20', 'nl', 'fr') },
      { rel: 'lot-01/x.fr.md', text: article('demo:42') },
      { rel: 'lot-01/broken.fr.md', text: '---\ntitle: [x\n---\n' },
      { rel: 'lot-01/noid.fr.md', text: '# no front matter\n' },
      { rel: 'lot-01/demo-3 - Copie.fr.md', text: article('demo:3') },
      { rel: '_history/demo-3/1.fr.md', text: article('demo:7') },
      { rel: 'lot-01/notes.txt', text: 'x' },
    ];
    const o = parseOutline(DEMO.replace('- article: demo:2\n', '- article: demo:2\n    - article: demo:9\n'));
    const found = projectWarnings(o, indexArticles(files));
    expect(found).toHaveLength(7);
    expect(found).toEqual(expect.arrayContaining([
      { kind: 'missing-file', id: 'demo:9' },
      { kind: 'unlisted-file', rel: 'lot-01/x.fr.md' },
      { kind: 'no-main', id: 'acme:30.20' },
      { kind: 'format-file', rel: 'lot-01/demo-1.fr.md' },
      expect.objectContaining({ kind: 'unreadable-file', rel: 'lot-01/broken.fr.md' }),
      { kind: 'no-id-file', rel: 'lot-01/noid.fr.md' },
      { kind: 'duplicate-file', id: 'demo:3', rel: 'lot-01/demo-3 - Copie.fr.md', kept: 'lot-01/demo-3.fr.md' },
    ]));
  });
});

describe('changes to the nodes', () => {
  const two = (): Outline => ({ ...demo(), lots: [demo().lots[0]!, { key: 'lot-03', title: { fr: 'Trois' }, children: [] }] });

  it('addLot takes the next free key', () => {
    const { project, key } = addLot(two(), { fr: 'Quatre' });
    expect(key).toBe('lot-04');
    expect(project.lots.map((l) => l.key)).toEqual(['lot-01', 'lot-03', 'lot-04']);
    expect(addLot({ lots: [] }, { fr: 'Un' }).key).toBe('lot-01');
    expect(addLot({ lots: [{ key: 'Lot-01', title: {}, children: [] }] }, { fr: 'Deux' }).key).toBe('lot-02');
  });

  it('renames lots, removes one with its article ids', () => {
    const p = two();
    expect(renameLot(p, 'lot-03', { fr: 'Drie' }).lots[1]!.title).toEqual({ fr: 'Drie' });
    const { project, articleIds } = removeLot(p, 'lot-01');
    expect(project.lots.map((l) => l.key)).toEqual(['lot-03']);
    expect(articleIds).toEqual(IDS);
    expect(p.lots).toHaveLength(2);
    expect(() => removeLot(p, 'lot-09')).toThrow(NotFound);
  });

  it('adds, renames and removes sections; a section with text or children is not removed', () => {
    let p = addSection(two(), { lot: 'lot-01', path: [] }, { fr: 'Deux' });
    p = renameNode(p, { lot: 'lot-01', path: [1] }, { fr: 'Second' });
    expect(p.lots[0]!.children.map((h) => h.title?.fr)).toEqual(['Toitures plates', 'Second']);
    expect(() => removeNode(p, { lot: 'lot-01', path: [0] })).toThrow(NotEmpty);
    expect(() => removeNode(p, { lot: 'lot-01', path: [0, 0] })).toThrow(NotEmpty);
    expect(removeNode(p, { lot: 'lot-01', path: [1] }).lots[0]!.children).toHaveLength(1);
    expect(() => renameNode(p, { lot: 'lot-01', path: [5] }, { fr: 'x' })).toThrow(NotFound);
  });

  it('a section goes at most 8 levels deep', () => {
    let p = two();
    for (let d = 0; d < 7; d += 1) p = addSection(p, { lot: 'lot-03', path: Array(d).fill(0) }, { fr: `L${d + 2}` });
    expect(writeOutline(p).match(/fr: L8/g)).toHaveLength(1);
    expect(() => addSection(p, { lot: 'lot-03', path: Array(7).fill(0) }, { fr: 'L9' })).toThrow(TooDeep);
  });

  it('moves an article within and across sections, a section moving with what it holds', () => {
    let p = addSection(two(), { lot: 'lot-03', path: [] }, { fr: 'H' });
    p = moveArticle(p, 'demo:3', { lot: 'lot-01', path: [0] }, 0);
    expect(lotArticles(p.lots[0]!).slice(0, 2)).toEqual(['demo:3', 'demo:1']);
    p = moveArticle(p, 'demo:3', { lot: 'lot-03', path: [0] }, 0);
    expect(lotArticles(p.lots[1]!)).toEqual(['demo:3']);
    expect(lotArticles(p.lots[0]!)).not.toContain('demo:3');
    expect(computeNumbers(p, new Map()).get('demo:3')).toBe('2.1.1');
    expect(() => moveArticle(p, 'demo:0', { lot: 'lot-01', path: [] }, 0)).toThrow(NotFound);
    expect(() => moveArticle(p, 'demo:3', { lot: 'lot-01', path: [3] }, 0)).toThrow(NotFound);
    // an article with nodes under it moves whole; it cannot move into itself
    p = moveArticle(p, 'demo:2', { lot: 'lot-03', path: [0, 0] }, 0);
    expect(p.lots[1]!.children[0]!.children[0]!.children[0]!.article).toBe('demo:2');
    p = moveArticle(p, 'demo:3', { lot: 'lot-01', path: [] }, 9);
    expect(p.lots[0]!.children.at(-1)!.children[0]!.article).toBe('demo:2');
    expect(() => moveArticle(p, 'demo:3', { lot: 'lot-01', path: [1, 0] }, 0)).toThrow(NotFound);
  });

  it('gives back the type that it was given, with its other fields', () => {
    const p = addSection({ ...two(), status: 'review' as const }, { lot: 'lot-03', path: [] }, { fr: 'H' });
    expect(p.status).toBe('review');
    expect(p.format).toEqual(two().format);
  });
});
