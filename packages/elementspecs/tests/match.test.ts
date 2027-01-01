// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Which rules reach which elements: the shared cases (conformance/elements, 1xx), and what they do not show.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchElements, parseElements, readElementList, type Match, type ModelElement } from '../src/index.ts';

const DIR = join(import.meta.dirname, '../../../conformance/elements');
const CASES = readdirSync(DIR).filter((name) => name.startsWith('1')).sort();
const read = (name: string, file: string): string => readFileSync(join(DIR, name, file), 'utf8');

const guid = (e: ModelElement): string => e.guid;
const layers = (e: ModelElement, parts: readonly number[] | null): string => (parts ? `${e.guid}#${parts.join(',')}` : e.guid);

/** A match as `expected.json` writes it: `reached`, and of the rest what is not empty. */
function shape(m: Match): Record<string, unknown> {
  const reached: Record<string, string[]> = {};
  for (const r of m.reached) (reached[r.link.key] ??= []).push(layers(r.element, r.parts));
  const rest = {
    excluded: m.excluded.some((l) => l.length) ? m.excluded.map((l) => l.map(guid)) : [],
    undecided: m.undecided.map((u) => `${u.element.guid} ${u.property}`),
    noValue: m.noValue.map((n) => `${n.element.guid} ${n.property}`),
    alone: m.alone.map(guid),
    partsAlone: m.partsAlone.map((p) => layers(p.element, p.parts)),
  };
  return { reached, ...Object.fromEntries(Object.entries(rest).filter(([, list]) => list.length)) };
}

describe('the shared cases', () => {
  it('are there', () => expect(CASES.length).toBe(19));
  it.each(CASES)('%s', (name) => {
    const file = parseElements(read(name, '_elements.yaml'));
    const { articles, ...expected } = JSON.parse(read(name, 'expected.json')) as { articles?: string[] };
    const has = (article: string): boolean => articles?.includes(article) ?? true;
    expect(shape(matchElements(file, readElementList(read(name, 'elements.json'), file), has))).toEqual(expected);
  });
});

const HEAD = `spec_format: '1.0'
properties:
  fire:
    values:
      EI₁ 30:
      - EI30
      EI₁ 60:
      - EI60
  access:
  finish:
    empty:
    - sans finition
  rating:
    values:
      EI₁ 30:
      - EI30
    empty:
    - none
`;

/** The match of a file, given as what follows the properties, and a list of elements. */
function match(rules: string, ...elements: unknown[]): Match {
  const file = parseElements(HEAD + rules);
  return matchElements(file, readElementList(JSON.stringify({ spec_format: '1.0', elements }), file), () => true);
}

const door = (guid: string, values: Record<string, unknown>) => ({ guid, kind: 'door', values });
const wall = (guid: string, values: Record<string, unknown>, ...materials: (string | null)[]) =>
  ({ guid, kind: 'wall', values, parts: materials.map((material) => ({ material })) });

const link = (key: string, conditions: string, more = ''): string => `- key: ${key}\n  article: demo:${key}\n${more}  elements:\n    ${conditions}\n`;
const part = (key: string, conditions: string, material: string, group = 'g'): string =>
  link(key, conditions, `  group: ${group}\n  part:\n    material: ${material}\n`);

describe('a condition', () => {
  it('compares a text with a star with the value of the list, and a value that the list lacks as its own text', () => {
    const rules = `links:\n${link('any', 'fire: EI₁*')}${link('thirty', 'fire: ei30')}`;
    expect(shape(match(rules, door('a', { fire: 'EI30' }), door('b', { fire: 'EI2 30' })))).toEqual({
      reached: { any: ['a'], thirty: ['a'] }, alone: ['b'],
    });
  });
  it('asks for a stated value only where it does not take none', () => {
    const rules = `links:\n${link('a', "access:\n    - badge\n    - ''")}${link('b', "access: '*'")}`;
    expect(shape(match(rules, door('d', { access: null })))).toEqual({ reached: { a: ['d'] } });
  });
  it('reports each property that is empty where no other condition fails', () => {
    const rules = `links:\n${link('a', 'access: badge\n    finish: paint')}`;
    expect(shape(match(rules, door('d', { access: null, finish: null }), door('e', { access: null, finish: 'wood' }), door('f', { access: null })))).toEqual({
      reached: {}, noValue: ['d access', 'd finish'], alone: ['d', 'e', 'f'],
    });
  });
  it('reports no empty `build_up`: a basic wall has none', () => {
    const rules = `links:\n${link('a', 'kind: wall\n    build_up: Contour*\n    finish: paint')}`;
    expect(shape(match(rules, wall('w', { build_up: '', finish: null })))).toEqual({ reached: {}, alone: ['w'] });
  });
  it('asks a value through `part` only where a layer may be linked', () => {
    const rules = `links:\n${part('a', 'kind: wall\n    finish: paint', 'Tile*')}`;
    const m = match(rules, wall('brick', { finish: null }, 'Brick'), wall('tiled', { finish: null }, 'Tile'), { guid: 'unread', kind: 'wall', values: { finish: null } });
    expect(shape(m)).toEqual({ reached: {}, noValue: ['tiled finish', 'unread finish'], alone: ['brick', 'tiled', 'unread'] });
  });
  it('asks no value for layers that an earlier rule of the group may take', () => {
    const rules = `links:\n${part('a', 'access: badge', 'Tile*')}${part('b', 'finish: paint', 'Tile*')}`;
    expect(shape(match(rules, wall('w', { finish: null }, 'Tile')))).toEqual({ reached: {}, undecided: ['w access'] });
  });
  it('matches a text with a star against the spellings of a value too', () => {
    const rules = `links:\n${link('a', 'fire: EI30*')}`;
    expect(shape(match(rules, door('d', { fire: 'EI₁ 30' }), door('e', { fire: 'EI60' })))).toEqual({ reached: { a: ['d'] }, alone: ['e'] });
  });
  it('takes a text that means no value as none', () => {
    const rules = `links:\n${link('a', 'finish: Sans Finition')}${link('b', 'rating: none')}`;
    const m = match(rules, door('d', { finish: null, rating: 'none' }), door('e', { finish: 'sans finition', rating: 'EI30' }), door('f', { finish: 'paint', rating: 'EI30' }));
    expect(shape(m)).toEqual({ reached: { a: ['d', 'e'], b: ['d'] }, alone: ['f'] });
  });
  it('reports no empty value of a property where a rule of the same group matches', () => {
    const rules = `links:\n${link('a', 'access: badge', '  group: g\n')}${link('b', 'kind: door', '  group: g\n')}`;
    expect(shape(match(rules, door('d', { access: null })))).toEqual({ reached: { b: ['d'] } });
  });
  it('takes an empty default as one of the conditions of a rule', () => {
    const rules = `defaults:\n  finish: paint\nlinks:\n${link('a', 'kind: door')}`;
    expect(shape(match(rules, door('d', { finish: null }), door('e', {})))).toEqual({
      reached: {}, noValue: ['d finish'], undecided: ['e finish'], alone: ['d'],
    });
  });
});

describe('a limit', () => {
  it('that is undecided does not stop the element, and says which it is', () => {
    const rules = `limits:\n- exclude:\n    access: badge\nlinks:\n${link('a', 'kind: door')}`;
    const m = match(rules, door('d', {}));
    expect(shape(m)).toEqual({ reached: { a: ['d'] }, undecided: ['d access'] });
    expect(m.undecided).toEqual([{ element: m.reached[0]!.element, property: 'access', link: null, limit: 0 }]);
  });
  it('keeps an element that no rule reaches out of `alone` while it is undecided', () => {
    expect(shape(match('limits:\n- exclude:\n    access: badge\n', door('d', {})))).toEqual({ reached: {}, undecided: ['d access'] });
  });
});

describe('what is undecided', () => {
  it('is not said of a limit where another limit takes the element out', () => {
    const rules = `limits:\n- exclude:\n    access: badge\n- exclude:\n    kind: door\n`;
    const m = match(rules, door('d', {}));
    expect(shape(m)).toEqual({ reached: {}, excluded: [[], ['d']] });
  });
  it('is listed once per property and rule, with the rule', () => {
    const rules = `links:\n${link('a', 'access: badge\n    finish: paint')}${link('b', 'access: badge')}`;
    const m = match(rules, door('d', {}));
    expect(m.undecided.map((u) => [u.property, u.link?.key, u.limit])).toEqual([['access', 'a', null], ['finish', 'a', null], ['access', 'b', null]]);
  });
  it('keeps the layers that it would take from the later rules of its group, and no other', () => {
    const rules = `links:\n${part('a', 'access: badge', 'Tile*')}${part('b', 'kind: wall', "'*'")}${link('c', 'kind: wall', '  group: g\n')}`;
    const m = match(rules, wall('w', {}, 'Tile', 'Glue', 'Plaster'));
    expect(shape(m)).toEqual({ reached: { b: ['w#1,2'] }, undecided: ['w access'] });
  });
  it('is not said of a rule that finds no layer', () => {
    const rules = `links:\n${part('a', 'access: badge', 'Tile*')}${link('b', 'kind: wall', '  group: g\n')}`;
    expect(shape(match(rules, wall('w', {}, 'Plaster')))).toEqual({ reached: { b: ['w'] } });
  });
  it('leaves no layer alone that a rule without `part` may take', () => {
    const rules = `links:\n${part('a', 'kind: wall', 'Tile*')}${link('b', 'access: badge')}`;
    expect(shape(match(rules, wall('w', {}, 'Tile', 'Glue')))).toEqual({ reached: { a: ['w#0'] }, undecided: ['w access'] });
  });
  it('names the material of layers that are not readable along with what else is not', () => {
    const rules = `links:\n${part('a', 'access: badge', 'Tile*')}`;
    expect(shape(match(rules, { guid: 'w', kind: 'wall', values: {} }))).toEqual({ reached: {}, undecided: ['w access', 'w material'] });
  });
});

describe('a supplement', () => {
  const MAYBE = '  supplement: true\n';
  it('that is undecided keeps no layer from being left over', () => {
    const rules = `links:\n${part('a', 'kind: wall', 'Tile*')}${link('b', 'access: badge', MAYBE)}${part('c', 'finish: paint', "'*'", 'h')}  supplement: true\n`;
    const m = match(rules, wall('w', {}, 'Tile', 'Glue'));
    expect(shape(m)).toEqual({ reached: { a: ['w#0'] }, undecided: ['w access', 'w finish'], partsAlone: ['w#1'] });
  });
  it('on layers that are not readable does not keep an element out of `alone`', () => {
    const rules = `links:\n${part('a', 'kind: wall', 'Tile*')}  supplement: true\n`;
    expect(shape(match(rules, { guid: 'w', kind: 'wall', values: {} }))).toEqual({ reached: {}, undecided: ['w material'], alone: ['w'] });
  });
});

describe('layers', () => {
  const ONLY_MAYBE = `${part('a', 'access: badge', 'Tile*')}`;
  it('ends the group at a rule without `part` where earlier rules only may have taken a layer', () => {
    const rules = `links:\n${ONLY_MAYBE}${link('sys', 'kind: wall', '  group: g\n')}${part('c', 'kind: wall', "'*'")}`;
    expect(shape(match(rules, wall('w', {}, 'Tile', 'Glue')))).toEqual({ reached: {}, undecided: ['w access'] });
  });
  it('lists what that rule cannot read itself', () => {
    const rules = `links:\n${ONLY_MAYBE}${link('sys', 'finish: paint', '  group: g\n')}${part('c', 'kind: wall', "'*'")}`;
    expect(shape(match(rules, wall('w', {}, 'Tile', 'Glue')))).toEqual({ reached: {}, undecided: ['w access', 'w finish'] });
  });
  it('are not looked for on a kind without build-up', () => {
    const rules = `links:\n${part('a', 'access: badge', 'Tile*')}${part('b', 'finish: paint', "'*'")}${link('c', 'kind: door', '  group: g\n')}`;
    const m = match(rules, { guid: 'd', kind: 'door', values: {} }, { guid: 'e', kind: 'door', values: { finish: null }, parts: [{ material: 'Tile' }] });
    expect(shape(m)).toEqual({ reached: { c: ['d', 'e'] } });
  });
  it('passes over a rule without `part` once a layer is taken, and goes on with the group', () => {
    const rules = `links:\n${part('a', 'kind: wall', 'Tile*')}${link('b', 'kind: wall', '  group: g\n')}${part('c', 'kind: wall', 'Glue*')}`;
    expect(shape(match(rules, wall('w', {}, 'Tile', 'Glue')))).toEqual({ reached: { a: ['w#0'], c: ['w#1'] } });
  });
  it('are reached by each rule without a group', () => {
    const rules = `links:\n- key: a\n  article: demo:a\n  part:\n    material: Tile*\n  elements:\n    kind: wall\n`
      + "- key: b\n  article: demo:b\n  part:\n    material: ''\n  elements:\n    kind: wall\n"
      + "- key: c\n  article: demo:c\n  part:\n    material: '*'\n  elements:\n    kind: wall\n";
    expect(shape(match(rules, wall('w', {}, 'Tile', null)))).toEqual({ reached: { a: ['w#0'], b: ['w#1'], c: ['w#0'] } });
  });
});

describe('a value that the list lacks', () => {
  const unknown = (rules: string, ...elements: unknown[]): string[] => match(rules, ...elements).unknown.map((u) => `${u.element.guid} ${u.property}`);
  const odd = { id: 'a', fire: 'EI90' };

  it('is told where a link could use it: no other condition is no', () => {
    expect(unknown(`links:\n${link('k', "id: a\n    fire: EI30")}`, door('1', odd), door('2', { id: 'b', fire: 'EI90' }))).toEqual(['1 fire']);
    expect(unknown(`links:\n${link('k', "fire: '*'\n    id: b")}`, door('1', odd))).toEqual([]);
    expect(unknown(`links:\n${link('k', "fire: EI30\n    access: 'x'")}`, door('1', { fire: 'EI90', access: '' }), door('2', { fire: 'EI90' })))
      .toEqual(['1 fire', '2 fire']);
  });

  it('is told once, also for a rule behind the one of the group that takes the element', () => {
    const rules = `links:\n${link('plain', 'id: a', '  group: g\n')}${link('k', 'fire: EI30', '  group: g\n')}${link('l', 'fire: EI60')}`;
    expect(unknown(rules, door('1', odd))).toEqual(['1 fire']);
  });

  it('is not told through a part that takes no layer of the element', () => {
    const rules = `links:\n${part('k', 'fire: EI30', 'tile')}`;
    expect(unknown(rules, wall('1', odd, 'tile'), wall('2', odd, 'brick'), door('3', odd))).toEqual(['1 fire']);
  });
});
