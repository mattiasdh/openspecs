// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The specification by element: each type of element with the articles that describe it (section 9.1 of the format).
import { entry } from './compare.ts';
import type { Elements } from './file.ts';
import type { ModelElement } from './list.ts';
import type { SubPost } from './posts.ts';
import { named, type Comparison } from './report.ts';
import { fold, KINDS, rounded, type Kind } from './values.ts';

/** An article of an element or a layer. `supplement`: only links that are supplements lead to it. */
export interface Described {
  article: string;
  supplement: boolean;
  /** The sub-posts in which the elements stand, in their order; the one without a letter holds what is not divided. */
  posts: readonly SubPost[];
}

/** `open`: no article describes it. `undecided`: a rule that may do so could not be decided. */
export type State = 'described' | 'open' | 'undecided';

/** `state` is null where the element as a whole is described, or not at all: nothing is said of the layer then. */
export interface Layer { material: string | null; thickness: number | null; articles: readonly Described[]; state: State | null }

/** Elements of one type that the same articles describe in the same way. */
export interface MakeUp {
  elements: readonly ModelElement[];
  /** Those of the element as a whole, in the order of the outline. */
  articles: readonly Described[];
  /** In the order of the list; null where no link takes a layer. */
  layers: readonly Layer[] | null;
  state: State;
}

/** The elements of one kind and Element ID; all zones are one type. */
export interface ElementType { kind: Kind; id?: string; makeUps: readonly MakeUp[] }

/** What one link, through one sub-post, gives an element. */
interface Given { article: string; post: SubPost; parts: readonly number[] | null; supplement: boolean }

/** The articles in the order of the outline, in which `given` stands. */
function describedBy(given: readonly Given[]): Described[] {
  const out = new Map<string, { article: string; supplement: boolean; posts: SubPost[] }>();
  for (const { article, post, supplement } of given) {
    const d = entry(out, article, () => ({ article, supplement: true, posts: [] }));
    d.supplement &&= supplement;
    if (!d.posts.includes(post)) d.posts.push(post);
  }
  return [...out.values()];
}

function makeUpOf(e: ModelElement, given: readonly Given[], undecided: boolean, left: readonly number[]): MakeUp {
  const whole = given.filter((g) => g.parts === null);
  const main = given.some((g) => !g.supplement);
  const byLayer = main && !whole.some((g) => !g.supplement);
  const layers = given.length === whole.length ? null : e.parts!.map(({ material, thickness }, i): Layer => {
    const articles = describedBy(given.filter((g) => g.parts?.includes(i)));
    const state = articles.some((a) => !a.supplement) ? 'described' : left.includes(i) ? 'open' : byLayer ? 'undecided' : null;
    return { material: material?.normalize('NFC') || null, thickness: thickness === null ? null : rounded(thickness), articles, state };
  });
  return { elements: [e], articles: describedBy(whole), layers, state: main ? 'described' : undecided ? 'undecided' : 'open' };
}

/** What makes two elements of one type the same: the articles and the layers, not the sub-posts. */
function sameness({ articles, layers, state }: MakeUp): string {
  const ids = (list: readonly Described[]) => list.map((d) => [d.article, d.supplement]);
  return JSON.stringify([state, ids(articles), layers?.map((l) => [fold(l.material ?? ''), l.thickness, l.state, ids(l.articles)])]);
}

/** The sub-posts of elements with the same articles, taken together. */
function joined(list: readonly (readonly Described[])[], order: ReadonlyMap<SubPost, number>): Described[] {
  return list[0]!.map((d, i) => ({ ...d, posts: [...new Set(list.flatMap((one) => one[i]!.posts))].sort((a, b) => order.get(a)! - order.get(b)!) }));
}

function join(list: readonly MakeUp[], order: ReadonlyMap<SubPost, number>): MakeUp {
  const first = list[0]!;
  return {
    elements: list.flatMap((m) => m.elements),
    articles: joined(list.map((m) => m.articles), order),
    layers: first.layers && first.layers.map((l, i) => ({ ...l, articles: joined(list.map((m) => m.layers![i]!.articles), order) })),
    state: first.state,
  };
}

const compare = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1);

/** By Element ID, so that the elements of one class stand together; those without one come last, and zones after them. */
function inOrder(a: ElementType, b: ElementType): number {
  const last = (t: ElementType): number => (t.kind === 'zone' ? 2 : t.id === undefined ? 1 : 0);
  return last(a) - last(b) || compare(a.id ?? '', b.id ?? '') || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind);
}

/** `comparison`: that of these elements. What a limit leaves out is no part of it. */
export function elementTypes(file: Elements, elements: readonly ModelElement[], { match, posts }: Comparison): ElementType[] {
  const given = new Map<ModelElement, Given[]>();
  const order = new Map<SubPost, number>();
  for (const [article, list] of posts) {
    for (const post of list) {
      order.set(post, order.size);
      for (const { link, element, parts } of post.reached) entry(given, element, () => []).push({ article, post, parts, supplement: link.supplement });
    }
  }
  const out = new Set(match.excluded.flat());
  const undecided = new Set(match.undecided.filter((u) => !u.link?.supplement).map((u) => u.element));
  const left = new Map(match.partsAlone.map(({ element, parts }) => [element, parts]));
  const types = new Map<string, { type: { kind: Kind; id?: string }; makeUps: Map<string, MakeUp[]> }>();
  for (const e of elements) {
    if (out.has(e)) continue;
    const { elementKind: kind, id } = named(file, e);
    const made = makeUpOf(e, given.get(e) ?? [], undecided.has(e), left.get(e) ?? []);
    const { makeUps } = entry(types, JSON.stringify([kind, id]), () => ({ type: { kind, ...(id !== undefined && { id }) }, makeUps: new Map() }));
    entry(makeUps, sameness(made), () => []).push(made);
  }
  return [...types.values()].map(({ type, makeUps }) => ({ ...type, makeUps: [...makeUps.values()].map((list) => join(list, order)) })).sort(inOrder);
}
