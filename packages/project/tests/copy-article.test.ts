// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { describe, expect, it } from 'vitest';
import {
  addReferences, appendArticle, articleCopy, citedReferences, imageName, imagePath, linksLeft, projectFileName, ReferencesError, relinkImages,
} from '../src/copy-article.ts';
import { parseOutline, writeOutline } from '../src/outline.ts';

const LIBRARY = `---
spec_format: "1.0"
id: "demo:1"   # its id
scheme: DEMO
edition: "2.0"
code: "1.10"
title: Dalle
lang: fr
main_lang: fr
project: OLD
base_id: other
project_architect: Ann
x-own: {b: 1, a: [007]}
---

Selon {ref#EN-1} et \`{ref#NO}\`. ^b1
`;

describe('articleCopy', () => {
  it('links the copy to its base and its project, and leaves every other key as it is written', () => {
    expect(articleCopy(LIBRARY.replace(/\n/g, '\r\n'), { project: 'P1', lot: 'lot-01', commit: 'abc' })).toBe(`---
spec_format: "1.0"
id: "demo:1"   # its id
scheme: DEMO
edition: "2.0"
code: "1.10"
title: Dalle
lang: fr
main_lang: fr
project: P1
project_lot: lot-01
project_number: ''
project_status: draft
base_scheme: DEMO
base_edition: '2.0'
base_code: '1.10'
base_id: demo:1
base_commit: abc
project_architect: Ann
x-own: {b: 1, a: [007]}
---

Selon {ref#EN-1} et \`{ref#NO}\`. ^b1
`);
  });

  it('writes front matter anew whose keys do not each stand on a line', () => {
    const copy = articleCopy("---\n{id: 'demo:1', scheme: DEMO, code: 'A', x-own: [1]}\n---\n\nTexte.\n", { project: 'P1', lot: 'l', commit: '' });
    expect(copy).toContain('base_id: demo:1\n');
    expect(copy).toContain("x-own:\n- '1'\n");
    expect(copy.endsWith('---\n\nTexte.\n')).toBe(true);
  });

  it('reads no nested value as text, and keeps it', () => {
    const copy = articleCopy('---\nid: demo:1\nscheme: {a: b}\ncode: [[x]]\nspec_format: \'1.0\'\nmeasure: {unit: m2}\n---\n', { project: 'P1', lot: 'l', commit: '' });
    expect(copy).toContain("base_scheme: ''\nbase_edition: ''\nbase_code: ''\n");
    expect(copy).toContain('scheme: {a: b}\ncode: [[x]]\n');
    expect(copy).toContain('measure: {unit: m2}\n');
    expect(() => articleCopy('---\nid: {a: b}\n---\n', { project: 'P1', lot: 'l', commit: '' })).toThrow("no 'id'");
  });

  it('refuses a text without front matter, without id, or in another format', () => {
    const to = { project: 'P1', lot: 'l', commit: '' };
    expect(() => articleCopy('Texte.\n', to)).toThrow('no front matter');
    expect(() => articleCopy('---\ncode: a\n---\n', to)).toThrow("no 'id'");
    expect(() => articleCopy("---\nid: a\nspec_format: '2.0'\n---\n", to)).toThrow('format 1.x');
  });
});

it('projectFileName: the scheme goes before the name, once', () => {
  expect(projectFileName('26-41.fr.md', 'DEMO')).toBe('demo-26-41.fr.md');
  expect(projectFileName('demo-26-41.fr.md', 'DEMO')).toBe('demo-26-41.fr.md');
  expect(projectFileName('26-41.fr.md', 'My Scheme!')).toBe('my-scheme-26-41.fr.md');
  expect(projectFileName('26-41.fr.md', '')).toBe('26-41.fr.md');
});

describe('references', () => {
  it('finds the cited ones, not those in code', () => {
    expect(citedReferences(LIBRARY)).toEqual(['EN-1']);
  });

  it('adds what the project lacks and keeps what it has', () => {
    const own = 'Z: {code: Z}   # ours\nB: {code: own, edition: 1.10}\nY: 0010\n';
    const { text, issues } = addReferences(own, "A: {code: '1.10', title: t}\nB: {code: theirs}\n", ['B', 'A', 'C']);
    expect(text).toBe(`${own}A:\n  code: '1.10'\n  title: t\n`);
    expect(issues.map((i) => [i.code, i.level, i.reference])).toEqual([['W-REF-CONFLICT', 'warning', 'B'], ['W-REF-NOTFOUND', 'warning', 'C']]);
  });

  it('leaves the text that is there byte for byte, however it is written', () => {
    const add = (own: string | null, library = 'A: {code: 1.10, no: 0010}\n') => addReferences(own, library, ['A']).text;
    const entry = "A:\n  code: '1.10'\n  'no': '0010'\n";
    expect(add(null)).toBe(entry);
    expect(add('')).toBe(entry);
    expect(add('# only a comment')).toBe(`# only a comment\n${entry}`);
    expect(add('\uFEFFZ: 1.10 # x\r\n\r\n# end')).toBe(`\uFEFFZ: 1.10 # x\r\n\r\n# end\r\n${entry.replaceAll('\n', '\r\n')}`);
    expect(add('  Z: 1\n  Y:\n    code: 1\n')).toBe(`  Z: 1\n  Y:\n    code: 1\n${entry.replace(/^(?=.)/gm, '  ')}`);
    expect(add('{Z: {code: 1.10}} # x\n')).toBe('{Z: {code: 1.10}, "A": {"code":"1.10","no":"0010"}} # x\n');
    expect(add('{}')).toBe('{"A": {"code":"1.10","no":"0010"}}');
    expect(add('Z: 1\n...\n# after\n')).toBe(`Z: 1\n${entry}...\n# after\n`);
    expect(add('---\nZ: |\n  a\n\n')).toBe(`---\nZ: |\n  a\n\n${entry}`);
  });

  it('reads a number as it is written when it compares', () => {
    expect(addReferences("A: {edition: '1.10'}\n", 'A: {edition: 1.10}\n', ['A']).issues).toEqual([]);
    expect(addReferences('A: {edition: 1.1}\n', 'A: {edition: 1.10}\n', ['A']).issues).toHaveLength(1);
  });

  it('changes nothing without something new; a file that is no mapping is not overwritten', () => {
    expect(addReferences('A: {code: x}\n', 'A: {code: x}\n', ['A'])).toEqual({ text: null, issues: [] });
    expect(addReferences(null, null, [])).toEqual({ text: null, issues: [] });
    expect(() => addReferences('- a\n', 'A: {code: x}\n', ['A'])).toThrow(ReferencesError);
    expect(() => addReferences(null, 'A: {code\n', ['A'])).toThrow(ReferencesError);
  });
});

describe('images', () => {
  it('finds the file of a link within its source', () => {
    expect(imagePath('31/a', '../img/x%20y.png')).toBe('31/img/x y.png');
    expect(imagePath('', '<img/x y.png>')).toBe('img/x y.png');
    expect(imagePath('31', '../../x.png')).toBeNull();
    expect(imagePath('31', '/x.png')).toBeNull();
    expect(imagePath('31', 'C:/x.png')).toBeNull();
    expect(imagePath('31', 'https://example.org/x.png')).toBeUndefined();
  });

  it('gives a name that a link takes as it is', () => {
    expect(imageName('Détail (1).PNG')).toBe('Detail-1.png');
    expect(imageName('x.png', 3)).toBe('x-3.png');
    expect(imageName('x.exe')).toBeNull();
    expect(imageName('png')).toBeNull();
  });

  it('puts other links in their place, those of Obsidian too', () => {
    const text = '![a](img/a.png) ![[b.png|300]] [c](img/a.png) ![[note]] ![d](d.png "t")';
    expect(relinkImages(text, (link) => (link === 'd.png' ? link : `../_media/${link.split('/').pop()}`)))
      .toBe('![a](../_media/a.png) ![[../_media/b.png|300]] [c](img/a.png) ![[note]] ![d](d.png "t")');
  });

  it('leaves code, comments, what is escaped and front matter as they are', () => {
    const text = '---\nid: a\ntitle: "![x](x.png)"\n---\n\n![x](x.png) in `![x](x.png)`, \\![x](x.png)\n\n    ![x](x.png)\n\n```\n![x](x.png)\n```\n\n%% ![x](x.png) %%\n\n| ![[x.png\\|30]] |\n| --- |\n';
    const moved = text.replace('\n![x](x.png) in', '\n![x](Y) in').replace('| ![[x.png', '| ![[Y');
    const crlf = (s: string): string => s.replaceAll('\n', '\r\n');
    expect(relinkImages(text, () => 'Y')).toBe(moved);
    expect(relinkImages(crlf(text), () => 'Y')).toBe(crlf(moved));
  });

  it('linksLeft: the local files in a form that is not rewritten, each once', () => {
    const text = `---
x-a: "[t](no.pdf)"
---

<img alt="b" src="b.png"/> ![r][Ref] [note](<doc/a b.pdf> "t") [c](c.pdf) [c](c.pdf) [![i](i.png)](big.png)

[ref]: d.png "title"
[web]: https://example.org/x.png
[unused]: e.png

<p><img src='f.png'></p>

[w](https://example.org) [m](mailto:a@b.be) [a](#b1) [web][] \`[t](no.pdf)\` \`<img src="no.png">\` [1](voir plus loin) [up](../up.pdf) {ref#EN-1}
`;
    expect(linksLeft(text)).toEqual(['b.png', '<doc/a b.pdf>', 'c.pdf', 'big.png', 'd.png', 'f.png', '../up.pdf']);
  });
});

it('appendArticle: at the end of the lot, which is made when it is not there; unknown keys stay', () => {
  const p = parseOutline("spec_format: '1.0'\nx-top: 1\ncode: P1\nlanguages: [fr]\nlots:\n- key: a\n  title: {fr: A}\n  x-own: [1]\n  children:\n  - article: z:1\n");
  const text = writeOutline(appendArticle(appendArticle(p, 'a', 'z:2', 'fr'), 'b', 'z:3', 'fr'));
  expect(text).toBe("spec_format: '1.0'\nx-top: 1\ncode: P1\nlanguages:\n- fr\nlots:\n- key: a\n  title:\n    fr: A\n  x-own:\n  - 1\n  children:\n  - article: z:1\n  - article: z:2\n- key: b\n  title:\n    fr: b\n  children:\n  - article: z:3\n");
});
