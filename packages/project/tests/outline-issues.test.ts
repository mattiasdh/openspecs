// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect, it } from 'vitest';
import { indexArticles } from '../src/index-articles.ts';
import { outlineIssues } from '../src/outline-issues.ts';
import { parseOutline } from '../src/outline.ts';

it('outlineIssues: what does not fit between an outline and its files, each with a code and its file', () => {
  const p = parseOutline("spec_format: '1.0'\ncode: P\nlanguages: [fr]\nlots:\n- key: a\n  title: {fr: A}\n  children:\n  - article: z:1\n  - article: z:2\n  - article: z:3\n");
  const file = (rel: string, front: string) => ({ rel, text: `---\n${front}\n---\n\nTexte.\n` });
  const index = indexArticles([
    file('a/1.fr.md', 'id: z:1\nlang: fr\nmain_lang: fr'), file('a/1 copy.fr.md', 'id: z:1\nlang: fr\nmain_lang: fr'),
    file('a/2.nl.md', 'id: z:2\nlang: nl\nmain_lang: fr'), file('a/4.fr.md', 'id: z:4\nlang: fr\nmain_lang: fr\nspec_format: "2.0"'),
    file('a/5.fr.md', 'lang: fr'), file('a/6.fr.md', 'id: [')]);
  expect(outlineIssues(p, index).map((i) => [i.code, i.file, i.article])).toEqual([
    ['E-ARTICLE-MISSING', 'a/2.nl.md', 'z:2'], ['E-ARTICLE-MISSING', '_project.yaml', 'z:3'], ['W-ARTICLE-UNLISTED', 'a/4.fr.md', 'z:4'],
    ['E-FORMAT', 'a/4.fr.md', undefined], ['E-FRONT', 'a/5.fr.md', undefined], ['E-FRONT', 'a/6.fr.md', undefined], ['W-ARTICLE-DUPLICATE', 'a/1 copy.fr.md', 'z:1'],
  ]);
  const named = (...names: string[]) => outlineIssues(p, indexArticles(names.map((n) => file(n, 'id: z:1\nlang: fr\nmain_lang: fr')))).filter((i) => i.code === 'W-ARTICLE-FILE').map((i) => i.file);
  expect(named('a/1.fr.md', "a/1.fr (Marie's conflicted copy 2026-12-30).md", 'a/2.md', 'a/3.FR.md', 'a/4.fr.MD', 'a/README.md', 'a/_x.md', 'a/.x.md', 'a/x.txt', '_media/x.md', 'a/b/x.md', 'x.md'))
    .toEqual(["a/1.fr (Marie's conflicted copy 2026-12-30).md", 'a/2.md', 'a/3.FR.md', 'a/4.fr.MD'].sort((x, y) => x.length - y.length || (x < y ? -1 : 1)));
  for (const i of outlineIssues(p, index)) expect(i.message).not.toContain('\n');
});
