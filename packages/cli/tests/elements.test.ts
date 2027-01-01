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
import { all, at, edit, example, file, run } from './program.ts';

const LIST = join(import.meta.dirname, '..', '..', '..', 'examples', 'project-elements.json');
const MAIN = 'ex/lot-01/demo-26-41.fr.md';

const EXPECTED = `8 elements, 2 left out: 1 Calques de travail, 1 Existant conservé
The letters are provisional.

1.1.1  demo:26-41  Isolation entre éléments d'ossature
       A  de panneaux en fibres de bois: 2 elements
       B  de panneaux en laine minérale: 1 element
2.1.1  example:1  Peinture des parois intérieures
       2 elements

element-without-article   21_Me-03: 1 element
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

  it('marks the letters as provisional only where a letter is printed', () => {
    withList();
    edit('ex/_elements.yaml', '  split:\n  - insulation\n', '');
    const r = compare();
    expect(r.stdout).not.toContain('provisional');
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
    expect(compare()).toEqual({ status: 2, stdout: '', stderr: 'error: E-ELEM ex/_elements.yaml: links[0].key must be given\n' });
    edit('ex/_elements.yaml', "spec_format: '1.0'", "spec_format: '2.0'");
    expect(compare().stderr).toBe("error: E-ELEM-FORMAT ex/_elements.yaml: spec_format '2.0' is not read, only 1.x\n");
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
  const of = (...guids: string[]) => guids.map((guid) => ({ guid }));
  const article = { article: 'demo:1', construct: 'c1', property: 'door_fire' };

  const CASES: Record<ReportKind, [Omit<Report, 'kind'>, string]> = {
    'element-without-article': [{ elementKind: 'wall', id: '21_Me_03', elements: of('a') }, '21_Me_03: 1 element'],
    'layer-without-article': [{ material: 'Plâtre', elements: of('a', 'b') }, 'Plâtre: 2 elements'],
    'article-without-element': [{ article: 'demo:1' }, 'demo:1'],
    'unknown-value': [{ property: 'door_fire', value: 'EI 42', elements: of('a', 'x') }, 'door_fire « EI 42 »: W1, x'],
    'no-value': [{ property: 'door_fire', elementKind: 'door', id: '32_Pi', elements: of('a', 'b') }, 'door_fire, 32_Pi: 2 elements'],
    'not-readable': [{ link: 'doors', property: 'access', elements: of('a', 'h', 'b') }, 'link doors, access: W1, W2'],
    'rule-without-elements': [{ link: 'doors' }, 'link doors'],
    'values-differ': [{ ...article, inArticle: ['EI₁ 30'], inModel: ['EI₁ 60', ''], elements: of('a') },
      'demo:1 c1, door_fire: only in the article « EI₁ 30 »; only in the model « EI₁ 60 », no value (W1)'],
    'several-values': [{ ...article, link: 'doors', inModel: ['EI₁ 30', 'EI₁ 60'], elements: of('a', 'b') },
      'demo:1 c1, link doors, door_fire: « EI₁ 30 », « EI₁ 60 » (W1, W2)'],
    'counted-twice': [{ article: 'demo:1', model: 'nq', storey: '00', elements: of('a', 'b') }, 'demo:1, model nq, storey 00: W1, W2'],
    'decision-open': [{ ...article, inModel: ['EI₁ 30'], elements: of('a') }, 'demo:1 c1, door_fire: the model has « EI₁ 30 »'],
    'not-comparable': [{ ...article, reason: 'the model gives no value to compare', elements: of('a') }, 'demo:1 c1, door_fire: the model gives no value to compare'],
  };

  it.each(Object.entries(CASES))('%s', (kind, [report, text]) => {
    expect(wordReport({ kind: kind as ReportKind, ...report }, name)).toBe(`${kind.padEnd(26)}${text}`);
  });

  it('shows five, then how many more', () => {
    const report: Report = { kind: 'not-readable', limit: 1, property: 'layer', elements: of('a', 'b', 'c', 'd', 'e', 'f', 'g') };
    expect(wordReport(report, name)).toBe(`${'not-readable'.padEnd(26)}limits[1], layer: W1, W2, W3, W4, W5 and 2 more`);
    const values: Report = { kind: 'several-values', link: 'l', inModel: ['1', '2', '3', '4', '5', '6'], elements: of('a') };
    expect(wordReport(values, name)).toContain('« 5 » and 1 more (W1)');
  });

  it('says of an element without an id what it is', () => {
    expect(wordReport({ kind: 'element-without-article', elementKind: 'zone', elements: of('a') }, name)).toBe(`${'element-without-article'.padEnd(26)}zone: 1 element`);
    expect(wordReport({ kind: 'layer-without-article', elements: of('a') }, name)).toContain('no material: 1 element');
  });
});
