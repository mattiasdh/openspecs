// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What model and specification do not agree on (design of ElementSpecs, sections 4.3 to 4.5 and 5).
import { keysOf, measureUse } from 'openspecs-core/measure';
import type { Codes } from 'openspecs-core/office';
import type { KnownPost } from 'openspecs-project/quantities';
import { docReader, type ProjectArticle } from './checks.ts';
import { compare, decisionsOpen, entry, notComparables, refsOf, severalValues, valuesDiffer, type Comparing } from './compare.ts';
import type { Elements, Link } from './file.ts';
import type { ModelElement } from './list.ts';
import { matchElements, type Match, type Reach } from './match.ts';
import { reachValues, subPosts, type PostWords, type SubPost } from './posts.ts';
import { fold, matchesText, valueOf, type Kind } from './values.ts';

export type ReportKind = 'element-without-article' | 'layer-without-article' | 'article-without-element' | 'unknown-value' | 'no-value' | 'not-readable'
  | 'rule-without-elements' | 'values-differ' | 'several-values' | 'counted-twice' | 'decision-open' | 'not-comparable';

/** An element as a report names it; `model` is left out where the file has one model. */
export interface ElementRef { guid: string; model?: string }

/** Data only, for a program to word; `reason` alone is a sentence. `limit`: the place of a limit in the file. */
export interface Report {
  kind: ReportKind; article?: string; link?: string; limit?: number; property?: string; construct?: string;
  elementKind?: Kind; id?: string; material?: string; value?: string; model?: string; storey?: string; reason?: string;
  inArticle?: string[]; inModel?: string[]; elements?: readonly ElementRef[];
}

export interface Comparison { match: Match; posts: ReadonlyMap<string, SubPost[]>; reports: Report[] }

/**
 * `words` of the sub-posts; `codes` of the units and natures of the project; `letters`, by article, those that its
 * quantity files hold (`knownPosts` of openspecs-project).
 */
export interface CompareOptions { words?: PostWords; codes?: Codes; letters?: ReadonlyMap<string, readonly KnownPost[]> }

interface Context extends Comparing {
  elements: readonly ModelElement[];
  match: Match;
  codes: Codes | undefined;
  /** By article, what its links reach. */
  byArticle: ReadonlyMap<string, readonly Reach[]>;
}

/**
 * By link, the elements that it, or an earlier link of its group, could not be decided for. Nothing definite is said
 * of such a link.
 */
function unsureLinks(file: Elements, match: Match): Map<Link, ModelElement[]> {
  const own = new Map<Link, ModelElement[]>();
  for (const { link, element } of match.undecided) if (link) entry(own, link, () => []).push(element);
  const groups = new Map<string, ModelElement[]>();
  const out = new Map<Link, ModelElement[]>();
  for (const link of file.links) {
    const earlier = link.group === null ? [] : (groups.get(link.group) ?? []);
    const all = [...earlier, ...(own.get(link) ?? [])];
    if (!all.length) continue;
    out.set(link, all);
    if (link.group !== null) groups.set(link.group, all);
  }
  return out;
}

function context(file: Elements, articles: readonly ProjectArticle[], elements: readonly ModelElement[], codes: Codes | undefined): Context {
  const ids = new Set(articles.map((a) => a.id));
  const match = matchElements(file, elements, (id) => ids.has(id));
  const byArticle = new Map<string, Reach[]>();
  const byLink = new Map<Link, Reach[]>();
  for (const reach of match.reached) {
    entry(byLink, reach.link, () => []).push(reach);
    for (const id of new Set(reach.link.articles)) entry(byArticle, id, () => []).push(reach);
  }
  const linked = { file, articles, doc: docReader(articles), links: file.links.filter((l) => l.articles.some((a) => ids.has(a))), byLink, undecided: unsureLinks(file, match) };
  return { ...linked, compared: compare(linked), elements, match, codes, byArticle };
}

/** Reports that gather elements: one for each key, in the order in which the keys come. `at` sorts them where that is not the order wanted. */
function gathering(file: Elements) {
  const found = new Map<string, { report: Report; at: number; elements: Set<ModelElement> }>();
  return {
    add(at: number, key: readonly unknown[], report: Report, element: ModelElement): void {
      entry(found, JSON.stringify([at, ...key]), () => ({ report, at, elements: new Set<ModelElement>() })).elements.add(element);
    },
    reports: (): Report[] => [...found.values()].sort((a, b) => a.at - b.at).map(({ report, elements }) => ({ ...report, elements: refsOf(file, elements) })),
  };
}

/** The text of a property of an element; undefined where it holds none. */
function textOf(file: Elements, e: ModelElement, property: string): string | undefined {
  const v = valueOf(file, e, property);
  return v.state === 'value' ? v.text.normalize('NFC') : undefined;
}

/** What tells elements apart in a report: the kind and the Element ID. The id of a zone is the number of its room. */
export function named(file: Elements, e: ModelElement): { elementKind: Kind; id?: string } {
  const id = e.kind === 'zone' ? undefined : textOf(file, e, 'id');
  return { elementKind: e.kind, ...(id !== undefined && { id }) };
}

// ------------------------------------------------------------------ reports

function elementsWithoutArticle({ file, match }: Context): Report[] {
  const out = gathering(file);
  for (const e of match.alone) {
    const of = named(file, e);
    out.add(0, [of.elementKind, of.id], { kind: 'element-without-article', ...of }, e);
  }
  return out.reports();
}

function layersWithoutArticle({ file, match }: Context): Report[] {
  const out = gathering(file);
  for (const { element, parts } of match.partsAlone) {
    for (const i of parts) {
      const material = element.parts?.[i]?.material?.normalize('NFC') ?? '';
      out.add(0, [fold(material)], { kind: 'layer-without-article', ...(material && { material }) }, element);
    }
  }
  return out.reports();
}

/** Whether the article asks for no element: it is named in `without_model`, has no measurement, or is for memory (PM). */
function needsNone({ file, doc, codes }: Context, { id, code }: ProjectArticle): boolean {
  if (file.withoutModel.some((w) => ('article' in w ? w.article === id : matchesText(w.code, code)))) return true;
  const d = doc(id);
  // of an article that cannot be read, nothing says that it is not measured
  if (!d) return false;
  const { list, used } = measureUse(d);
  return !list.length || (used !== null && keysOf(used, codes).nature === 'PM');
}

function articlesWithoutElement(ctx: Context): Report[] {
  const unsure = new Set([...ctx.undecided.keys()].flatMap((l) => l.articles));
  return ctx.articles.filter((a) => !ctx.byArticle.has(a.id) && !unsure.has(a.id) && !needsNone(ctx, a)).map((a) => ({ kind: 'article-without-element', article: a.id }));
}

/** Of the conditions, as the match found them, and of `split` and `check` on what the link reaches. */
function unknownValues({ file, elements, match, byLink }: Context): Report[] {
  const places = new Map([...file.properties].flatMap(([name, p], at) => (p.values ? [[name, at] as const] : [])));
  const lacking = new Map<ModelElement, Set<string>>();
  const add = (e: ModelElement, property: string): void => void entry(lacking, e, () => new Set<string>()).add(property);
  for (const { element, property } of match.unknown) add(element, property);
  for (const [link, reaches] of byLink) {
    for (const property of [...link.split, ...link.check.keys()].filter((p) => places.has(p))) {
      for (const { element } of reaches) {
        const v = valueOf(file, element, property);
        if (v.state === 'value' && !v.known) add(element, property);
      }
    }
  }
  const out = gathering(file);
  for (const e of elements) {
    for (const property of lacking.get(e) ?? []) {
      const value = textOf(file, e, property)!;
      out.add(places.get(property)!, [fold(value)], { kind: 'unknown-value', property, value }, e);
    }
  }
  return out.reports();
}

function noValues({ file, match }: Context): Report[] {
  const out = gathering(file);
  for (const { element, property } of match.noValue) {
    const of = named(file, element);
    out.add(0, [property, of.elementKind, of.id], { kind: 'no-value', property, ...of }, element);
  }
  return out.reports();
}

/** The rules that the match could not decide, and what `split` and `check` cannot read on linked elements. */
function notReadable({ file, match, byLink }: Context): Report[] {
  const out = gathering(file);
  const places = new Map(file.links.map((l, i) => [l, file.limits.length + i]));
  const add = (link: Link | null, limit: number | null, property: string, element: ModelElement): void => {
    const rule = link ? { link: link.key } : { limit: limit! };
    out.add(link ? places.get(link)! : limit!, [property], { kind: 'not-readable', property, ...rule }, element);
  };
  for (const { element, property, link, limit } of match.undecided) add(link, limit, property, element);
  for (const [link, reaches] of byLink) {
    for (const property of new Set([...link.split, ...link.check.keys()])) {
      for (const reach of reaches) {
        if (reachValues(file, reach, property).some(({ value }) => value.state === 'unreadable')) add(link, null, property, reach.element);
      }
    }
  }
  return out.reports();
}

const rulesWithoutElements = ({ links, byLink, undecided }: Context): Report[] =>
  links.filter((l) => !byLink.has(l) && !undecided.has(l)).map((l) => ({ kind: 'rule-without-elements', link: l.key }));

/** An article that gets a zone and another element on one storey of a model, or where neither has a storey that can be read. */
function countedTwice({ file, articles, elements, byArticle }: Context): Report[] {
  const reached = new Map<ModelElement, Set<string>>();
  for (const [article, reaches] of byArticle) for (const { element } of reaches) entry(reached, element, () => new Set<string>()).add(article);
  const places = new Map(articles.map((a, i) => [a.id, i]));
  const models = new Map(file.models.map((m, i) => [m.key, i]));
  const found = new Map<string, { article: string; model: string; storey: string | undefined; zones: number; elements: ModelElement[] }>();
  for (const e of elements) {
    const of = reached.get(e);
    if (!of) continue;
    const storey = textOf(file, e, 'storey');
    for (const article of of) {
      if (!places.has(article)) continue;
      const at = entry(found, JSON.stringify([article, e.model, storey]), () => ({ article, model: e.model, storey, zones: 0, elements: [] }));
      at.elements.push(e);
      if (e.kind === 'zone') at.zones += 1;
    }
  }
  return [...found.values()]
    .filter((f) => f.zones && f.zones < f.elements.length)
    .sort((a, b) => places.get(a.article)! - places.get(b.article)! || (models.get(a.model) ?? 0) - (models.get(b.model) ?? 0))
    .map(({ article, model, storey, elements: of }) =>
      ({ kind: 'counted-twice', article, ...(model && { model }), ...(storey !== undefined && { storey }), elements: refsOf(file, of) }));
}

/** In the order of `ReportKind`. */
const REPORTS: readonly ((ctx: Context) => Report[])[] = [
  elementsWithoutArticle, layersWithoutArticle, articlesWithoutElement, unknownValues, noValues, notReadable,
  rulesWithoutElements, valuesDiffer, severalValues, countedTwice, decisionsOpen, notComparables,
];

/** `articles`: those of the project, in the order of its outline. */
export function compareModel(file: Elements, articles: readonly ProjectArticle[], elements: readonly ModelElement[], options: CompareOptions = {}): Comparison {
  const ctx = context(file, articles, elements, options.codes);
  const posts = new Map(articles.flatMap(({ id }) => {
    const reached = ctx.byArticle.get(id);
    // only what reaches this article: `subPosts` would look through all of it again
    return reached ? [[id, subPosts(file, { ...ctx.match, reached }, id, options.words, options.letters?.get(id))] as const] : [];
  }));
  return { match: ctx.match, posts, reports: REPORTS.flatMap((report) => report(ctx)) };
}
