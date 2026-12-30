// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Pairing of the articles of two sources, such as a project and a new edition of its base. Rule order:
// a pair made by hand, then a link (`base_id`, or one of `links`, naming the other article),
// then the same `id` in the same scheme. Different schemes without a link pair only by hand.
// One partner per article; a rule never takes an article an earlier rule has paired.
//
// Id contract: ids are scheme-prefixed and unique within a side (the same id may occur on both
// sides). Results are deterministic: manual pairs are read last to first (the last pair naming an
// article wins) and may be written either way round ([left, right] or [right, left]; as written
// when both orientations fit). For a left article with several candidates on a rule, its own link
// (its `base_id` names the right article) comes before a reverse link (the right
// article's `base_id` names it), then the smallest right id (plain string order).
// The `base_id` rule runs first for two articles with one id, then for the others, then the rules of
// `links` in turn, then the same-id rule.

export interface SideArticle {
  id: string;
  scheme: string;
  /** `base_id` of the front matter, when the article was taken from another one. */
  baseId: string | null;
}

/** The id of the other article that an article names, or null. */
export type Link<A extends SideArticle = SideArticle> = (a: A) => string | null;

/** The articles by the id `key` gives them (none: left out), in order. */
function groupBy<A extends SideArticle>(list: readonly A[], key: Link<A>): Map<string, A[]> {
  const out = new Map<string, A[]>();
  for (const a of list) {
    const k = key(a);
    if (k === null) continue;
    const at = out.get(k);
    if (at) at.push(a);
    else out.set(k, [a]);
  }
  return out;
}

/** Left id → right id. `links`: what else a program records of an article that another was made from, by order of weight. */
export function pairArticles<A extends SideArticle>(
  left: readonly A[], right: readonly A[], manual: readonly (readonly [string, string])[], links: readonly Link<A>[] = [],
): Map<string, string> {
  const out = new Map<string, string>();
  const takenRight = new Set<string>();
  const leftById = new Map(left.map((a) => [a.id, a]));
  const rightById = new Map(right.map((a) => [a.id, a]));
  const add = (l: A, r: A): void => {
    out.set(l.id, r.id);
    takenRight.add(r.id);
  };

  for (let i = manual.length - 1; i >= 0; i--) {
    const [a, b] = manual[i]!;
    const [l, r] = leftById.has(a) && rightById.has(b) ? [leftById.get(a), rightById.get(b)] : [leftById.get(b), rightById.get(a)];
    if (l && r && !out.has(l.id) && !takenRight.has(r.id)) add(l, r);
  }
  /**
   * One rule, over an index of the right side. `own`: the right id the left article names;
   * `back`: the left id a right article names. A left article's own link comes first, then the
   * smallest right id among those that name it. `fits`: what else a pair must satisfy.
   */
  const rule = (own: Link<A>, back: Link<A> | null, fits: (l: A, r: A) => boolean = () => true): void => {
    const byId = groupBy(right, (r) => r.id);
    const byBack = back && groupBy(right, back);
    for (const list of byBack?.values() ?? []) list.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    for (const l of left) {
      if (out.has(l.id)) continue;
      const free = (r: A): boolean => !takenRight.has(r.id) && fits(l, r);
      const named = own(l);
      const best = (named === null ? undefined : byId.get(named)?.find(free)) ?? byBack?.get(l.id)?.find(free);
      if (best) add(l, best);
    }
  };
  // a copy keeps the id; another article beside it may follow the same base
  rule((l) => l.baseId, (r) => r.baseId, (l, r) => l.id === r.id);
  rule((l) => l.baseId, (r) => r.baseId);
  for (const link of links) rule(link, link);
  rule((l) => l.id, null, (l, r) => l.scheme === r.scheme);
  return out;
}

/** The partner of `id` on the other side, or null. */
export function pairFor(id: string, side: 'left' | 'right', pairs: ReadonlyMap<string, string>): string | null {
  if (side === 'left') return pairs.get(id) ?? null;
  for (const [l, r] of pairs) if (r === id) return l;
  return null;
}
