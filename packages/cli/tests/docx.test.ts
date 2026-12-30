// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Articles and projects as Word, by the built program.
import { existsSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { ARTICLE, dir, edit, file, OUTLINE, project, run as openspecs } from './program.ts';

const TEMPLATE = join(import.meta.dirname, '..', '..', 'export', 'templates', 'Neutral.docx');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const run = (...args: string[]) => openspecs('docx', ...args);

const article = (path: string, code: string, title: string, body = 'Texte.', meta = '') =>
  file(path, `---\nspec_format: '1.0'\nid: a:${code}\ncode: '${code}'\ntitle: ${title}\n${meta}---\n\n## Description {#scope}\n\n${body}\n`);
const paragraphs = (path: string) => [...strFromU8(unzipSync(readFileSync(join(dir, path)))['word/document.xml']!).matchAll(/<w:p[ >].*?<\/w:p>/gs)]
  .map(([p]) => ({ style: /<w:pStyle w:val="([^"]*)"/.exec(p)?.[1], text: [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)/g)].map((m) => m[1]).join('') }));
const headings = (path: string) => paragraphs(path).filter((p) => /^Heading/.test(p.style ?? '') && p.text !== 'Description').map((p) => [p.style, p.text]);

describe('docx, for articles', () => {
  it('reads a folder with its subfolders: natural order of codes, levels by parent, images, references', () => {
    article('lib/b/31-10.fr.md', '31.10', 'Dix', 'Voir {ref#K}.', "parent: '31'\n");
    article('lib/a/31-9.fr.md', '31.9', 'Neuf', '![Coupe](../media/c.png)', "parent: '31'\n");
    article('lib/31.md', '31', 'Toits', 'Texte.', "parent: '3'\n");
    article('lib/a/31-9-1.fr.md', '31.9.1', 'Sous', 'Texte.', "parent: '31.9'\n");
    article('lib/31-9.nl.md', '31.9', 'Negen', 'Tekst.', 'lang: nl\n');
    article('lib/_history/31.fr.md', '31', 'Ancien');
    file('lib/README.md', '# No front matter\n');
    file('lib/media/c.png', PNG);
    file('lib/_references.yaml', 'K:\n  code: NBN EN 1\n  title: x\n');
    const r = run('lib', '-o', 'out.docx', '--title', 'École', '--code', 'P1');
    expect([r.status, r.stderr]).toEqual([0, 'skipped, in nl: 31-9.nl.md\nskipped, no front matter: README.md\n']);
    expect(r.stdout).toBe('out.docx written, 0 gaps\n');
    expect(headings('out.docx')).toEqual([['Heading1', '31 Toits'], ['Heading2', '31.9 Neuf'], ['Heading3', '31.9.1 Sous'], ['Heading2', '31.10 Dix']]);
    expect(paragraphs('out.docx').map((p) => p.text)).toEqual(expect.arrayContaining(['Voir NBN EN 1.', 'École', 'P1']));
    expect(Object.keys(unzipSync(readFileSync(join(dir, 'out.docx')))).filter((p) => /^word\/media\/.*\.png$/.test(p))).toHaveLength(1);
  });

  it('takes the language of --lang, and files given by name', () => {
    article('31.fr.md', '31', 'Toits');
    article('31.nl.md', '31', 'Daken', 'Tekst.', 'lang: nl\n');
    article('32.nl.md', '32', 'Gevels', 'Tekst.', 'lang: nl\n');
    expect(run('32.nl.md', '31.nl.md', '31.fr.md', '--lang', 'nl', '-o', 'nl.docx').status).toBe(0);
    expect(headings('nl.docx')).toEqual([['Heading1', '31 Daken'], ['Heading1', '32 Gevels']]);
  });

  it('prints the gaps and still writes', () => {
    article('lib/31.fr.md', '31', 'Toits', '{fill#f1: épaisseur}\n\n![x](../out.png)\n\n![y](none.png)');
    file('out.png', PNG);
    const r = run('lib', '-o', 'out.docx');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('gap UNDECIDED a:31 rubric="scope" kind="fill" id="f1"');
    expect(r.stdout).toContain('gap FIGURE_MISSING a:31 src="../out.png"');
    expect(r.stdout).toContain('gap FIGURE_MISSING a:31 src="none.png" reason="missing"');
  });

  it.skipIf(process.platform === 'win32')('does not follow a link out of the folder', () => {
    article('lib/31.fr.md', '31', 'Toits', '![x](in.png)');
    file('secret.png', PNG);
    symlinkSync(join(dir, 'secret.png'), join(dir, 'lib', 'in.png'));
    const r = run('lib', '-o', 'out.docx');
    expect([r.status, r.stdout]).toEqual([0, 'gap FIGURE_MISSING a:31 src="in.png" reason="outside"\nout.docx written, 1 gaps\n']);
  });

  it('applies the unit and nature aliases of _scheme.yaml, and says that own labels are not used', () => {
    article('lib/31.fr.md', '31', 'Toits', '{measure#m1: net | unit=Stk | nature=EHP}');
    file('lib/_scheme.yaml', 'scheme: X\nunit_aliases: {Stk: st}\nnature_aliases: {EHP: QP}\nunits:\n  m2: {fr: m², nl: m²}\n');
    const r = run('lib', '-o', 'out.docx');
    expect([r.status, r.stderr]).toEqual([0, '']);
    const text = paragraphs('out.docx').map((p) => p.text).join(' ');
    expect(text).toContain('Unité de mesure : p');
    expect(text).toContain('Nature du marché : QP');

    file('lib/_scheme.yaml', 'units:\n  Stk: {fr: paquet}\nnatures:\n  QF: {fr: Forfait}\n');
    const own = run('lib', '-o', 'out.docx');
    expect([own.status, own.stderr]).toEqual([0, expect.stringContaining('_scheme.yaml: own labels of units and natures are not used: Stk, QF\n')]);
  });

  it('follows the order of _scheme.yaml for the top level, code order below it and without it', () => {
    article('lib/0.fr.md', '0', 'Zéro');
    article('lib/00.fr.md', '00', 'Double', 'Texte.', "parent: '0'\n");
    article('lib/A.fr.md', 'A', 'Lettre');
    article('lib/A1.fr.md', 'A1', 'Sous', 'Texte.', 'parent: A\n');
    const codes = () => {
      const r = run('lib', '-o', 'out.docx');
      expect([r.status, r.stderr]).toEqual([0, '']);
      return headings('out.docx').map(([, text]) => text!.split(' ')[0]);
    };
    expect(codes()).toEqual(['0', '00', 'A', 'A1']);
    file('lib/_scheme.yaml', "scheme: X\norder: [A, '0']\n");
    expect(codes()).toEqual(['A', 'A1', '0', '00']);
    file('lib/_scheme.yaml', 'order: [A, 0]\n');
    expect(codes()).toEqual(['A', 'A1', '0', '00']);
  });

  it('ranks an article by the top of its parent chain, also a parent that is not in the folder', () => {
    article('lib/1.fr.md', '1', 'Un');
    // the code does not say where the article stands: its parents do
    article('lib/10.fr.md', '10', 'Profond', 'Texte.', "parent: A1\n");
    article('lib/A1.fr.md', 'A1', 'Chapitre', 'Texte.', 'parent: A\n');
    article('lib/99.fr.md', '99', 'Sans code parent');
    file('lib/_scheme.yaml', 'order: [A]\n');
    expect(run('lib', '-o', 'out.docx').status).toBe(0);
    expect(headings('out.docx').map(([, text]) => text)).toEqual(['10 Profond', 'A1 Chapitre', '1 Un', '99 Sans code parent']);
  });

  it('refuses an order that is no list of different codes', () => {
    article('lib/31.fr.md', '31', 'Toits');
    for (const order of ['A', '', '[A, A]', "[1, '1']", '[[A]]', '{A: 1}']) {
      file('lib/_scheme.yaml', `order: ${order}\n`);
      const r = run('lib', '-o', 'out.docx');
      expect([r.status, r.stderr], order).toEqual([2, expect.stringContaining('_scheme.yaml: order is not a list of different codes')]);
    }
    expect(existsSync(join(dir, 'out.docx'))).toBe(false);
  });

  it('lists the articles that have no file in --lang, and counts them as gaps', () => {
    article('lib/31.fr.md', '31', 'Toits', 'Texte.', 'lang: fr\n');
    article('lib/31.nl.md', '31', 'Daken', 'Tekst.', 'lang: nl\n');
    article('lib/32.nl.md', '32', 'Gevels', 'Tekst.', 'lang: nl\n');
    const r = run('lib', '-o', 'out.docx');
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('skipped, in nl: 31.nl.md\nskipped, in nl: 32.nl.md\n');
    expect(r.stdout).toBe('gap LANG_MISSING a:32 code="32" lang="fr"\nout.docx written, 1 gaps\n');
  });

  it('refuses an output that is no .docx or that is an input or the template', () => {
    article('lib/31.fr.md', '31', 'Toits');
    const source = readFileSync(join(dir, 'lib/31.fr.md'), 'utf8');
    const neutral = readFileSync(TEMPLATE);
    file('t.docx', neutral);
    for (const args of [['lib', '-o', 'lib/31.fr.md'], ['lib', '-o', 'out.doc'], ['lib', '-o', 't.docx', '--template', 't.docx'], ['lib', '-o', './lib/../t.docx', '--template', 't.docx']]) {
      const r = run(...args);
      expect([r.status, r.stderr], args.join(' ')).toEqual([2, expect.stringContaining('will not write')]);
    }
    if (process.platform !== 'win32') {
      symlinkSync(join(dir, 'lib/31.fr.md'), join(dir, 'link.docx'));
      expect(run('lib', '-o', 'link.docx').status).toBe(2);
    }
    expect(readFileSync(join(dir, 'lib/31.fr.md'), 'utf8')).toBe(source);
    expect(readFileSync(join(dir, 't.docx')).equals(neutral)).toBe(true);
    expect(run('lib', '-o', 'OUT.DOCX').status).toBe(0);
  });

  it('prints only the first of two files with one id, and says so', () => {
    article('lib/a.fr.md', '31', 'Toits');
    article('lib/b.fr.md', '31', 'Copie');
    const r = run('lib', '-o', 'out.docx');
    expect([r.status, r.stderr]).toEqual([0, 'skipped, same id a:31 as a.fr.md: b.fr.md\n']);
    expect(headings('out.docx')).toEqual([['Heading1', '31 Toits']]);
  });

  it('reads the language of a file name: known ones and that of the front matter, which wins', () => {
    article('lib/31.FR-be.md', '31', 'Toits');
    article('lib/32.en.md', '32', 'Murs', 'Texte.', 'lang: fr-BE\n');
    article('lib/33.nl.md', '33', 'Sols', 'Texte.', 'lang: FR\n');
    article('lib/34.abc.md', '34', 'Sans langue');
    article('lib/35.de.md', '35', 'Dach', 'Text.', 'lang: de\n');
    const r = run('lib', '-o', 'out.docx', '--lang', 'FR');
    expect(r.status).toBe(0);
    expect(r.stderr).toBe([
      'name says en, front matter fr-BE, which is taken: 32.en.md',
      'name says nl, front matter FR, which is taken: 33.nl.md',
      'skipped, in de: 35.de.md',
      '',
    ].join('\n'));
    expect(r.stdout).toContain('gap LANG_MISSING a:35 code="35" lang="fr"\n');
    expect(headings('out.docx').map(([, t]) => t)).toEqual(['31 Toits', '32 Murs', '33 Sols', '34 Sans langue']);
  });

  it.skipIf(process.platform === 'win32')('does not take an article through a link that leads out of the folder', () => {
    article('lib/31.fr.md', '31', 'Toits');
    article('secret.fr.md', '32', 'Secret');
    symlinkSync(join(dir, 'secret.fr.md'), join(dir, 'lib', '32.fr.md'));
    symlinkSync(join(dir, 'gone.md'), join(dir, 'lib', '33.fr.md'));
    const r = run('lib', '-o', 'out.docx');
    expect([r.status, r.stderr]).toEqual([0, 'skipped, leads outside the folder: 32.fr.md\nskipped, missing: 33.fr.md\n']);
    expect(headings('out.docx')).toEqual([['Heading1', '31 Toits']]);
  });

  it('prints the members of a parent cycle at level 1, and says so', () => {
    article('lib/31.fr.md', '31', 'A', 'Texte.', "parent: '32'\n");
    article('lib/32.fr.md', '32', 'B', 'Texte.', "parent: '31'\n");
    article('lib/33.fr.md', '33', 'C', 'Texte.', "parent: '32'\n");
    article('lib/34.fr.md', '34', 'D', 'Texte.', "parent: '34'\n");
    const r = run('lib', '-o', 'out.docx');
    expect([r.status, r.stderr]).toEqual([0, 'parent cycle, printed at level 1: 31, 32, 34\n']);
    expect(headings('out.docx').map(([style]) => style)).toEqual(['Heading1', 'Heading1', 'Heading2', 'Heading1']);
  });

  it('ends on a parent cycle with an order, and prints every article', () => {
    article('lib/31.fr.md', '31', 'A', 'Texte.', "parent: '32'\n");
    article('lib/32.fr.md', '32', 'B', 'Texte.', "parent: '31'\n");
    article('lib/33.fr.md', '33', 'C', 'Texte.', "parent: '32'\n");
    article('lib/34.fr.md', '34', 'D', 'Texte.', "parent: '34'\n");
    file('lib/_scheme.yaml', "order: ['34', '32']\n");
    const r = run('lib', '-o', 'out.docx');
    expect([r.status, r.stderr]).toEqual([0, 'parent cycle, printed at level 1: 34, 32, 31\n']);
    expect(headings('out.docx').map(([, text]) => text)).toEqual(['34 D', '32 B', '33 C', '31 A']);
  });

  it('takes of two articles with one code the first by path, for the order and for the levels', () => {
    article('lib/A.fr.md', 'A', 'Lettre');
    const twin = (path: string, id: string, meta: string) =>
      file(path, `---\nspec_format: '1.0'\nid: ${id}\ncode: '1'\ntitle: ${id}\n${meta}---\n\n## Description {#scope}\n\nTexte.\n`);
    twin('lib/a.fr.md', 'first', 'parent: A\n');
    twin('lib/b.fr.md', 'second', '');
    article('lib/c.fr.md', '2', 'Sous', 'Texte.', "parent: '1'\n");
    const printed = (order: string) => {
      file('lib/_scheme.yaml', `order: ${order}\n`);
      expect(run('lib', '-o', 'out.docx').status).toBe(0);
      return headings('out.docx').map(([style, text]) => `${style!.at(-1)} ${text}`);
    };
    expect(printed('[A]')).toEqual(['2 1 first', '3 2 Sous', '1 A Lettre', '1 1 second']);
    expect(printed("['1']")).toEqual(['1 1 second', '2 1 first', '3 2 Sous', '1 A Lettre']);
  });

  it('writes nothing and exits 2: no article, open marks, a file that is no template, a path that is not there', () => {
    article('lib/31.fr.md', '31', 'Toits', 'Le {++béton++}.');
    article('nl/31.nl.md', '31', 'Daken', 'Tekst.', 'lang: nl\n');
    file('bad.docx', 'no zip');
    for (const [args, message] of [
      [['lib', '-o', 'out.docx'], '1 mark to review in 1 file: 31.fr.md; resolve them first (openspecs marks lib)'],
      [['nl', '-o', 'out.docx'], 'no article in fr; there are articles in nl (--lang)'],
      [['nl', '-o', 'out.docx', '--lang', 'nl', '--template', 'bad.docx'], 'the template cannot be used: NOT_WORD'],
      [['none', '-o', 'out.docx'], 'none: file or folder does not exist'],
      [['lib'], 'give the file to write with -o'],
      [['lib', '--nope'], "Unknown option '--nope'"],
    ] as const) {
      const r = run(...args);
      expect([r.status, r.stderr], args.join(' ')).toEqual([2, expect.stringMatching(/^(?:skipped[^\n]*\n)*error: [^\n]*\n$/)]);
      expect(r.stderr).toContain(message);
    }
    expect(existsSync(join(dir, 'out.docx'))).toBe(false);
  });

  it('writes the file and exits 1 when an article cannot be read', () => {
    article('lib/31.fr.md', '31', 'Toits', ':::variant#v1\n\nTexte.');
    const r = run('lib', '-o', 'out.docx');
    expect([r.status, r.stdout]).toEqual([1, 'gap UNREADABLE a:31\nout.docx written, 1 gaps\n']);
  });
});

describe('docx, for a project', () => {
  it('prints the outline with its numbers, in the first language of the project', () => {
    project();
    file('p/lot-01/x.png', PNG);
    edit(ARTICLE, ' ^b1', ' {ref#EN-13171} ^b1\n\n![x](x.png)');
    expect(run('p', '-o', 'out.docx')).toEqual({ status: 0, stderr: '', stdout: 'out.docx written, 0 gaps\n' });
    const heads = paragraphs('out.docx').filter((p) => /^Heading/.test(p.style ?? '')).map((p) => p.text);
    expect(heads.slice(0, 3)).toEqual(['T3 Toitures', '1.1 Isolation', "1.1.1 Isolation entre éléments d'ossature"]);
    const texts = paragraphs('out.docx').map((p) => p.text);
    expect(texts).toEqual(expect.arrayContaining(['École', 'P1']));
    expect(texts.join('\n')).toContain('EN 13171');
    expect(texts.join('\n')).not.toContain('laine minérale');
    expect(run('p', '-o', 'nl.docx', '--lang', 'nl')).toEqual({ status: 0, stderr: '', stdout: 'gap LANG_MISSING demo:26-41 used="fr"\nnl.docx written, 1 gaps\n' });
  });

  it('refuses marks, in a title too, and a project among other folders; --title and --code count', () => {
    project();
    file('lib/a.md', 'x');
    expect(run('p', 'lib', '-o', 'out.docx').stderr).toBe('error: p is a project: it is printed alone\n');
    expect(run('p', '-o', 'out.docx', '--title', 'Autre', '--code', 'Z9').status).toBe(0);
    expect(paragraphs('out.docx').map((p) => p.text)).toEqual(expect.arrayContaining(['Autre', 'Z9']));
    edit(ARTICLE, ' ^b1', ' {++x++} ^b1');
    expect(run('p', '-o', 'no.docx')).toEqual({ status: 2, stdout: '', stderr: 'error: 1 mark to review in 1 file: lot-01/demo-26-41.fr.md; resolve them first (openspecs marks p)\n' });
    project(OUTLINE.replace('fr: Isolation', "fr: '{++x++}'"));
    expect(run('p', '-o', 'no.docx')).toEqual({ status: 2, stdout: '', stderr: 'error: a review mark in the title of the node 1.1: decide on it in _project.yaml first\n' });
    expect(existsSync(join(dir, 'no.docx'))).toBe(false);
  });
});
