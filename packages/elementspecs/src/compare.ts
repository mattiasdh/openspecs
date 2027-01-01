// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the articles answer against what the model holds: the comparing reports (design of ElementSpecs, section 5).
import type { Doc } from 'openspecs-core/model/doc';
import { answerOf, compareAnswer, differentValues, type Answer, type Verdict } from './article.ts';
import type { ProjectArticle } from './checks.ts';
import type { Elements, Link } from './file.ts';
import type { ModelElement } from './list.ts';
import type { Reach } from './match.ts';
import { reachValues } from './posts.ts';
import type { ElementRef, Report } from './report.ts';
import { fold, SIZES, type PropertyValue } from './values.ts';

/** The links of a project with what they reach. */
export interface Linked {
  file: Elements;
  articles: readonly ProjectArticle[];
  doc: (id: string) => Doc | null;
  /** The links that have an article in the project. */
  links: readonly Link[];
  byLink: ReadonlyMap<Link, readonly Reach[]>;
  /** The elements that a link, or an earlier one of its group, could not be decided for. */
  undecided: ReadonlyMap<Link, readonly ModelElement[]>;
}

/** One property that `check` compares, and what came of it. */
export interface Checked {
  article: string;
  construct: string;
  property: string;
  /** Those that hold a value of `inModel`; where it says nothing of the model, all that were compared. */
  elements: readonly ModelElement[];
  /** The article gives a limit, as `<=`. */
  limit: boolean;
  verdict: Verdict;
}

export type Comparing = Linked & { compared: readonly Checked[] };

/** The value under `key`, made the first time. */
export function entry<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  let found = map.get(key);
  if (found === undefined) map.set(key, (found = make()));
  return found;
}

/** The elements as a report names them, each once: with its model where the file has several, as a guid may stand in two. */
export function refsOf(file: Elements, elements: Iterable<ModelElement>): ElementRef[] {
  return [...new Set(elements)].map(({ guid, model }) => ({ guid, ...(file.models.length > 1 && model && { model }) }));
}

const unitOf = (file: Elements, property: string): string | null => (SIZES.includes(property) ? 'mm' : (file.properties.get(property)?.unit ?? null));

const propertyOf = (file: Elements, property: string) => file.properties.get(property) ?? null;

interface Held { element: ModelElement; value: PropertyValue }

/** What the elements that the links reach hold for the property. */
const held = (ctx: Linked, links: readonly Link[], property: string): Held[] => links.flatMap((link) =>
  (ctx.byLink.get(link) ?? []).flatMap((r) => reachValues(ctx.file, r, property).map(({ value }) => ({ element: r.element, value }))));

const checking = (ctx: Linked, article: string): Link[] => ctx.links.filter((l) => l.check.size && l.articles.includes(article));

/** The elements whose value is one of those that the comparison names: each different value is compared on its own. */
function holding(file: Elements, property: string, answer: Answer, values: readonly Held[], named: readonly string[]): ModelElement[] {
  const wanted = new Set(named.map(fold));
  const known = new Map<string, boolean>();
  const holds = (value: PropertyValue): boolean => entry(known, JSON.stringify(value), () => {
    const one = compareAnswer(answer, propertyOf(file, property), unitOf(file, property), [value]);
    return 'agrees' in one && !one.agrees && one.inModel.some((v) => wanted.has(fold(v)));
  });
  return values.filter((h) => holds(h.value)).map((h) => h.element);
}

/** One property of one choice, with the values of all links that check it together; null where there is nothing to say. */
function comparison(ctx: Linked, doc: Doc, construct: string, property: string, links: readonly Link[]): Omit<Checked, 'article' | 'construct' | 'property'> | null {
  const all = held(ctx, links, property);
  const answer = answerOf(doc, construct);
  if (!all.length || !answer) return null;
  const limit = answer.kind === 'value' && answer.op !== '=';
  const applies = all.filter((h) => h.value.state !== 'none');
  if (!applies.length) {
    return { limit, elements: all.map((h) => h.element), verdict: { notComparable: 'the property does not apply to these elements' } };
  }
  // without a value to hold against it, `not-readable` or `unknown-value` says what is wrong
  if (!applies.some(({ value }) => value.state === 'empty' || (value.state === 'value' && value.known))) return null;
  // what may stand on an element that a link could not be decided for is not said to be missing
  const unsure = [...new Set(links.flatMap((l) => ctx.undecided.get(l) ?? []))].map((): PropertyValue => ({ state: 'unreadable' }));
  const verdict = compareAnswer(answer, propertyOf(ctx.file, property), unitOf(ctx.file, property), [...applies.map((h) => h.value), ...unsure]);
  const elements = 'agrees' in verdict && !verdict.agrees && verdict.inModel.length
    ? holding(ctx.file, property, answer, applies, verdict.inModel)
    : applies.map((h) => h.element);
  return { limit, elements, verdict };
}

/** By article in the order of the outline, then by what is checked in the order of the file. */
export function compare(ctx: Linked): Checked[] {
  return ctx.articles.flatMap(({ id }) => {
    const doc = ctx.doc(id);
    if (!doc) return [];
    const checked = new Map<string, { construct: string; property: string; links: Link[] }>();
    for (const link of checking(ctx, id)) {
      for (const [property, construct] of link.check) entry(checked, JSON.stringify([construct, property]), () => ({ construct, property, links: [] })).links.push(link);
    }
    return [...checked.values()].flatMap(({ construct, property, links }) => {
      const found = comparison(ctx, doc, construct, property, links);
      return found ? [{ article: id, construct, property, ...found }] : [];
    });
  });
}

const about = (file: Elements, { article, construct, property, elements }: Pick<Checked, 'article' | 'construct' | 'property' | 'elements'>) =>
  ({ article, construct, property, elements: refsOf(file, elements) });

export const valuesDiffer = ({ file, compared }: Comparing): Report[] => compared.flatMap((c) =>
  ('agrees' in c.verdict && !c.verdict.agrees ? [{ kind: 'values-differ', ...about(file, c), inArticle: c.verdict.inArticle, inModel: c.verdict.inModel }] : []));

/** By rule: a `check` property that does not divide the article, and holds more than one value. */
export function severalValues(ctx: Comparing): Report[] {
  // within a limit, values may differ; none at all is another matter
  const within = new Set(ctx.compared.filter((c) => c.limit && 'agrees' in c.verdict && c.verdict.agrees).map((c) => JSON.stringify([c.article, c.construct, c.property])));
  return ctx.articles.flatMap(({ id }) => checking(ctx, id).flatMap((link) => [...link.check].flatMap(([property, construct]): Report[] => {
    if (link.split.includes(property)) return [];
    const applies = held(ctx, [link], property).filter((h) => h.value.state !== 'none');
    if (within.has(JSON.stringify([id, construct, property])) && !applies.some((h) => h.value.state === 'empty')) return [];
    const inModel = differentValues(propertyOf(ctx.file, property), unitOf(ctx.file, property), applies.map((h) => h.value));
    if (inModel.length < 2) return [];
    return [{ kind: 'several-values', link: link.key, ...about(ctx.file, { article: id, construct, property, elements: applies.map((h) => h.element) }), inModel }];
  })));
}

export const decisionsOpen = ({ file, compared }: Comparing): Report[] =>
  compared.flatMap((c) => ('open' in c.verdict ? [{ kind: 'decision-open', ...about(file, c), inModel: c.verdict.open }] : []));

export const notComparables = ({ file, compared }: Comparing): Report[] =>
  compared.flatMap((c) => ('notComparable' in c.verdict ? [{ kind: 'not-comparable', ...about(file, c), reason: c.verdict.notComparable }] : []));
