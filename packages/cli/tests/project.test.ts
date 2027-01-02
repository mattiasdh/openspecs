// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { strFromU8, unzipSync } from 'fflate';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { all, ARTICLE, at, edit, example, file, library, lockedBy, OUTLINE, project, quantity, read, run } from './program.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
/** The text cells of the sheet by address, and the numbers. */
function cells(path: string): Record<string, string | number> {
  const parts = unzipSync(readFileSync(at(path)));
  const xml = (name: string): string => strFromU8(parts[Object.keys(parts).find((k) => k.endsWith(name))!]!);
  const plain = (s: string): string => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const strings = [...xml('sharedStrings.xml').matchAll(/<si>(.*?)<\/si>/gs)].map(([, si]) => plain([...si!.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]).join('')));
  return Object.fromEntries([...xml('sheet1.xml').matchAll(/<c r="([A-Z]+\d+)"([^>]*)><v>([^<]*)<\/v>/g)].map(([, ref, attrs, v]) => [ref, /t="s"/.test(attrs!) ? strings[Number(v)]! : Number(v)]));
}

describe('outline', () => {
  it('prints the tree with its numbers', () => {
    project();
    expect(run('outline', 'p')).toEqual({ status: 0, stderr: '', stdout: `P1 École (fr, nl)
1 [T3] Toitures (lot-01)
  1.1 Isolation
    1.1.1 Isolation entre éléments d'ossature (demo:26-41)
0 errors, 0 warnings
` });
    expect(run('outline', 'p', '--lang', 'nl').stdout).toContain('\n1 [T3] Daken (lot-01)\n  1.1 Isolatie\n');
  });

  it('prints what does not fit between the project file and the files', () => {
    project(OUTLINE.replace('    - article: demo:26-41\n', '    - article: demo:26-41\n    - article: demo:9\n').replace('  x-colour', '  article: demo:1\n  x-colour'));
    file('p/lot-01/a.fr.md', read(ARTICLE).replace('demo:26-41', 'demo:1'));
    file('p/lot-01/b.fr.md', read(ARTICLE).replace('demo:26-41', 'demo:2'));
    const r = run('outline', 'p');
    expect([r.status, r.stderr]).toEqual([1, '']);
    expect(r.stdout.split('\n').slice(5)).toEqual([
      'error E-ARTICLE-MISSING p/_project.yaml:- demo:9: no article file in the project',
      'warning W-ARTICLE-UNLISTED p/lot-01/b.fr.md:- demo:2: not in the outline',
      'error E-PROJECT-LEVEL1 p/lot-01/a.fr.md:- demo:1: the text of a level 1 node (lot-01) has a measurement; measurements start at level 2',
      '2 errors, 1 warnings', '',
    ]);
  });
});

it('a conflict copy of an article is told by every command that reads the articles', () => {
  example();
  const copy = "lot-01/demo-26-41.fr (Marie's conflicted copy 2026-12-30).md";
  file(`ex/${copy}`, Buffer.from([0xff, 0xfe])); // its text does not matter
  file('ex/lot-01/README.md', 'x');
  const line = `warning W-ARTICLE-FILE ex/${copy}:- the name is not <name>.<lang>.md: the file is not read as an article\n`;
  for (const args of [['outline', 'ex'], ['quantities', 'ex'], ['eprocurement', 'ex', '-o', 'o.xlsx']]) {
    const r = run(...args);
    expect([r.status, r.stderr, r.stdout.split(line).length]).toEqual([0, '', 2]);
  }
  expect(run('docx', 'ex', '-o', 'o.docx')).toEqual({ status: 0, stderr: '', stdout: `gap ARTICLE_FILE file=${JSON.stringify(copy)}\no.docx written, 1 gaps\n` });
});

describe('a damaged project file', () => {
  const COMMANDS = [['outline'], ['renumber'], ['quantities'], ['docx', '-o', 'o.docx'], ['eprocurement', '-o', 'o.xlsx'], ['copy', '--lot', 'lot-01']] as const;
  it.each([
    ['a list where a mapping is expected', OUTLINE.replace(/title:\n    fr: Toitures\n    nl: Daken/, 'title: [a]'), 'E-PROJECT p/_project.yaml: lots[0].title'],
    ['two lots with one key', `${OUTLINE.replace(/x-previous.*\n/, '')}- key: LOT-01\n  title: {}\n`, 'E-PROJECT p/_project.yaml: lots[1].key names the same folder as that of lots[0]: LOT-01'],
    ['no YAML', 'lots: [\n', 'E-PROJECT p/_project.yaml: '],
    ['another version', OUTLINE.replace("'1.0'", "'2.0'"), "E-PROJECT-FORMAT p/_project.yaml: spec_format '2.0' is not read, only 1.x"],
  ])('%s: one readable line, and nothing is written', (_name, outline, message) => {
    library();
    project(outline);
    const before = all();
    for (const [command, ...rest] of COMMANDS) {
      const r = run(command, ...(command === 'copy' ? ['lib/26-41.fr.md'] : []), 'p', ...rest);
      expect([r.status, r.stdout], command).toEqual([2, '']);
      expect(r.stderr, command).toMatch(/^error: [^\n]*\n$/);
      expect(r.stderr, command).toContain(`error: ${message}`);
    }
    expect(all()).toEqual(before);
  });
});

describe('copy', () => {
  it('makes a project of an article in all its languages, with its references and images', () => {
    library();
    file('lib/img/Détail 1.png', PNG);
    for (const lang of ['fr', 'nl']) edit(`lib/26-41.${lang}.md`, ' ^b1', ' Voir {ref#EN-13171}. ^b1\n\n![x](img/D%C3%A9tail%201.png) ^b9');
    edit('lib/26-41.fr.md', 'kind: article', 'x-own: {a: [1.10, no]}   # as it is\nkind: article');
    const before = all();
    const r = run('copy', 'lib/26-41.fr.md', 'p', '--lot', 'lot-01', '--code', 'P1', '--commit', 'abc1234');
    expect(r).toEqual({ status: 0, stdout: 'copied to p/lot-01/demo-26-41.fr.md\n0 errors, 0 warnings\n', stderr: '' });
    const after = all();
    expect(Object.keys(after).filter((k) => !(k in before))).toEqual([
      'p/_media/Detail-1.png', 'p/_project.yaml', 'p/_references.yaml', 'p/lot-01/demo-26-41.fr.md', 'p/lot-01/demo-26-41.nl.md',
    ]);
    expect(read('p/_project.yaml')).toBe("spec_format: '1.0'\ncode: P1\nlanguages:\n- fr\nlots:\n- key: lot-01\n  title:\n    fr: lot-01\n  children:\n  - article: demo:26-41\n");
    expect(read('p/_references.yaml')).toMatch(/^EN-13171:\n  code: EN 13171\n  title: [^\n]*\n$/);
    const [source, copy] = [read('lib/26-41.fr.md'), read(ARTICLE)];
    expect(copy).toContain('x-own: {a: [1.10, no]}   # as it is\n');
    expect(copy).toContain("project: P1\nproject_lot: lot-01\nproject_number: ''\nproject_status: draft\nbase_scheme: DEMO\nbase_edition: '1.0'\nbase_code: '26.41'\nbase_id: demo:26-41\nbase_commit: abc1234\n---\n");
    expect(copy).toContain('![x](../_media/Detail-1.png) ^b9');
    expect(copy.replace(/project: P1\n(?:project|base)_[\s\S]*?---\n/, '---\n').replace('../_media/Detail-1.png', 'img/D%C3%A9tail%201.png')).toBe(source);
    expect(read('p/lot-01/demo-26-41.nl.md')).toContain('![x](../_media/Detail-1.png)');
  });

  const MOTHER = "spec_format: '1.0'\nproperties:\n  fire:\n    archicad: Doors/Fire\nlinks:\n- key: roof   # of wood\n  article: demo:26-41\n  elements:\n    kind: roof\n    fire: 01*\n- key: other\n  article: demo:x\n  elements:\n    kind: wall\n";

  it('brings the rules of the article along, and keeps those of the project', () => {
    library();
    file('lib/_elements.yaml', MOTHER);
    const copied = (to: string, ...more: string[]) => run('copy', 'lib/26-41.fr.md', to, '--lot', 'lot-01', ...more);
    expect(copied('p', '--code', 'P1')).toEqual({ status: 0, stdout: 'copied to p/lot-01/demo-26-41.fr.md\nrules: roof\n0 errors, 0 warnings\n', stderr: '' });
    expect(read('p/_elements.yaml')).toBe(MOTHER.slice(0, MOTHER.indexOf('- key: other')));
    const own = MOTHER.slice(0, MOTHER.indexOf('- key: other')).replace('01*', '02*  # ours').replace('Doors/Fire', 'Mine/Fire');
    file('q/_elements.yaml', own);
    expect(copied('q', '--code', 'P1').stdout).toBe('copied to q/lot-01/demo-26-41.fr.md\nkept as it is in the project: link roof\nkept as it is in the project: property fire\n0 errors, 0 warnings\n');
    expect(read('q/_elements.yaml')).toBe(own);
  });

  it('takes the nearest rules from the folder of the article upwards, also above the library', () => {
    library();
    rmSync(at('lib/_elements.yaml'), { force: true });
    file('lib/_elements.yaml', MOTHER);
    for (const name of ['_scheme.yaml', '26-41.fr.md', '26-41.nl.md']) file(`lib/sub/${name}`, read(`lib/${name}`));
    expect(run('copy', 'lib/sub/26-41.fr.md', 'p', '--lot', 'lot-01', '--code', 'P1').stdout).toContain('\nrules: roof\n');
    // a nearer file, beside an article in a folder below that of the library
    for (const name of ['26-41.fr.md', '26-41.nl.md']) file(`lib/part/${name}`, read(`lib/${name}`));
    file('lib/part/_elements.yaml', MOTHER.replace('key: roof', 'key: near'));
    expect(run('copy', 'lib/part/26-41.fr.md', 'q', '--lot', 'lot-01', '--code', 'P1').stdout).toContain('\nrules: near\n');
  });

  it('says so when the kept link of the project names no copied article', () => {
    library();
    file('lib/_elements.yaml', MOTHER);
    file('q/_elements.yaml', MOTHER.slice(0, MOTHER.indexOf('- key: other')).replace('demo:26-41', 'demo:z'));
    expect(run('copy', 'lib/26-41.fr.md', 'q', '--lot', 'lot-01', '--code', 'P1').stdout).toContain('\nkept as it is in the project: link roof; it names no article copied here, so demo:26-41 has no rule\n');
  });

  it('copies the article without rules when a file of rules is not read, and says which and why', () => {
    library();
    const copied = (to: string) => run('copy', 'lib/26-41.fr.md', to, '--lot', 'lot-01', '--code', 'P1');
    file('lib/_elements.yaml', 'links: 3\n');
    expect(copied('p')).toEqual({ status: 0, stdout: `copied to p/lot-01/demo-26-41.fr.md\nno rules: E-ELEM-FORMAT ${at('lib/_elements.yaml')}: has no 'spec_format'\n0 errors, 0 warnings\n`, stderr: '' });
    expect(existsSync(at('p/_elements.yaml'))).toBe(false);
    file('lib/_elements.yaml', MOTHER);
    file('q/_elements.yaml', "spec_format: '2.0'\n");
    expect(copied('q').stdout).toContain("\nno rules: E-ELEM-FORMAT q/_elements.yaml:1: spec_format '2.0' is not read, only 1.x\n");
    expect(read('q/_elements.yaml')).toBe("spec_format: '2.0'\n");
    expect(existsSync(at(ARTICLE.replace('p/', 'q/')))).toBe(true);
  });

  it('goes to the end of its lot and leaves the rest of the project file as it is', () => {
    library();
    project();
    for (const lang of ['fr', 'nl']) edit(`lib/26-41.${lang}.md`, 'demo:26-41', 'demo:2');
    file('lib/27.fr.md', read('lib/26-41.fr.md'));
    file('p/_references.yaml', 'EN-1: {code: mine}\n');
    edit('lib/27.fr.md', ' ^b1', ' Voir {ref#EN-1}, {ref#EN-2}, ![x](../../out.png) ![[none.png]]. ^b1');
    file('lib/_references.yaml', 'EN-1: {code: theirs}\n');
    const r = run('copy', 'lib/27.fr.md', 'p', '--lot', 'lot-01');
    expect([r.status, r.stderr]).toEqual([0, '']);
    expect(r.stdout.split('\n')).toEqual([
      'copied to p/lot-01/demo-27.fr.md',
      "warning W-REF-CONFLICT p/_references.yaml:- reference 'EN-1' differs between the library and the project; the project entry is kept",
      "warning W-REF-NOTFOUND p/_references.yaml:- reference 'EN-2' is not in the _references.yaml of the library",
      'warning W-FIGURE-MISSING p/lot-01/demo-27.fr.md:- the image ../../out.png is not copied: it is outside the library',
      'warning W-FIGURE-MISSING p/lot-01/demo-27.fr.md:- the image none.png is not copied: the file does not exist',
      '0 errors, 4 warnings', '',
    ]);
    expect(read('p/_project.yaml')).toBe(OUTLINE.replace('x-previous', '  - article: demo:2\nx-previous'));
    expect(read('p/_references.yaml')).toBe('EN-1: {code: mine}\n');
  });

  it('rewrites real images only, and tells the files that stay behind', () => {
    library();
    file('lib/x.png', PNG);
    rmSync(at('lib/26-41.nl.md'));
    const extra = '`![x](x.png)` ![x](x.png) <img src="y.png"> [plan](docs/plan.pdf) ![r][ref] [w](https://example.org)\n\n```\n![x](x.png)\n```\n\n[ref]: z.png\n\n';
    edit('lib/26-41.fr.md', 'kind: article\n', 'kind: article\nx-own: "![x](x.png)"\n');
    edit('lib/26-41.fr.md', '## ', `${extra}## `);
    const r = run('copy', 'lib/26-41.fr.md', 'p', '--lot', 'lot-01', '--code', 'P1');
    expect([r.status, r.stderr]).toEqual([0, '']);
    expect(r.stdout.split('\n').slice(1)).toEqual([...['y.png', 'docs/plan.pdf', 'z.png'].map((f) =>
      `warning W-FIGURE-MISSING p/lot-01/demo-26-41.fr.md:- the file ${f} is not copied: only an image that is linked as ![...](...) comes along`), '0 errors, 3 warnings', '']);
    expect(read(ARTICLE)).toContain(extra.replace(' ![x](x.png) <', ' ![x](../_media/x.png) <'));
    expect(read(ARTICLE)).toContain('x-own: "![x](x.png)"\n');
  });

  it('gives an image another name when the project has one of that name', () => {
    library();
    project();
    edit('lib/26-41.fr.md', 'demo:26-41', 'demo:2');
    edit('lib/26-41.fr.md', ' ^b1', ' ![x](x.png) ^b1');
    file('lib/27.fr.md', read('lib/26-41.fr.md'));
    file('lib/x.png', PNG);
    file('p/_media/x.png', 'another');
    expect(run('copy', 'lib/27.fr.md', 'p', '--lot', 'lot-02').status).toBe(0);
    expect(read('p/lot-02/demo-27.fr.md')).toContain('![x](../_media/x-2.png)');
    expect(read('p/_media/x.png')).toBe('another');
  });

  it('refuses without writing: an article that is there, a key that is no folder, a locked outline, a text that is no article', () => {
    library();
    project();
    edit('lib/26-41.nl.md', 'demo:26-41', 'demo:3');
    file('lib/3.nl.md', read('lib/26-41.nl.md'));
    file('lib/26-41.nl.md', read('lib/26-41.nl.md').replace('demo:3', 'demo:26-41'));
    file('lib/note.md', 'Une note.\n');
    const until = lockedBy('Bert', 'p/_project.yaml');
    const before = all();
    for (const [args, message] of [
      [['lib/26-41.fr.md', 'p', '--lot', 'lot-01'], `demo:26-41 is already in the project: ${ARTICLE}`],
      [['lib/3.nl.md', 'p', '--lot', '../x'], 'E-PROJECT p/_project.yaml: lots[1].key must be the name of a folder for articles (found "../x")'],
      [['lib/3.nl.md', 'p', '--lot', 'quantities'], 'E-PROJECT p/_project.yaml: lots[1].key must be the name of a folder for articles (found "quantities")'],
      [['lib/3.nl.md', 'p', '--lot', 'lot-02'], `p/_project.yaml: locked by Bert until ${until}; nothing written`],
      [['lib/note.md', 'p', '--lot', 'lot-01'], 'lib/note.md: no front matter'],
      [['lib/3.nl.md', 'new', '--lot', 'lot-01'], 'new: new project, give its code with --code'],
      [['lib/3.nl.md', 'p'], 'give the lot with --lot'],
    ] as const) expect(run('copy', ...args)).toEqual({ status: 2, stdout: '', stderr: `error: ${message}\n` });
    expect(all()).toEqual(before);
    expect(existsSync(at('p/lot-02'))).toBe(false);
  });
});

describe('renumber', () => {
  it('writes the numbers and nothing else, and keeps the outline as it is', () => {
    project();
    edit(ARTICLE, 'project_lot: lot-01', "project_lot: lot-01\nx-own: {a: [1.10, no]}   # as it is");
    file(ARTICLE, read(ARTICLE).replace(/\n/g, '\r\n'));
    const before = all();
    expect(run('renumber', 'p')).toEqual({ status: 0, stdout: '1.1.1\tdemo:26-41\n1 articles numbered\n', stderr: '' });
    const latin = (s: string): string => Buffer.from(s, 'utf8').toString('latin1');
    expect(all()).toEqual({ ...before, [ARTICLE]: before[ARTICLE]!.replace(latin('project_lot: lot-01\r\n'), latin("project_lot: lot-01\r\nproject_number: 1.1.1\r\n")) });
    const once = all();
    lockedBy('Bert', ARTICLE);
    expect(run('renumber', 'p').status).toBe(0); // nothing to change: a lock does not matter
    expect(all()).toMatchObject(once);
  });

  it('keeps a number set by hand, and says which articles it could not do', () => {
    project(OUTLINE.replace('    - article: demo:26-41\n', '    - article: demo:26-41\n    - article: demo:2\n    - article: demo:3\n'));
    edit(ARTICLE, 'project_lot: lot-01', "project_lot: lot-01\nproject_number: 'A7'\nproject_number_manual: true");
    file('p/lot-01/3.fr.md', "---\n{id: 'demo:3', lang: fr, main_lang: fr}\n---\n\nTexte.\n");
    const r = run('renumber', 'p');
    expect([r.status, r.stderr]).toEqual([1, '']);
    expect(r.stdout).toBe(`A7\tdemo:26-41
1.1.2\tdemo:2
1.1.3\tdemo:3
3 articles numbered
error E-ARTICLE-MISSING p/_project.yaml:- demo:2: no article file in the project
error E-FRONT p/lot-01/3.fr.md:- cannot set project_number without rewriting the front matter
2 errors, 0 warnings
`);
  });

  it('writes no file at all when a colleague holds one of them', () => {
    project(OUTLINE.replace('    - article: demo:26-41\n', '    - article: demo:2\n    - article: demo:26-41\n'));
    file('p/lot-01/2.fr.md', read(ARTICLE).replaceAll('demo:26-41', 'demo:2'));
    const until = lockedBy('Bert', ARTICLE);
    const before = all();
    expect(run('renumber', 'p')).toEqual({ status: 2, stdout: '', stderr: `error: ${ARTICLE}: locked by Bert until ${until}; nothing written\n` });
    expect(all()).toEqual(before);
  });
});

describe('quantities', () => {
  it('counts the lines and prints what is wrong with them', () => {
    project();
    expect(run('quantities', 'p')).toEqual({ status: 0, stderr: '', stdout: `0 quantity lines\nwarning W-QTY-MISSING ${ARTICLE}:- demo:26-41: no quantity line\n0 errors, 1 warnings\n` });
    quantity('demo:26-41,1,Zone A,12.5,m3,,model,,2026-12-01\ndemo:7,2,Zone B,1,m2,,model,,2026-12-01');
    expect(run('quantities', 'p')).toEqual({ status: 1, stderr: '', stdout: `2 quantity lines
error E-QTY-UNIT ${ARTICLE}:- demo:26-41: quantity line (model line 1) has unit 'm3', measurement 'm1' has 'm2'
error E-QTY-ORPHAN p/_project.yaml:- quantity line (model line 2) refers to 'demo:7', not in the project
2 errors, 0 warnings
` });
  });

  it('tells a CSV file with another name, and takes the latest file of a source whole', () => {
    project();
    quantity('demo:26-41,1,Zone A,12.5,m3,,model,,2026-12-01');
    const header = read('p/quantities/2026-12-01_model.csv').split('\n')[0]!;
    file('p/quantities/2026-12-02_Model.CSV', `${header}\n`);
    file('p/quantities/export.csv', 'a;b\n1;2\n');
    const said = `warning W-QTY-FILE p/quantities/export.csv:- export.csv: the name is not <YYYY-MM-DD>_<source>.csv; its lines do not count\n`;
    expect(run('quantities', 'p')).toEqual({ status: 0, stderr: '', stdout: `0 quantity lines\n${said}warning W-QTY-MISSING ${ARTICLE}:- demo:26-41: no quantity line\n0 errors, 2 warnings\n` });
    expect(run('eprocurement', 'p', '-o', 'o.xlsx').stdout).toContain(said);
  });

  it('two files of one source: an error, and no Excel', () => {
    example();
    file('ex/quantities/2026-12-15_archicad.csv', read('ex/quantities/2026-12-01_manual.csv'));
    const said = "2026-12-01_manual.csv and 2026-12-15_archicad.csv both hold lines of the source 'manual': they would count twice; one of the two has to go";
    const r = run('quantities', 'ex');
    expect([r.status, r.stdout.split('\n')[1]]).toEqual([1, `error E-QTY-SOURCE ex/quantities/2026-12-01_manual.csv:- ${said}`]);
    expect(run('eprocurement', 'ex', '-o', 'o.xlsx')).toEqual({ status: 2, stdout: '', stderr: `error: E-QTY-SOURCE ex/quantities: ${said}\n` });
    expect(existsSync(at('o.xlsx'))).toBe(false);
  });

  it('tells the articles that cannot be read', () => {
    project(OUTLINE.replace('    - article: demo:26-41\n', '    - article: demo:26-41\n    - article: demo:9\n'));
    file('p/lot-01/x.fr.md', '---\nid: [\n---\n');
    file(ARTICLE, `${read(ARTICLE)}\n:::variant#v9\n\nA\n`);
    const r = run('quantities', 'p');
    expect([r.status, r.stderr]).toEqual([1, '']);
    expect(r.stdout.split('\n').slice(1).map((l) => l.split(' ').slice(0, 3).join(' '))).toEqual([
      'error E-ARTICLE-MISSING p/_project.yaml:-', 'error E-FRONT p/lot-01/x.fr.md:-', `error E-ARTICLE-MISSING ${ARTICLE}:-`, '3 errors, 0', '',
    ]);
  });

  it('refuses a file with another header', () => {
    project();
    file('p/quantities/2026-12-01_model.csv', 'a,b\n1,2\n');
    expect(run('quantities', 'p')).toEqual({ status: 2, stdout: '', stderr: expect.stringMatching(/^error: p\/quantities\/2026-12-01_model\.csv: header must be [^\n]*\n$/) });
  });
});

describe('eprocurement', () => {
  it('writes the bill; what looks like a number or a formula stays text', () => {
    project(OUTLINE.replace('code: T3', "code: '1.10'").replace('fr: Toitures', "fr: '=SUM(A1)'").replace('nl: Daken', 'nl: +5 %'));
    quantity('demo:26-41,1,Zone A,12.5,m2,,model,,2026-12-01');
    expect(run('eprocurement', 'p', '-o', 'o.xlsx')).toEqual({ status: 0, stderr: '', stdout: `o.xlsx written\nwarning W-LANG-MISSING ${ARTICLE}:- demo:26-41: no nl file\n0 errors, 1 warnings\n` });
    const c = cells('o.xlsx');
    expect([c.A2, c.C2, c.E2]).toEqual(['1.10', '+5 %', '=SUM(A1)']);
    expect([c.A4, c.H4, c.I4, c.J4]).toEqual(['1.1.1', 'QF', 'm²', 12.5]);
    expect(c.F4).toContain('de panneaux en fibres de bois');
  });

  it('leaves out a quantity in another unit: an empty cell, each issue once, exit code 1', () => {
    project();
    quantity('demo:26-41,1,Zone A,12.5,m3,,model,,2026-12-01');
    const r = run('eprocurement', 'p', '-o', 'o.xlsx');
    expect([r.status, r.stderr]).toEqual([1, '']);
    expect(r.stdout.match(/E-QTY-UNIT/g)).toHaveLength(1);
    expect(cells('o.xlsx')).not.toHaveProperty('J4');
  });

  it('gives each sub-post of the example its row; a project without letters gets the file of before', () => {
    example();
    expect(run('eprocurement', 'ex', '-o', 'o.xlsx').stdout).toBe('o.xlsx written\n0 errors, 0 warnings\n');
    const c = cells('o.xlsx');
    expect([c.A4, c.H4, c.J4]).toEqual(['1.1.1', undefined, undefined]);
    expect([c.A5, c.E5, c.J5]).toEqual(['1.1.1.A', "Isolation entre éléments d'ossature (de panneaux en fibres de bois)", 42.5]);
    expect([c.A6, c.E6, c.J6]).toEqual(['1.1.1.B', "Isolation entre éléments d'ossature (de panneaux en laine minérale)", 68]);
    const csv = 'ex/quantities/2026-12-01_manual.csv';
    file(csv, read(csv).split('\n').map((l) => l.split(',').slice(0, 9).join(',')).join('\n'));
    run('eprocurement', 'ex', '-o', 'o.xlsx');
    expect(readFileSync(at('o.xlsx'))).toEqual(readFileSync(join(import.meta.dirname, 'fixtures', 'example-eprocurement.xlsx')));
  });

  it('tells lines with and without a letter once', () => {
    example();
    edit('ex/quantities/2026-12-01_manual.csv', /,B,.*/, ',,');
    const r = run('eprocurement', 'ex', '-o', 'o.xlsx');
    expect([r.status, r.stdout.match(/E-QTY-POST/g)?.length]).toEqual([1, 1]);
  });

  it('warns of a letter with another label than in an older file, and passes over one that cannot be read', () => {
    example();
    const csv = read('ex/quantities/2026-12-01_manual.csv');
    file('ex/quantities/2026-10-01_manual.csv', csv.replace('laine minérale', 'fibres de bois 200'));
    file('ex/quantities/2026-09-01_manual.csv', 'foo;bar\n');
    for (const args of [['quantities', 'ex'], ['eprocurement', 'ex', '-o', 'o.xlsx']]) {
      const r = run(...args);
      expect([r.status, r.stderr]).toEqual([0, '']);
      expect(r.stdout).toContain(": sub-post B was 'de panneaux en fibres de bois 200' in 2026-10-01_manual.csv, and is 'de panneaux en laine minérale' now: a letter that was sent out keeps its meaning\n0 errors, 1 warnings\n");
    }
  });

  it('says which article has a text that no cell holds', () => {
    project();
    edit(ARTICLE, /title: .*/, `title: ${'x'.repeat(40_000)}`);
    expect(run('eprocurement', 'p', '-o', 'o.xlsx')).toEqual({ status: 2, stdout: '', stderr: expect.stringMatching(/^error: 1\.1\.1 demo:26-41: cell E4: a text of 40000 characters; a cell holds 32767\n$/) });
    expect(existsSync(at('o.xlsx'))).toBe(false);
  });

  it('refuses open marks, also those in a title of the outline, and another type of file', () => {
    project();
    expect(run('eprocurement', 'p', '-o', 'o.xls').stderr).toBe('error: will not write o.xls: the name of the file has to end in .xlsx\n');
    edit(ARTICLE, ' ^b1', '{++x++} {--y ^b1');
    expect(run('eprocurement', 'p', '-o', 'o.xlsx')).toEqual({ status: 2, stdout: '', stderr: 'error: 1 mark to review and 1 broken mark in 1 file: lot-01/demo-26-41.fr.md; resolve or repair them first (openspecs marks p)\n' });
    project(OUTLINE.replace('fr: Toitures', "fr: '{++x++}'"));
    expect(run('eprocurement', 'p', '-o', 'o.xlsx')).toEqual({ status: 2, stdout: '', stderr: 'error: a review mark in the title of the lot lot-01: decide on it in _project.yaml first\n' });
    expect(existsSync(at('o.xlsx'))).toBe(false);
  });
});

it('an article with nested values is worked on, and keeps them', () => {
  const nested = 'x-totem:\n  element: toiture\nmeasure:\n- {unit: m2}\nx-more: [{system: SfB}]\n';
  project();
  edit(ARTICLE, '\n---\n', `\n${nested}---\n`);
  for (const [command, ...rest] of [['outline'], ['renumber'], ['docx', '-o', 'o.docx'], ['eprocurement', '-o', 'o.xlsx']]) {
    const r = run(command!, 'p', ...rest);
    expect([command, r.status, r.stderr]).toEqual([command, 0, '']);
  }
  expect(read(ARTICLE)).toContain(nested);
});

it('every command of a project has something to do on the example project, and finds nothing wrong', () => {
  example();
  library();
  const before = all();
  const commands = [['outline', 'ex'], ['renumber', 'ex'], ['quantities', 'ex'], ['marks', 'ex'], ['docx', 'ex', '-o', 'o.docx'], ['eprocurement', 'ex', '-o', 'o.xlsx'],
    ['compare', 'lib/26-41.fr.md', 'lib/26-41.fr.md', 'ex/lot-01/demo-26-41.fr.md'], ['copy', 'lib/26-41.fr.md', 'new', '--lot', 'lot-01', '--code', 'NEW']];
  const out = commands.map((args) => {
    const r = run(...args);
    expect([args[0], r.status, r.stderr]).toEqual([args[0], 0, '']);
    return r.stdout;
  });
  expect(out[0]).toContain('\n2 Parachèvement (lot-02)\n');
  expect(out[1]).toBe('1.1.1\tdemo:26-41\n2.1.1\texample:1\n2 articles numbered\n');
  expect(out[2]).toBe('3 quantity lines\n0 errors, 0 warnings\n');
  expect(out[4]).toBe('o.docx written, 0 gaps\n');
  expect(out[5]).toBe('o.xlsx written\n0 errors, 0 warnings\n');
  for (const [path, bytes] of Object.entries(before)) expect([path, all()[path]]).toEqual([path, bytes]);
});
