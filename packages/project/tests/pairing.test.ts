// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { describe, expect, it } from 'vitest';
import { pairArticles as pair, pairFor, type SideArticle } from '../src/pairing.ts';

/** An article of a program that records, beside `base_id`, from which other article one was made. */
interface Made extends SideArticle { origin: string | null }
const pairArticles = (left: Made[], right: Made[], manual: [string, string][]) => pair(left, right, manual, [(a) => a.origin]);

const art = (id: string, o: Partial<Made> = {}): Made => ({ id, scheme: 'demo', baseId: null, origin: null, ...o });

describe('pairArticles', () => {
  it('links by base_id, either way round', () => {
    const m = pairArticles([art('p1', { baseId: 'm1' }), art('m2')], [art('m1'), art('p2', { baseId: 'm2' })], []);
    expect([...m]).toEqual([['p1', 'm1'], ['m2', 'p2']]);
  });
  it('links by what a program records itself, only when it says so', () => {
    expect(pair([art('a', { scheme: 'own' })], [art('b', { scheme: 'other', origin: 'a' })], []).size).toBe(0);
    expect([...pairArticles([art('a', { scheme: 'own' })], [art('b', { scheme: 'other', origin: 'a' })], [])]).toEqual([['a', 'b']]);
  });
  it('pairs the same id in the same scheme, never across schemes', () => {
    expect([...pairArticles([art('x')], [art('x')], [])]).toEqual([['x', 'x']]);
    expect(pairArticles([art('x', { scheme: 'demo' })], [art('x', { scheme: 'other' })], []).size).toBe(0);
  });
  it('a link wins over the same id', () => {
    const m = pairArticles([art('a', { baseId: 'b' }), art('c')], [art('a'), art('b')], []);
    expect(m.get('a')).toBe('b');
    expect(m.get('c')).toBeUndefined();
  });
  it('a manual pair pairs across schemes and overrides a rule', () => {
    const m = pairArticles([art('a', { scheme: 'own' }), art('x')], [art('b', { scheme: 'other' }), art('x')], [['x', 'b'], ['a', 'b']]);
    expect([...m]).toEqual([['a', 'b'], ['x', 'x']]);
    expect([...pairArticles([art('x')], [art('x'), art('y')], [['x', 'y']])]).toEqual([['x', 'y']]);
  });
  it('a manual pair naming an unknown article is ignored', () => {
    expect([...pairArticles([art('x')], [art('x')], [['x', 'gone'], ['gone', 'x']])]).toEqual([['x', 'x']]);
  });
  it('manual pairs: the last pair on an article wins', () => {
    const l = [art('a'), art('x')];
    const r = [art('b'), art('c'), art('x')];
    expect([...pairArticles(l, r, [['a', 'b'], ['a', 'c']])]).toEqual([['a', 'c'], ['x', 'x']]);
    expect([...pairArticles(l, r, [['a', 'c'], ['a', 'b']])]).toEqual([['a', 'b'], ['x', 'x']]);
    expect(pairArticles([art('a'), art('z')], [art('b')], [['a', 'b'], ['z', 'b']]).get('z')).toBe('b');
  });
  it('manual pairs: either orientation', () => {
    const m = pairArticles([art('a', { scheme: 'own' })], [art('b', { scheme: 'other' })], [['b', 'a']]);
    expect([...m]).toEqual([['a', 'b']]);
  });
  it('tie: an own link before a reverse link, then the smallest right id', () => {
    // a's own link names r9; r1 links back to a: the own link wins
    expect(pairArticles([art('a', { baseId: 'r9' })], [art('r1', { baseId: 'a' }), art('r9')], []).get('a')).toBe('r9');
    // without an own link the reverse link is used
    expect(pairArticles([art('a')], [art('r1', { baseId: 'a' })], []).get('a')).toBe('r1');
    // two right articles link back: the smallest id
    expect(pairArticles([art('a')], [art('r2', { baseId: 'a' }), art('r1', { baseId: 'a' })], []).get('a')).toBe('r1');
    expect(pairArticles([art('a')], [art('r2', { origin: 'a' }), art('r1', { origin: 'a' })], []).get('a')).toBe('r1');
  });
  it('one partner only', () => {
    const m = pairArticles([art('p1', { baseId: 'm' }), art('p2', { baseId: 'm' })], [art('m')], []);
    expect([...m]).toEqual([['p1', 'm']]);
  });
});

describe('pairFor', () => {
  it('looks up either side', () => {
    const m = new Map([['a', 'b']]);
    expect(pairFor('a', 'left', m)).toBe('b');
    expect(pairFor('b', 'right', m)).toBe('a');
    expect(pairFor('b', 'left', m)).toBeNull();
    expect(pairFor('z', 'right', m)).toBeNull();
  });
});

describe('two large libraries', () => {
  const N = 10_800;
  const side = (n: number, f: (i: number) => Partial<Made>): Made[] => Array.from({ length: n }, (_, i) => art(`x:${i}`, f(i)));

  it('pairs 10.800 with 10.800 articles in under a second', () => {
    const left = side(N, (i) => ({ id: `p:${i}`, baseId: i % 3 === 0 ? `s:${i}` : null, origin: i % 3 === 1 ? `s:${i}` : null }));
    const right = side(N, (i) => ({ id: `s:${i}`, baseId: i % 3 === 2 && i % 2 ? `p:${i}` : null })).reverse();
    const t = performance.now();
    const pairs = pairArticles(left, right, [['p:2', 's:8']]);
    expect(performance.now() - t).toBeLessThan(1000);
    expect(pairs.get('p:2')).toBe('s:8');
    expect(pairs.get('p:5')).toBe('s:5');
    expect(pairs.has('p:14')).toBe(false);
    expect(pairs.size).toBe(9001);
  });

  it('gives what the plain search over every pair gives', () => {
    let seed = 7;
    const rnd = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const pick = (): string | null => (rnd(3) ? `x:${rnd(12)}` : null);
    for (let round = 0; round < 500; round += 1) {
      const make = (): Made[] => side(12, () => ({ scheme: rnd(2) ? 'a' : 'b', baseId: pick(), origin: pick() })).filter(() => rnd(4) > 0);
      const [l, r] = [make(), make()];
      expect([...pairArticles(l, r, [])]).toEqual([...searched(l, r)]);
    }
  });
});

/** The rules as written, every pair looked at. */
function searched(left: Made[], right: Made[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  const rules: ((l: Made, r: Made) => 0 | 1 | null)[] = [
    (l, r) => (l.id !== r.id ? null : l.baseId === r.id ? 0 : r.baseId === l.id ? 1 : null),
    (l, r) => (l.baseId === r.id ? 0 : r.baseId === l.id ? 1 : null),
    (l, r) => (l.origin === r.id ? 0 : r.origin === l.id ? 1 : null),
    (l, r) => (l.id === r.id && l.scheme === r.scheme ? 0 : null),
  ];
  for (const rank of rules) {
    for (const l of left) {
      if (out.has(l.id)) continue;
      const best = right.filter((r) => !taken.has(r.id) && rank(l, r) !== null)
        .sort((x, y) => rank(l, x)! - rank(l, y)! || (x.id < y.id ? -1 : 1))[0];
      if (best) { out.set(l.id, best.id); taken.add(best.id); }
    }
  }
  return out;
}
