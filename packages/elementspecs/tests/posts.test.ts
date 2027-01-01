// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// How an article is divided into sub-posts by the properties of `split`.
import { describe, expect, it } from 'vitest';
import { matchElements, parseElements, readElementList, subPosts, type PostWords, type SubPost } from '../src/index.ts';
import { letterAt } from '../src/posts.ts';

const HEAD = `spec_format: '1.0'
properties:
  door_fire:
    values:
      EI₁ 30:
      - EI30
      EI₁ 60:
      - EI60
    empty:
    - sans exigence
  finish:
  acoustic:
    unit: dB
  ratio:
`;

/** A link on demo:55-10 for the elements whose id is its key. */
const link = (key: string, split: string[], article = 'demo:55-10'): string =>
  `- key: ${key}\n  article: ${article}\n  elements:\n    id: ${key}\n${split.length ? `  split:\n${split.map((p) => `  - ${p}\n`).join('')}` : ''}`;

let n = 0;
const door = (id: string, values: Record<string, unknown> = {}) => ({ guid: `d${++n}`, kind: 'door', values: { id, ...values } });

function divide(links: string, elements: unknown[], words?: PostWords): SubPost[] {
  const file = parseElements(`${HEAD}links:\n${links}`);
  const match = matchElements(file, readElementList(JSON.stringify({ spec_format: '1.0', elements }), file), () => true);
  return subPosts(file, match, 'demo:55-10', words);
}

const rows = (posts: SubPost[]) => posts.map((p) => [p.letter, p.label, p.reached.length]);
const labels = (posts: SubPost[]) => posts.map((p) => p.label);

describe('letterAt', () => {
  it('counts as the columns of a sheet do', () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(letterAt)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  });
});

describe('subPosts', () => {
  const rated = (door_fire: string | null, width: number) => door('a', { door_fire, width });

  it('gives one sub-post for each combination, in the order of the values', () => {
    const posts = divide(link('a', ['door_fire', 'width']), [
      rated(null, 830), rated('EI60', 930), rated('EI30', 1030), rated('EI30', 930), rated('sans exigence', 830), rated('EI₁ 30', 930.0000001),
      rated('', 830),
    ]);
    expect(rows(posts)).toEqual([
      ['A', 'EI₁ 30 · 930 mm', 2], ['B', 'EI₁ 30 · 1030 mm', 1], ['C', 'EI₁ 60 · 930 mm', 1], ['D', 'sans exigence · 830 mm', 3],
    ]);
    expect([...posts[0]!.values.keys()]).toEqual(['door_fire', 'width']);
    expect(posts[0]!.values.get('width')).toMatchObject({ state: 'value', number: 930 });
  });

  it('gives nothing for an article that no link reaches', () => {
    expect(divide(link('a', ['width']), [door('b')])).toEqual([]);
    expect(divide(link('a', ['width'], 'demo:other'), [door('a', { width: 930 })])).toEqual([]);
  });

  it('puts equal combinations of two links together, whatever the order of their split', () => {
    const posts = divide(link('a', ['door_fire', 'width']) + link('b', ['width', 'door_fire']), [
      door('b', { door_fire: 'EI30', width: 930 }), door('b', { door_fire: 'EI30', width: 830 }), door('a', { door_fire: 'EI30', width: 930 }),
    ]);
    expect(rows(posts)).toEqual([['A', 'EI₁ 30 · 830 mm', 1], ['B', 'EI₁ 30 · 930 mm', 2]]);
    expect(posts[1]!.reached.map((r) => r.link.key)).toEqual(['a', 'b']);
  });

  it('orders by the split of the first link, then by what the next adds', () => {
    const posts = divide(link('a', ['door_fire']) + link('b', ['width', 'door_fire']), [
      door('b', { door_fire: 'EI60', width: 830 }), door('b', { door_fire: 'EI30', width: 930 }), door('a', { door_fire: 'EI60' }),
      door('a', { door_fire: 'EI30' }),
    ]);
    // a combination without a property comes after those that have it
    expect(labels(posts)).toEqual(['EI₁ 30 · 930 mm', 'EI₁ 30', 'EI₁ 60 · 830 mm', 'EI₁ 60']);
  });

  it('keeps every reach of an element that two links reach', () => {
    const posts = divide(link('a', ['width']) + link('b', ['width']).replace('id: b', 'id: a'), [door('a', { width: 930 })]);
    expect(rows(posts)).toEqual([['A', '930 mm', 2]]);
  });

  it('gives the elements of a link without split no letter, last', () => {
    const posts = divide(link('a', []) + link('b', ['width']), [door('a', { width: 930 }), door('b'), door('b', { width: 930 })]);
    expect(rows(posts)).toEqual([['A', '930 mm', 1], ['B', 'not readable', 1], [null, '', 1]]);
    expect(posts.at(-1)!.values.size).toBe(0);
  });

  it('shows a value that cannot be read after the empty one, and does not apply as empty', () => {
    const posts = divide(link('a', ['door_fire']), [
      door('a'), door('a', { door_fire: null }), { ...door('a'), not_applicable: ['door_fire'] }, door('a', { door_fire: 'EI60' }),
    ]);
    expect(rows(posts)).toEqual([['A', 'EI₁ 60', 1], ['B', 'sans exigence', 2], ['C', 'not readable', 1]]);
    expect(posts[1]!.values.get('door_fire')).toEqual({ state: 'empty' });
  });

  it('takes the words of the caller where the property has none', () => {
    const words = { empty: 'geen waarde', unreadable: 'niet leesbaar' };
    expect(labels(divide(link('a', ['finish']), [door('a', { finish: null }), door('a')], words))).toEqual(['geen waarde', 'niet leesbaar']);
    expect(labels(divide(link('a', ['finish']), [door('a', { finish: null })]))).toEqual(['no value']);
  });

  it('orders texts without a list by code unit', () => {
    const finish = (f: string) => door('a', { finish: f });
    expect(labels(divide(link('a', ['finish']), [finish('oak'), finish('éclat'), finish('Pine')]))).toEqual(['Pine', 'oak', 'éclat']);
  });

  it('puts a value that the list lacks after those of the list', () => {
    const fire = (f: string) => door('a', { door_fire: f });
    const posts = divide(link('a', ['door_fire']), [fire('EI2 30'), fire('EI60'), fire('E 30'), fire('EI30')]);
    expect(labels(posts)).toEqual(['EI₁ 30', 'EI₁ 60', 'E 30', 'EI2 30']);
  });

  it('takes texts that the rules cannot tell apart as one, in a label that does not depend on the order of the list', () => {
    const finish = (f: string) => door('a', { finish: f });
    const given = [finish('chêne clair'), finish('Chêne  Clair'.normalize('NFD'))];
    for (const list of [given, [...given].reverse()]) expect(rows(divide(link('a', ['finish']), list))).toEqual([['A', 'Chêne  Clair', 2]]);
  });

  it('orders numbers ascending, each with its unit, and one number with a unit as one sub-post', () => {
    const acoustic = (a: unknown) => door('a', { acoustic: a });
    expect(rows(divide(link('a', ['acoustic']), [acoustic('100 dB'), acoustic(35), acoustic('35 dB'), acoustic('about 30'), acoustic(null)]))).toEqual([
      ['A', 'about 30', 1], ['B', '35 dB', 2], ['C', '100 dB', 1], ['D', 'no value', 1],
    ]);
  });

  it('takes a number without a unit as its text, so that codes stay apart, and orders it as a number', () => {
    const ratio = (r: unknown) => door('a', { ratio: r });
    const given = [ratio('10'), ratio('1.10'), ratio('01'), ratio('2'), ratio('1.1'), ratio(1), ratio('0,24'), ratio(0.24)];
    for (const list of [given, [...given].reverse()]) {
      expect(labels(divide(link('a', ['ratio']), list))).toEqual(['0,24', '0.24', '01', '1', '1.1', '1.10', '2', '10']);
    }
  });
});

describe('the thickness through part', () => {
  const file = parseElements(`spec_format: '1.0'
links:
- key: pir
  article: demo:55-10
  elements:
    id: w
  part:
    material: PIR
  split:
  - thickness
`);
  const wall = (guid: string, ...layers: (number | null)[]) =>
    ({ guid, kind: 'wall', values: { id: 'w', thickness: 340 }, parts: layers.map((thickness) => ({ material: 'PIR', thickness })) });

  it('is that of the layers, and divides a wall that has two of them', () => {
    const match = matchElements(file, readElementList(JSON.stringify({ spec_format: '1.0', elements: [wall('1', 120, 60, 120), wall('2', null)] }), file), () => true);
    const posts = subPosts(file, match, 'demo:55-10');
    expect(posts.map((p) => [p.label, p.reached.map((r) => [r.element.guid, r.parts])]))
      .toEqual([['60 mm', [['1', [1]]]], ['120 mm', [['1', [0, 2]]]], ['not readable', [['2', [0]]]]]);
  });
});
