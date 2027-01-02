// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The checks against a project and the reports: the shared cases (conformance/elements, 2xx), and what they do not show.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { codesWith } from 'openspecs-core/office';
import { indexArticles, lotArticles, parseOutline, knownPosts, readQuantityFile } from 'openspecs-project';
import { describe, expect, it } from 'vitest';
import {
  checkElements, compareModel, elementTypes, parseElements, readElementList, type Comparison, type Described, type ElementType, type ModelElement, type ProjectArticle, type Report, type ReportKind,
} from '../src/index.ts';

const DIR = join(import.meta.dirname, '../../../conformance/elements');
const CASES = readdirSync(DIR).filter((name) => name.startsWith('2')).sort();
const read = (name: string, file: string): string => readFileSync(join(DIR, name, file), 'utf8');

/** The articles of the project of a case, in the order of the outline. */
function articlesOf(name: string): ProjectArticle[] {
  const outline = parseOutline(read(name, '_project.yaml'));
  const rels = outline.lots.flatMap(({ key }) => (existsSync(join(DIR, name, key)) ? readdirSync(join(DIR, name, key)).map((f) => `${key}/${f}`) : []));
  const index = indexArticles(rels.map((rel) => ({ rel, text: read(name, rel) })));
  return outline.lots.flatMap(lotArticles).map((id) => {
    const e = index.byId.get(id)!;
    const file = e.mainRel!;
    return { id, code: String(e.meta.code), title: e.title.fr!, file, text: read(name, file) };
  });
}

/** The letters of the quantity files of a case, where it has any. */
function lettersOf(name: string) {
  const folder = join(DIR, name, 'quantities');
  const files = existsSync(folder) ? readdirSync(folder) : [];
  return knownPosts(files.map((f) => ({ name: f, lines: readQuantityFile(f, read(name, `quantities/${f}`)) })));
}

const count = (elements: readonly ModelElement[]): number => new Set(elements).size;

const refs = (...ids: string[]) => ids.map((guid) => ({ guid }));

/** The sub-posts as `expected.json` writes them: letter, label and number of elements. */
const posts = (c: Comparison, ids: readonly string[]) =>
  Object.fromEntries(ids.map((id) => [id, c.posts.get(id)!.map((p) => [p.letter, p.label, count(p.reached.map((r) => r.element))])]));

/** The types of element as `expected.json` writes them, one for each way in which its elements are described. */
const types = (list: readonly ElementType[]) => {
  const given = (d: readonly Described[]) => d.map(({ article, supplement, posts: p }) => [article, supplement, p.map((x) => x.letter)]);
  return list.flatMap(({ kind, id, makeUps }) => makeUps.map((m) => ({
    kind,
    ...(id !== undefined && { id }),
    elements: m.elements.map((e) => e.guid),
    state: m.state,
    articles: given(m.articles),
    layers: m.layers && m.layers.map((l) => [l.material, l.thickness, l.state, given(l.articles)]),
  })));
};

describe('the shared cases', () => {
  it('are there', () => expect(CASES.length).toBe(31));
  it.each(CASES)('%s', (name) => {
    const file = parseElements(read(name, '_elements.yaml'));
    const articles = articlesOf(name);
    const expected = JSON.parse(read(name, 'expected.json')) as { issues: unknown[]; reports: Report[]; posts?: Record<string, unknown>; types?: unknown };
    const elements = readElementList(read(name, 'elements.json'), file);
    const comparison = compareModel(file, articles, elements, { letters: lettersOf(name) });
    expect(checkElements(file, articles).map(({ code, link, article }) => ({ code, link, article }))).toEqual(expected.issues);
    expect(comparison.reports).toEqual(expected.reports);
    if (expected.posts) expect(posts(comparison, Object.keys(expected.posts))).toEqual(expected.posts);
    if (expected.types) expect(types(elementTypes(file, elements, comparison))).toEqual(expected.types);
  });
});

const HEAD = `spec_format: '1.0'
models:
- key: a
- key: b
properties:
  fire:
    values:
      EI₁ 30:
      - EI30
      EI₁ 60:
      - EI60
    empty:
    - sans exigence
  finish:
`;

const CHOICE = '{choice#c1 sel=o1: o1=EI₁ 30 | o2=EI₁ 60}';

const text = (body: string, unit = 'pc', nature = 'QF'): string =>
  `---\nspec_format: '1.0'\nid: demo:x\n---\n\n## Description {#scope}\n\n${body}\n\n## Mesurage {#measure}\n\n- {measure#m1: Nombre | unit=${unit} | nature=${nature}}\n`;

const article = (id: string, t: string | null = text(CHOICE), code = '10.10'): ProjectArticle =>
  ({ id: `demo:${id}`, code, title: id, file: `lot-01/demo-${id}.fr.md`, text: t });

const link = (key: string, more = '', conditions = "id: 'a*'", of = 'x'): string =>
  `- key: ${key}\n  article: demo:${of}\n  elements:\n    ${conditions}\n${more}`;

const door = (guid: string, values: Record<string, unknown> = {}, more: Record<string, unknown> = {}) =>
  ({ guid, kind: 'door', values: { id: 'a', ...values }, ...more });

function run(rules: string, elements: unknown[], articles: ProjectArticle[] = [article('x')]) {
  const file = parseElements(HEAD + rules);
  const list = readElementList(JSON.stringify({ spec_format: '1.0', elements }), file);
  return { issues: checkElements(file, articles), ...compareModel(file, articles, list) };
}

const of = (reports: readonly Report[], kind: ReportKind): Report[] => reports.filter((r) => r.kind === kind);
const CHECK = '  check:\n    fire: c1\n';

describe('checkElements', () => {
  it('says which link and which article, in a message that names the place', () => {
    const { issues } = run(`links:\n${link('k', '  check:\n    fire: c9\n')}${link('l', '', 'id: a', 'gone')}`, []);
    expect(issues).toEqual([
      {
        code: 'E-ELEM-CHECK', level: 'error', file: '_elements.yaml', link: 'k', article: 'demo:x',
        message: "link 'k', check.fire: demo:x has no choice, fill or property 'c9' that can be read",
      },
      { code: 'E-ELEM-ARTICLE', level: 'error', file: '_elements.yaml', link: 'l', article: 'demo:gone', message: "link 'l': demo:gone is not in the project" },
    ]);
  });

  it('warns of a key that is not read', () => {
    const { issues } = run(`links:\n${link('k', '  parts:\n    material: T*\n')}without_model:\n- code: x\n  why: y\n`, []);
    const warning = { code: 'W-ELEM-KEY', level: 'warning', file: '_elements.yaml' };
    expect(issues).toEqual([
      { ...warning, link: 'k', message: "link 'k': key 'parts' is not read" },
      { ...warning, message: "without_model[0]: key 'why' is not read" },
    ]);
  });

  it('neither checks nor compares an article that cannot be read, and reports it without element', () => {
    for (const t of [null, ':::variant#v1\n\nnot closed\n']) {
      const out = run(`links:\n${link('k', CHECK)}`, [door('1', { fire: 'EI60' })], [article('x', t)]);
      expect([out.issues, out.reports]).toEqual([[], []]);
      expect(of(run('', [], [article('x', t)]).reports, 'article-without-element')).toHaveLength(1);
    }
  });
});

describe('compareModel', () => {
  it('leaves out an article whose code is named, and reads the natures of the project', () => {
    const file = parseElements(HEAD);
    const noted = [article('x', text('T', 'pc', 'memo'))];
    expect(compareModel(file, noted, []).reports).toHaveLength(1);
    expect(compareModel(file, noted, [], { codes: codesWith({}, { memo: 'PM' }) }).reports).toEqual([]);
    expect(run("without_model:\n- code: '10.*'\n", []).reports).toEqual([]);
    expect(run('without_model:\n- article: demo:X\n', []).reports).toHaveLength(1);
  });

  it('reports no value by property and Element ID', () => {
    const { reports } = run(`links:\n${link('k', '', 'fire: EI30')}`, [door('1', { fire: null }), door('2', { fire: '' }), door('3', { fire: null, id: 'b' })]);
    expect(of(reports, 'no-value')).toEqual([
      { kind: 'no-value', property: 'fire', elementKind: 'door', id: 'a', elements: refs('1', '2') },
      { kind: 'no-value', property: 'fire', elementKind: 'door', id: 'b', elements: refs('3') },
    ]);
  });

  it('reports a layer without article by material, each element once', () => {
    const wall = (guid: string, ...materials: (string | null)[]) => ({ guid, kind: 'wall', values: { id: 'a' }, parts: materials.map((material) => ({ material })) });
    const { reports } = run(`links:\n${link('k', '  part:\n    material: tile\n')}`, [wall('1', 'tile', 'glue', 'glue'), wall('2', 'tile', 'Glue', null)]);
    expect(of(reports, 'layer-without-article')).toEqual([
      { kind: 'layer-without-article', material: 'glue', elements: refs('1', '2') },
      { kind: 'layer-without-article', elements: refs('2') },
    ]);
  });

  it('reports an unknown value only for a property that a link uses, on what no limit takes out, each model apart', () => {
    const limits = 'limits:\n- exclude:\n    id: out\n';
    const elements = [
      door('1', { fire: 'EI90' }, { model: 'a' }), door('1', { fire: 'ei 90' }, { model: 'b' }), door('2', { fire: 'EI90', id: 'out' }),
    ];
    expect(of(run(`${limits}links:\n${link('k', CHECK)}`, elements).reports, 'unknown-value'))
      .toEqual([{ kind: 'unknown-value', property: 'fire', value: 'EI90', elements: [{ guid: '1', model: 'a' }, { guid: '1', model: 'b' }] }]);
    expect(of(run(`${limits}links:\n${link('k')}`, elements).reports, 'unknown-value')).toEqual([]);
  });

  it('gathers what cannot be read once by property and link or limit, with the elements of both', () => {
    const rules = `limits:\n- exclude:\n    finish: none\nlinks:\n${link('k', '  split:\n  - fire\n', "id: 'a*'\n    fire: '*'")}${link('l', '  split:\n  - fire\n')}`;
    const { reports } = run(rules, [door('1'), door('2', { fire: 'EI30' })]);
    expect(of(reports, 'not-readable')).toEqual([
      { kind: 'not-readable', property: 'finish', limit: 0, elements: refs('1', '2') },
      { kind: 'not-readable', property: 'fire', link: 'k', elements: refs('1') },
      { kind: 'not-readable', property: 'fire', link: 'l', elements: refs('1') },
    ]);
  });

  it('says nothing is missing while an undecided part rule of the group may hold it', () => {
    const rules = `links:\n${link('p', "  group: g\n  part:\n    material: tile\n", 'finish: x', 'y')}${link('k', `  group: g\n${CHECK}`)}`;
    const wall = (guid: string, fire: string, values: Record<string, unknown>) => ({ guid, kind: 'wall', values: { id: 'a', fire, ...values }, parts: [{ material: 'tile' }] });
    const choice = article('x', text('{choice#c1 sel=o1,o2: o1=EI₁ 30 | o2=EI₁ 60}'));
    const { reports } = run(rules, [wall('1', 'EI30', { finish: 'z' }), wall('2', 'EI60', {})], [article('y'), choice]);
    expect(reports.map((r) => r.kind)).toEqual(['not-readable']);
  });

  it('compares no article of which no value can be read and is known', () => {
    for (const values of [{}, { fire: 'EI90' }]) {
      const { reports } = run(`links:\n${link('k', CHECK)}`, [door('1', values)]);
      expect(reports.map((r) => r.kind)).toEqual([values.fire ? 'unknown-value' : 'not-readable']);
    }
  });

  it('compares with an empty value, and gives several values and a difference together', () => {
    const { reports } = run(`links:\n${link('k', CHECK)}`, [door('1', { fire: 'EI60' }), door('2', { fire: null })]);
    const about = { article: 'demo:x', construct: 'c1', property: 'fire' };
    expect(reports).toEqual([
      { kind: 'values-differ', ...about, inArticle: ['EI₁ 30'], inModel: ['EI₁ 60'], elements: refs('1') },
      { kind: 'several-values', link: 'k', ...about, inModel: ['EI₁ 60', ''], elements: refs('1', '2') },
    ]);
  });

  it('says what cannot be compared, and why', () => {
    const { reports } = run(`links:\n${link('k', CHECK)}`, [door('1', { fire: 'EI60' })], [article('x', text('{fill#c1=30: rf | op=~}'))]);
    expect(reports).toEqual([{
      kind: 'not-comparable', article: 'demo:x', construct: 'c1', property: 'fire', elements: refs('1'), reason: "has the op '~', which is not read",
    }]);
  });

  it('reports apart what cannot be compared, with its elements, and compares the others', () => {
    const atLeast = article('x', text('{prop#c1: rf | op=>= | value=35 | unit=dB}'));
    const rated = (...given: string[]) => run(`links:\n${link('k', CHECK.replace('fire', 'finish'))}`, given.map((finish, i) => door(String(i + 1), { finish })), [atLeast]);
    const about = { article: 'demo:x', construct: 'c1', property: 'finish' };
    const apart = (value: string, ...ids: string[]) =>
      ({ kind: 'not-comparable', ...about, elements: refs(...ids), reason: `the article says '35' and the model '${value}': one is a number, the other is not` });
    // without a unit of the property the numbers of the model are in none: one reason, one report
    const { reports } = rated('30', 'ca. 35', '31', 'ca. 35', 'about');
    expect(of(reports, 'not-comparable')).toEqual([
      { kind: 'not-comparable', ...about, elements: refs('1', '3'), reason: 'the article is in dB and the model in no unit' },
      apart('ca. 35', '2', '4'),
      apart('about', '5'),
    ]);
    expect(of(reports, 'values-differ')).toEqual([]);
    // nothing is left to compare: that is no report of its own
    expect(of(rated('about', '').reports, 'not-comparable')).toEqual([apart('about', '1')]);
  });

  it('reports a pair once where the article can be compared with none of the values', () => {
    const noted = article('x', text('{prop#c1: rf | op=>= | value=voir note | unit=dB}'));
    const { reports } = run(`links:\n${link('k', CHECK.replace('fire', 'finish'))}`, ['30', '31', 'ca. 35', ''].map((finish, i) => door(String(i + 1), { finish })), [noted]);
    expect(of(reports, 'not-comparable')).toEqual([{
      kind: 'not-comparable', article: 'demo:x', construct: 'c1', property: 'finish', elements: refs('1', '2', '3', '4'),
      reason: "the article says 'voir note' and the model '30': one is a number, the other is not",
    }]);
  });

  it('reports several values within a limit where one of them cannot be compared with it', () => {
    const atMost = article('x', text('{prop#c1: rf | op=<= | value=40 | unit=dB}'));
    const { reports } = run(`links:\n${link('k', CHECK.replace('fire', 'finish'))}`, [door('1', { finish: '30 mm' }), door('2', { finish: 'about' })], [atMost]);
    expect(reports.map((r) => r.kind)).toEqual(['several-values', 'not-comparable', 'not-comparable']);
  });

  it('says nothing to be lacking in the model beside a value that cannot be compared', () => {
    const both = article('x', text('{choice#c1 multi sel=o1,o2: o1=930 mm | o2=830 mm}'));
    const { reports } = run(`links:\n${link('k', CHECK.replace('fire', 'finish'))}`, [door('1', { finish: '1.000' }), door('2', { finish: 'wide' })], [both]);
    expect(of(reports, 'values-differ')).toEqual([
      { kind: 'values-differ', article: 'demo:x', construct: 'c1', property: 'finish', inArticle: [], inModel: ['wide'], elements: refs('2') },
    ]);
    expect(of(reports, 'not-comparable').map((r) => r.elements)).toEqual([refs('1')]);
  });

  it('counts twice only a zone and another element on one storey of one model', () => {
    const at = (guid: string, kind: string, model: string, storey: string | null) => ({ guid, kind, model, values: { id: 'a', storey } });
    const twice = (...elements: unknown[]) => of(run(`links:\n${link('k')}`, elements).reports, 'counted-twice');
    expect(twice(at('1', 'zone', 'a', '00'), at('2', 'wall', 'b', '00'), at('3', 'wall', 'a', '01'))).toEqual([]);
    expect(twice(at('1', 'zone', 'a', null), at('2', 'wall', 'a', '00'))).toEqual([]);
    expect(twice(at('1', 'zone', 'b', '00'), at('2', 'wall', 'b', '00'), at('3', 'zone', 'a', '00'), at('4', 'slab', 'a', '00'))).toEqual([
      { kind: 'counted-twice', article: 'demo:x', model: 'a', storey: '00', elements: [{ guid: '3', model: 'a' }, { guid: '4', model: 'a' }] },
      { kind: 'counted-twice', article: 'demo:x', model: 'b', storey: '00', elements: [{ guid: '1', model: 'b' }, { guid: '2', model: 'b' }] },
    ]);
  });

  it('gives the sub-posts of the articles that are reached, with the words of the caller', () => {
    const file = parseElements(`${HEAD}links:\n${link('k', '  split:\n  - fire\n')}`);
    const list = readElementList(JSON.stringify({ spec_format: '1.0', elements: [door('1')] }), file);
    const { posts: found } = compareModel(file, [article('y'), article('x')], list, { words: { empty: 'geen', unreadable: 'onleesbaar' } });
    expect([...found].map(([id, p]) => [id, p.map((x) => x.label)])).toEqual([['demo:x', ['onleesbaar']]]);
  });
});

/** 100 links, each with its own id, that split and check. */
const manyLinks = (n: number) =>
  parseElements(`${HEAD}links:\n${Array.from({ length: n }, (_, i) => link(`k${i}`, `  split:\n  - fire\n  - width\n${CHECK}`, `id: 'D${i}_*'`, `x${i}`)).join('')}`);

const ARTICLES = Array.from({ length: 100 }, (_, i) => article(`x${i}`));

const manyDoors = (n: number): ModelElement[] =>
  Array.from({ length: n }, (_, i) => ({
    guid: `g${i}`, model: 'a', kind: 'door', notApplicable: new Set<string>(), parts: null,
    values: new Map<string, string | number>([['id', `D${i % 101}_${i}`], ['fire', i % 3 ? 'EI30' : 'EI60'], ['width', 830 + (i % 4) * 100], ['storey', '00']]),
  }));

describe('the size of a real model', () => {
  it('compares 20.000 elements with 100 links in less than 3 seconds', () => {
    const file = manyLinks(100);
    const doors = manyDoors(20_000);
    const t = performance.now();
    const { reports } = compareModel(file, ARTICLES, doors);
    expect(performance.now() - t).toBeLessThan(3000);
    expect(of(reports, 'values-differ')).toHaveLength(100);
  });
});
