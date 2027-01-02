// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import type { Report, ReportKind } from 'elementspecs';
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { wordReport } from '../src/elements.ts';
import { all, at, edit, example, file, read, run } from './program.ts';

const LIST = join(import.meta.dirname, '..', '..', '..', 'examples', 'project-elements.json');
const MAIN = 'ex/lot-01/demo-26-41.fr.md';

const EXPECTED = `8 elements, 2 left out: 1 Calques de travail, 1 Existant conservé

1.1.1  demo:26-41  Isolation entre éléments d'ossature
       A  de panneaux en fibres de bois: 2 elements
       B  de panneaux en laine minérale: 1 element
2.1.1  example:1  Peinture des parois intérieures
       2 elements

element-without-article   wall 21_Me-03: 1 element
values-differ             demo:26-41 c1, insulation: only in the model « de panneaux en laine minérale » (27_To-03)

2 reports
`;

const withList = (): void => {
  example();
  cpSync(LIST, at('elements.json'));
};
const compare = () => run('elements', 'ex', 'elements.json');

describe('elements', () => {
  it('compares the example', () => {
    withList();
    const before = all();
    expect(compare()).toEqual({ status: 0, stderr: '', stdout: EXPECTED });
    expect(all()).toEqual(before);
  });

  const NEW = '* a letter that no quantity file holds yet';
  const QTY = 'ex/quantities/2026-12-01_manual.csv';

  it('marks a letter that no quantity file holds, in both views', () => {
    withList();
    rmSync(at('ex/quantities'), { recursive: true });
    const { stdout } = compare();
    expect(stdout).toContain(`1 Existant conservé\n${NEW}\n`);
    expect(stdout).toContain('       A* de panneaux en fibres de bois: 2 elements\n       B* de panneaux en laine minérale: 1 element\n');
    const by = run('elements', 'ex', 'elements.json', '--by-element').stdout;
    expect(by).toContain(`${NEW}\n`);
    expect(by).toContain('[A* de panneaux en fibres de bois]');
  });

  it('passes over a CSV file that is no quantity file', () => {
    withList();
    file('ex/quantities/export-archicad.csv', 'foo;bar\n');
    expect(compare()).toEqual({ status: 0, stderr: '', stdout: EXPECTED });
  });

  it('letters anew with --new-letters, without looking at the quantity files', () => {
    withList();
    // letters in the files that are not in order, and a file that would refuse
    edit(QTY, /,A,(?=.)/g, ',Q,');
    file('ex/quantities/2026-10-01_manual.csv', 'foo;bar\n');
    for (const view of [[], ['--by-element']]) {
      const r = run('elements', 'ex', 'elements.json', '--new-letters', ...view);
      expect([r.status, r.stderr]).toEqual([0, '']);
      expect(r.stdout).toContain('1 Existant conservé\nnew letters, in order: for use until the specification is sent out\n');
      expect(r.stdout).not.toMatch(/[A-Z]\*|Q/);
    }
    expect(run('elements', 'ex', 'elements.json', '--new-letters').stdout).toContain('       A  de panneaux en fibres de bois: 2 elements\n       B  de panneaux en laine minérale: 1 element\n');
    expect(run('elements', 'ex', '--new-letters').stderr).toBe('error: --new-letters needs a list of model elements\n');
  });

  it('takes the letters of all quantity files, also of those that no longer count', () => {
    withList();
    // the newer file of the source holds no letter
    file('ex/quantities/2026-12-15_manual.csv', 'article_id,line,label,quantity,unit,measure,source,element_ref,date\n');
    expect(compare().stdout).toBe(EXPECTED);
    edit(QTY, 'B,de panneaux en laine minérale', 'D,de panneaux en laine minérale');
    const { stdout } = compare();
    expect(stdout).toContain('       D  de panneaux en laine minérale: 1 element\n');
    expect(stdout).not.toContain(NEW);
  });

  it('refuses a quantity file that cannot be read', () => {
    withList();
    file('ex/quantities/2026-11-01_other.csv', 'nothing\n');
    const r = compare();
    expect([r.status, r.stdout]).toEqual([2, '']);
    expect(r.stderr).toContain('ex/quantities/2026-11-01_other.csv');
  });

  it('says nothing of letters where none is printed', () => {
    withList();
    rmSync(at('ex/quantities'), { recursive: true });
    edit('ex/_elements.yaml', '  split:\n  - insulation\n', '');
    const r = compare();
    expect(r.stdout).not.toContain('*');
    expect(r.stdout).toContain("1.1.1  demo:26-41  Isolation entre éléments d'ossature\n       3 elements\n");
  });

  it('counts an element that two links reach once', () => {
    withList();
    edit('ex/_elements.yaml', 'links:\n', 'links:\n- key: paint-too\n  article: example:1\n  elements:\n    kind: zone\n');
    expect(compare().stdout).toContain('Peinture des parois intérieures\n       2 elements\n');
  });

  it('names a limit without a reason by its place', () => {
    withList();
    edit('ex/_elements.yaml', '  reason:\n    fr: Calques de travail\n', '');
    expect(compare().stdout).toMatch(/^8 elements, 2 left out: 1 limits\[0\], 1 Existant conservé\n/);
  });

  it('shows the specification by element', () => {
    withList();
    const r = run('elements', 'ex', 'elements.json', '--by-element');
    const article = "1.1.1  demo:26-41  Isolation entre éléments d'ossature";
    expect(r).toEqual({ status: 0, stderr: '', stdout: EXPECTED.replace(/1\.1\.1[^]*?\n\n/, `wall 21_Me-01: 1 element
       1  Isolation fibres de bois, 160 mm  ${article} [A de panneaux en fibres de bois]
wall 21_Me-03: 1 element
       no article
roof 27_To-03: 1 element
       1  Isolation fibres de bois, 160 mm  ${article} [A de panneaux en fibres de bois]
roof 27_To-03: 1 element
       1  Isolation laine minérale, 160 mm  ${article} [B de panneaux en laine minérale]
zone: 2 elements
       2.1.1  example:1  Peinture des parois intérieures

`) });
  });

  it('marks a supplement, and a layer without article', () => {
    withList();
    edit('ex/_elements.yaml', 'links:\n', 'links:\n- key: paint-too\n  article: example:1\n  supplement: true\n  elements:\n    id: 21_Me-0*\n');
    edit('elements.json', '"material": "Isolation fibres de bois",\n          "thickness": 160\n        }', '"material": "Isolation fibres de bois"\n        },\n        {\n          "thickness": 15\n        }');
    const { stdout } = run('elements', 'ex', 'elements.json', '--by-element');
    expect(stdout).toContain('wall 21_Me-01: 1 element\n       + 2.1.1  example:1  Peinture des parois intérieures\n       1  Isolation fibres de bois  1.1.1  ');
    expect(stdout).toContain('\n       2  no material, 15 mm        no article\nwall 21_Me-03: 1 element\n       no article\n       + 2.1.1  example:1  ');
  });

  it('names what is not divided beside a sub-post', () => {
    withList();
    edit('ex/_elements.yaml', 'links:\n', 'links:\n- key: first\n  group: g\n  article: example:1\n  elements:\n    kind: zone\n    id: 0.01\n  split:\n  - id\n');
    edit('ex/_elements.yaml', '- key: paint\n', '- key: paint\n  group: g\n');
    const { stdout } = run('elements', 'ex', 'elements.json', '--by-element');
    expect(stdout).toContain('zone: 2 elements\n       2.1.1  example:1  Peinture des parois intérieures [A*, not divided]\n');
  });

  it('refuses --by-element without a list', () => {
    example();
    expect(run('elements', 'ex', '--by-element')).toEqual({ status: 2, stdout: '', stderr: 'error: --by-element needs a list of model elements\n' });
  });

  it('only checks the file without a list', () => {
    example();
    expect(run('elements', 'ex')).toEqual({ status: 0, stderr: '', stdout: '0 errors, 0 warnings\n' });
  });

  it('refuses a project without the file', () => {
    withList();
    rmSync(at('ex/_elements.yaml'));
    expect(compare()).toEqual({ status: 2, stdout: '', stderr: `error: ex: no _elements.yaml\n` });
  });

  it('refuses a file that is not read', () => {
    withList();
    edit('ex/_elements.yaml', '- key: insulation\n ', '- key: \'\'\n ');
    expect(compare()).toEqual({ status: 2, stdout: '', stderr: 'error: E-ELEM ex/_elements.yaml:35: links[0].key must be given\n' });
    edit('ex/_elements.yaml', "spec_format: '1.0'", "spec_format: '2.0'");
    expect(compare().stderr).toBe("error: E-ELEM-FORMAT ex/_elements.yaml:1: spec_format '2.0' is not read, only 1.x\n");
  });

  it('warns of a key that is not read, and does not change the exit code', () => {
    withList();
    edit('ex/_elements.yaml', 'links:\n', 'extra: 1\nlinks:\n');
    const warning = "warning W-ELEM-KEY ex/_elements.yaml:- key 'extra' is not read\n0 errors, 1 warnings\n";
    expect(run('elements', 'ex')).toEqual({ status: 0, stderr: '', stdout: warning });
    expect(compare()).toEqual({ status: 0, stderr: '', stdout: `${warning}\n${EXPECTED}` });
  });

  it('refuses a list that is not read', () => {
    withList();
    file('elements.json', '{"spec_format": "1.0"}');
    expect(compare()).toEqual({ status: 2, stdout: '', stderr: 'error: elements.json: element list: elements must be a list\n' });
  });

  it('gives 1 when an article is missing, and compares the rest', () => {
    withList();
    edit('ex/_elements.yaml', 'article: example:1', 'article: example:9');
    const r = compare();
    expect([r.status, r.stderr]).toEqual([1, '']);
    expect(r.stdout).toMatch(/^error E-ELEM-ARTICLE ex\/_elements\.yaml:- link 'paint': example:9 is not in the project\n1 errors, 0 warnings\n\n8 elements/);
    expect(r.stdout).toContain('B  de panneaux en laine minérale: 1 element\n');
    expect(run('elements', 'ex').status).toBe(1);
  });

  it('gives 1 when check names what the article lacks', () => {
    example();
    edit('ex/_elements.yaml', 'insulation: c1', 'insulation: c9');
    const r = run('elements', 'ex');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('error E-ELEM-CHECK ex/_elements.yaml:- ');
  });

  it('names an article that cannot be parsed, and compares the rest', () => {
    withList();
    edit(MAIN, ':::optional#x1 keep\n', ':::optional#x1 keep\n\n:::optional#x2 keep\n');
    const r = compare();
    expect([r.status, r.stderr]).toEqual([1, '']);
    expect(r.stdout).toMatch(/^error E-ARTICLE-MISSING ex\/lot-01\/demo-26-41\.fr\.md:- demo:26-41: the article cannot be read, /);
    expect(r.stdout).toContain('2.1.1  example:1');
    expect(r.stdout).not.toContain('values-differ');
  });

  it('names an article with broken front matter', () => {
    withList();
    edit(MAIN, 'scheme: DEMO', 'scheme: [DEMO');
    const r = compare();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('error E-FRONT ex/lot-01/demo-26-41.fr.md:- ');
    expect(r.stdout).toContain('demo:26-41: no article file in the project');
    expect(r.stdout).not.toContain('E-ELEM-ARTICLE');
  });

  it('counts what is not divided beside lettered sub-posts', () => {
    withList();
    edit('ex/_elements.yaml', 'links:\n', 'links:\n- key: zones-too\n  article: demo:26-41\n  elements:\n    kind: zone\n');
    expect(compare().stdout).toContain('B  de panneaux en laine minérale: 1 element\n       not divided: 2 elements\n2.1.1');
  });

  it('gives every name its model where the file has several', () => {
    withList();
    edit('ex/_elements.yaml', 'properties:\n', 'models:\n- key: north\n  title: North\n- key: south\n  title: South\nproperties:\n');
    const list = JSON.parse(read('elements.json')) as { elements: { guid: string; model?: string; values: Record<string, string> }[] };
    const wall = list.elements.find((e) => e.guid === 'example:roof-2')!;
    list.elements = [...list.elements.map((e) => ({ ...e, model: 'north' })), { ...wall, model: 'south' }];
    file('elements.json', JSON.stringify(list));
    expect(compare().stdout).toContain('only in the model « de panneaux en laine minérale » (27_To-03 [north], 27_To-03 [south])\n');
  });

  it('lets nothing from a file drive the terminal', () => {
    withList();
    edit(MAIN, /title: .*/, 'title: "Iso\\e[2J\\u202Elation\\tentre\u00a0éléments"');
    edit('elements.json', '"id": "21_Me-03"', '"id": "21\\u001b[31m\\r\\n_\\u2028Me\\u009b"');
    const r = compare();
    expect(r.stdout).toContain('demo:26-41  Iso\ufffd[2J\ufffdlation entre\u00a0éléments\n');
    expect(r.stdout).toContain('wall 21\ufffd[31m  _ Me\ufffd: 1 element\n');
    edit('ex/_elements.yaml', 'article: example:1', 'article: "example:\\e9"');
    expect(run('elements', 'ex').stdout).toContain("link 'paint': example:\ufffd9 is not in the project\n");
  });

  it('lets nothing drive the terminal from a refusal', () => {
    withList();
    const twice = '{"guid": "a\\u001b", "kind": "wall"}';
    file('elements.json', `{"spec_format": "1.0", "elements": [${twice}, ${twice}]}`);
    expect(compare().stderr).toBe('error: elements.json: element list: elements[1].guid (guid a\ufffd) stands twice in one model\n');
    file('elements.json', '{"a": \u001b}');
    const { stderr } = compare();
    expect(stderr).toMatch(/^error: elements\.json: element list: not valid JSON .*\ufffd/);
    expect(stderr).not.toContain('\u001b');
  });

  it('leaves the other commands as they are', () => {
    example();
    const outputs = () => [run('quantities', 'ex'), run('outline', 'ex')];
    const before = outputs();
    rmSync(at('ex/_elements.yaml'));
    expect(outputs()).toEqual(before);
  });
});

describe('wordReport', () => {
  const ids: Record<string, string> = { a: 'W1', b: 'W2', c: 'W3', d: 'W4', e: 'W5', f: 'W6', g: 'W7', h: 'W1' };
  const name = ({ guid }: { guid: string }): string => ids[guid] ?? guid;
  const heading = (id: string): string => `2.1.1  ${id}  Peinture`;
  const word = (report: Report): string => wordReport(report, name, heading);
  const of = (...guids: string[]) => guids.map((guid) => ({ guid }));
  const article = { article: 'demo:1', construct: 'c1', property: 'door_fire' };

  const CASES: Record<ReportKind, [Omit<Report, 'kind'>, string]> = {
    'element-without-article': [{ elementKind: 'wall', id: '21_Me_03', elements: of('a') }, 'wall 21_Me_03: 1 element'],
    'layer-without-article': [{ material: 'Plâtre', elements: of('a', 'b') }, 'Plâtre: 2 elements (W1, W2)'],
    'article-without-element': [{ article: 'demo:1' }, '2.1.1  demo:1  Peinture'],
    'unknown-value': [{ property: 'door_fire', value: 'EI 42', elements: of('a', 'x') }, 'door_fire « EI 42 »: W1, x'],
    'no-value': [{ property: 'door_fire', elementKind: 'door', id: '32_Pi', elements: of('a', 'b') }, 'door_fire, door 32_Pi: 2 elements'],
    'not-readable': [{ link: 'doors', property: 'access', elements: of('a', 'h', 'b') }, 'link doors, access: W1 ×2, W2'],
    'rule-without-elements': [{ link: 'doors' }, 'link doors'],
    'values-differ': [{ ...article, inArticle: ['EI₁ 30'], inModel: ['EI₁ 60', ''], elements: of('a') },
      'demo:1 c1, door_fire: only in the article « EI₁ 30 »; only in the model « EI₁ 60 », no value (W1)'],
    'several-values': [{ ...article, link: 'doors', inModel: ['EI₁ 30', 'EI₁ 60'], elements: of('a', 'b') },
      'demo:1 c1, link doors, door_fire: « EI₁ 30 », « EI₁ 60 » (W1, W2)'],
    'counted-twice': [{ article: 'demo:1', model: 'nq', storey: '00', elements: of('a', 'b') }, 'demo:1, model nq, storey 00: W1, W2'],
    'decision-open': [{ ...article, inModel: ['EI₁ 30'], elements: of('a') }, 'demo:1 c1, door_fire: the model has « EI₁ 30 »'],
    'not-comparable': [{ ...article, reason: 'the model gives no value to compare', elements: of('a') }, 'demo:1 c1, door_fire: the model gives no value to compare (W1)'],
  };

  it.each(Object.entries(CASES))('%s', (kind, [report, text]) => {
    expect(word({ kind: kind as ReportKind, ...report })).toBe(`${kind.padEnd(26)}${text}`);
  });

  it('shows five, then how many more', () => {
    const report: Report = { kind: 'not-readable', limit: 1, property: 'layer', elements: of('a', 'b', 'c', 'd', 'e', 'f', 'g') };
    expect(word(report)).toBe(`${'not-readable'.padEnd(26)}limits[1], layer: W1, W2, W3, W4, W5 and 2 more elements`);
    const values: Report = { kind: 'several-values', link: 'l', inModel: ['1', '2', '3', '4', '5', '6'], elements: of('a') };
    expect(word(values)).toContain('« 5 » and 1 more (W1)');
  });

  it('counts the elements behind the names that are not shown', () => {
    const report: Report = { kind: 'not-readable', link: 'l', property: 'p', elements: of('a', 'h', 'b', 'c', 'd', 'e', 'f', 'x') };
    expect(word(report)).toContain('W1 ×2, W2, W3, W4, W5 and 2 more elements');
    expect(word({ ...report, elements: of('a', 'b', 'c', 'd', 'e', 'f') })).toContain('W5 and 1 more element');
  });

  it('names the elements where no Element ID says which they are', () => {
    expect(word({ kind: 'element-without-article', elementKind: 'zone', elements: of('a', 'b') })).toBe(`${'element-without-article'.padEnd(26)}zone: 2 elements (W1, W2)`);
    expect(word({ kind: 'no-value', property: 'p', elementKind: 'wall', elements: of('x') })).toContain('p, wall: 1 element (x)');
    expect(word({ kind: 'layer-without-article', elements: of('a') })).toContain('no material: 1 element (W1)');
  });

  it('names the models behind an Element ID where the file has several', () => {
    const in_ = (model: string, n: number) => Array.from({ length: n }, (_, i) => ({ guid: `${model}-${i}`, ...(model && { model }) }));
    const many = [...in_('m02', 9), ...in_('m19', 7), ...in_('m3', 1), ...in_('m4', 1), ...in_('', 2), ...in_('m6', 3)];
    expect(word({ kind: 'element-without-article', elementKind: 'door', id: '32_Pi_27', elements: many }))
      .toBe(`${'element-without-article'.padEnd(26)}door 32_Pi_27: 23 elements ([m02] ×9, [m19] ×7, [m3], [m4], no model ×2 and 3 more elements)`);
    expect(word({ kind: 'no-value', property: 'p', elementKind: 'door', id: 'a', elements: in_('m02', 2) })).toContain('p, door a: 2 elements ([m02] ×2)');
  });

  it('names nothing behind what only the article says', () => {
    const report: Report = { kind: 'values-differ', article: 'demo:1', construct: 'c1', property: 'p', inArticle: ['x'], inModel: [], elements: of('a') };
    expect(word(report)).toBe(`${'values-differ'.padEnd(26)}demo:1 c1, p: only in the article « x »`);
  });
});
