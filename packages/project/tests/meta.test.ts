// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Front matter: that of a new article (conformance/frontmatter), and changes that touch only their own lines.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ArticleMetaError, readFrontMatter } from 'openspecs-core/meta';
import { ArticleFormatError, assertReadFormat, cutFrontMatter, isReadFormat, relink, setMeta, setNumber, setProjectLot, setTitle, writeFrontMatter } from '../src/meta.ts';
import { readScheme } from '../src/scheme.ts';

const DIR = join(import.meta.dirname, '../../../conformance/frontmatter');
interface Expected { written: string | null; readable: string[] }
const CASES = readdirSync(DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

describe('frontmatter/', () => {
  it.each(CASES)('%s', (name) => {
    const meta = readFrontMatter(readFileSync(join(DIR, name, 'input.md'), 'utf8')) ?? {};
    const want = JSON.parse(readFileSync(join(DIR, name, 'expected.json'), 'utf8')) as Expected;
    if (want.written !== null) expect(writeFrontMatter(meta)).toBe(want.written);
    expect(isReadFormat(meta)).toBe(!want.readable.includes('E-FORMAT'));
  });
});

describe('setMeta', () => {
  const md = '---\r\nid: aa:1\r\ntitle: Porte   # note\r\nx-a: b\r\nproject: P1\r\n---\r\n\r\nTexte.\r\n';
  it('changes the lines of its keys only, and places a new key behind the ones before it', () => {
    expect(setMeta(md, { project_number: '1.10' })).toBe(md.replace('project: P1\r\n', "project: P1\r\nproject_number: '1.10'\r\n"));
    expect(setMeta(md, { lang: 'fr' })).toBe(md.replace('# note\r\n', '# note\r\nlang: fr\r\n'));
    expect(setMeta(md, { spec_format: '1.0' })).toBe(md.replace('id: aa:1', "spec_format: '1.0'\r\nid: aa:1"));
    expect(setMeta(md, { project: null })).toBe(md.replace('project: P1\r\n', ''));
  });
  it('keeps the comments beside and under a value that changes or goes', () => {
    const own = '---\n# top\nid: aa:1\ntitle: "Porte"  # said on site\n# under the title\nproject: P1 # old\n\n# under the project\nx-a:\n- b # one\n---\n';
    expect(setMeta(own, { title: 'Porte' })).toBe(own);
    expect(setMeta(own, { title: 'Fenêtre' })).toBe(own.replace('"Porte"', 'Fenêtre'));
    expect(setMeta(own, { project: null })).toBe(own.replace('project: P1 # old\n', ''));
    expect(setMeta(own, { id: null })).toBe(own.replace('id: aa:1\n', ''));
    expect(setMeta(own, { lang: 'fr' })).toBe(own.replace('# under the title\n', '# under the title\nlang: fr\n'));
    expect(setMeta('---\ntitle:  # none yet\nx-a: "#1"\n---\n', { title: 'Porte', 'x-a': 'b' })).toBe('---\ntitle: Porte  # none yet\nx-a: b\n---\n');
  });
  it('does not touch front matter whose keys do not each stand on a line', () => {
    expect(() => setMeta('---\n{id: aa:1, title: Porte}\n---\n', { title: 'x' })).toThrow(/without rewriting/);
  });
  it('keeps nested values as they are written, also when the key beside them changes or a text takes their place', () => {
    const nested = "---\nid: aa:1\ntitle: Porte\nproject:\n  code: P1 # old\n  list: [1, {a: b}]\nx-a:\n- {b: 1}\n---\n\nTexte.\n";
    expect(setMeta(nested, { title: 'Fenêtre' })).toBe(nested.replace('Porte', 'Fenêtre'));
    expect(setMeta(nested, { lang: 'fr' })).toContain("  code: P1 # old\n  list: [1, {a: b}]\nx-a:\n- {b: 1}\n");
    expect(setMeta(nested, { project: 'P2' })).toBe(nested.replace('project:\n  code: P1 # old\n  list: [1, {a: b}]', 'project: P2'));
  });
  it('does not touch an article that is not in format 1.x', () => {
    expect(() => setMeta("---\nspec_format: '2.0'\n---\n", { title: 'x' })).toThrow(ArticleFormatError);
  });
});

describe('changes of one kind', () => {
  const crlf = (s: string): string => s.replace(/\n/g, '\r\n');
  const TEXT = "---\nid: x:1\ntitle: Pente\nproject: P1\nproject_lot: lot-01\nproject_number: 1.1.2\nproject_status: draft\n---\n\n# Béton\n";

  it('setTitle: only the title, whatever the line ends, quoted where needed', () => {
    const title = 'Formes « é », façade ç, l’isolant';
    expect(setTitle(crlf(TEXT), title)).toBe(crlf(TEXT.replace('Pente', title)));
    for (const [to, written] of [['*Béton: léger', "'*Béton: léger'"], ["l'été", "l'été"], ['31.12', "'31.12'"]] as const) {
      expect(setTitle(TEXT, to)).toBe(TEXT.replace('Pente', written));
    }
    expect(setTitle(TEXT.replace('Pente', "'Formes\n\n  de pente'"), 'Pente')).toBe(TEXT);
  });

  it('setNumber: a number by hand, and back', () => {
    const byHand = setNumber(crlf(TEXT), '1.9', true);
    expect(byHand).toBe(crlf(TEXT.replace('1.1.2\n', "'1.9'\nproject_number_manual: true\n")));
    expect(setNumber(byHand, '1.1.2', false)).toBe(crlf(TEXT));
    expect(setNumber('---\nid: x:1\ntitle: T\n---\n', '2.1.1', false)).toBe('---\nid: x:1\ntitle: T\nproject_number: 2.1.1\n---\n');
  });

  it('setNumber without a word on the hand leaves an explicit false alone', () => {
    const t = TEXT.replace('1.1.2\n', '1.1.2\nproject_number_manual: false\n');
    expect(setNumber(t, '1.1.3', null)).toBe(t.replace('1.1.2', '1.1.3'));
    expect(setNumber(t, '1.1.3', false)).toBe(TEXT.replace('1.1.2', '1.1.3'));
  });

  it('keep a byte order mark', () => expect(setTitle(`\uFEFF${crlf(TEXT)}`, 'U')).toBe(`\uFEFF${crlf(TEXT.replace('Pente', 'U'))}`));

  it('setProjectLot: only where the file names its lot', () => {
    expect(setProjectLot(TEXT, 'lot-02')).toBe(TEXT.replace('lot-01', 'lot-02'));
    const none = TEXT.replace('project_lot: lot-01\n', '');
    expect(setProjectLot(none, 'lot-02')).toBe(none);
  });

  it('refuse an article without front matter', () => expect(() => setTitle('# Titre\n', 'x')).toThrow(ArticleMetaError));

  it('relink: the links go, the keys of the user stay', () => {
    const t = "---\nid: x:1\nproject: P1\nproject_manager: Ann\nbase_id: x:0\ntranslates_lang: nl\nsource_file: a.docx\nx-made: y\n---\n";
    expect(relink(t, { project: 'P2', 'x-made': null })).toBe('---\nid: x:1\nproject: P2\nproject_manager: Ann\n---\n');
  });
});

describe('an article cut and judged', () => {
  it('cutFrontMatter parts it behind the closing fence', () => {
    expect(cutFrontMatter('\uFEFF---  \nid: a\n--- \n\nTexte.\n')).toEqual({ head: '\uFEFF---\nid: a\n---\n', rest: '\nTexte.\n' });
  });
  it('assertReadFormat refuses another version only', () => {
    expect(() => assertReadFormat("---\nspec_format: '2.0'\n---\n")).toThrow(ArticleFormatError);
    for (const t of ["---\nspec_format: '1.3'\n---\n", 'Texte.\n', '---\ntitle: [x\n---\n']) expect(() => assertReadFormat(t)).not.toThrow();
  });
});

describe('readScheme', () => {
  it('reads the aliases, and says when there is more', () => {
    const { codes, more } = readScheme('unit_aliases:\n  mc: m2\n');
    expect([codes.unit('mc'), codes.unit('m2'), more]).toEqual(['m2', 'm2', false]);
    expect(readScheme('profile: be\n').more).toBe(true);
    expect(readScheme('').more).toBe(false);
    expect(readScheme('a: [\n').more).toBe(true);
  });
});
