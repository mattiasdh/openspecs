// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What model and specification do not agree on (design of ElementSpecs, sections 4.3 to 4.5 and 5).
import { isLumpSum, keysOf, measureUse } from 'openspecs-core/measure';
import type { Doc } from 'openspecs-core/model/doc';
import { answerOf, compareAnswer, type Verdict } from './article.ts';
import { docReader, type ProjectArticle } from './checks.ts';
import type { Elements, Link } from './file.ts';
import type { ModelElement } from './list.ts';
import { matchElements, type Match, type Reach } from './match.ts';
import { subPosts, type PostWords, type SubPost } from './posts.ts';
import { fold, matchesText, SIZES, valueOf, type PropertyValue } from './values.ts';

export type ReportKind = 'element-without-article' | 'layer-without-article' | 'article-without-element' | 'unknown-value' | 'no-value' | 'not-readable'
  | 'rule-without-elements' | 'values-differ' | 'several-values' | 'counted-twice' | 'decision-open' | 'not-comparable';

/** Data only, for a program to word; `reason` alone is a sentence. `elements`: guids, each once. */
export interface Report {
  kind: ReportKind; article?: string; link?: string; property?: string; construct?: string;
  id?: string; material?: string; value?: string; model?: string; storey?: string; reason?: string;
  inArticle?: string[]; inModel?: string[]; elements?: string[];
}

export interface Comparison { match: Match; posts: ReadonlyMap<string, SubPost[]>; reports: Report[] }

// ------------------------------------------------------------------ what the reports are made of

/** One property that `check` compares, with the elements of the links that name it. */
interface Checked { article: string; construct: string; property: string; elements: readonly ModelElement[] }

interface Context {
  file: Elements;
  articles: readonly ProjectArticle[];
  elements: readonly ModelElement[];
  match: Match;
  doc: (id: string) => Doc | null;
  /** The links that have an article in the project. */
  links: readonly Link[];
  /** By article, what its links reach. */
  byArticle: ReadonlyMap<string, readonly Reach[]>;
  byLink: ReadonlyMap<Link, readonly ModelElement[]>;
  compared: readonly (Checked & { verdict: Verdict })[];
}

const guids = (elements: Iterable<ModelElement>): string[] => [...new Set(Array.from(elements, (e) => e.guid))];

/** The value under `key`, made the first time. */
function entry<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  let found = map.get(key);
  if (found === undefined) map.set(key, (found = make()));
  return found;
}

/** Reports that gather elements: one for each key, in the order in which the keys come. `at` sorts them where that is not the order wanted. */
function gathering() {
  const found = new Map<string, { report: Report; at: number; elements: Set<string> }>();
  return {
    add(at: number, key: readonly unknown[], report: Report, element: ModelElement): void {
      entry(found, JSON.stringify([at, ...key]), () => ({ report, at, elements: new Set<string>() })).elements.add(element.guid);
    },
    reports: (): Report[] => [...found.values()].sort((a, b) => a.at - b.at).map(({ report, elements }) => ({ ...report, elements: [...elements] })),
  };
}

/** The text of a property of an element; undefined where it holds none. */
function textOf(file: Elements, e: ModelElement, property: string): string | undefined {
  const v = valueOf(file, e, property);
  return v.state === 'value' ? v.text.normalize('NFC') : undefined;
}

/** What the elements hold for the property, without those to which it does not apply. */
function held(file: Elements, elements: readonly ModelElement[], property: string): { elements: ModelElement[]; values: PropertyValue[] } {
  const all = elements.map((e) => ({ e, v: valueOf(file, e, property) })).filter(({ v }) => v.state !== 'none');
  return { elements: all.map(({ e }) => e), values: all.map(({ v }) => v) };
}

const unitOf = (file: Elements, property: string): string | null => (SIZES.includes(property) ? 'mm' : (file.properties.get(property)?.unit ?? null));

/** The different values, as a comparison writes and orders them; '' for none. A value that the list lacks is one too. */
function different(file: Elements, property: string, values: readonly PropertyValue[]): string[] {
  const known = values.map((v) => (v.state === 'value' ? { ...v, known: true } : v));
  const shown = compareAnswer({ kind: 'open', offered: [] }, file.properties.get(property) ?? null, unitOf(file, property), known) as { open: string[] };
  return values.some((v) => v.state === 'empty') ? [...shown.open, ''] : shown.open;
}

const reachedBy = (ctx: Pick<Context, 'byLink'>, links: readonly Link[]): ModelElement[] => [...new Set(links.flatMap((l) => ctx.byLink.get(l) ?? []))];

const checking = (ctx: Pick<Context, 'links'>, article: string): Link[] => ctx.links.filter((l) => l.check.size && l.articles.includes(article));

/** By article in the order of the outline, then by what is checked in the order of the file. */
function compare(ctx: Omit<Context, 'compared'>): Context['compared'] {
  return ctx.articles.flatMap(({ id }) => {
    const doc = ctx.doc(id);
    if (!doc) return [];
    const checked = new Map<string, { construct: string; property: string; links: Link[] }>();
    for (const link of checking(ctx, id)) {
      for (const [property, construct] of link.check) entry(checked, JSON.stringify([construct, property]), () => ({ construct, property, links: [] })).links.push(link);
    }
    return [...checked.values()].flatMap(({ construct, property, links }) => {
      const { elements, values } = held(ctx.file, reachedBy(ctx, links), property);
      // without a value to hold against it, `not-readable` or `unknown-value` says what is wrong
      if (!values.some((v) => v.state === 'empty' || (v.state === 'value' && v.known))) return [];
      const answer = answerOf(doc, construct);
      if (!answer) return [];
      const verdict = compareAnswer(answer, ctx.file.properties.get(property) ?? null, unitOf(ctx.file, property), values);
      return [{ article: id, construct, property, elements, verdict }];
    });
  });
}

function context(file: Elements, articles: readonly ProjectArticle[], elements: readonly ModelElement[]): Context {
  const ids = new Set(articles.map((a) => a.id));
  const match = matchElements(file, elements, (id) => ids.has(id));
  const byArticle = new Map<string, Reach[]>();
  const byLink = new Map<Link, ModelElement[]>();
  for (const reach of match.reached) {
    entry(byLink, reach.link, () => []).push(reach.element);
    for (const id of new Set(reach.link.articles)) entry(byArticle, id, () => []).push(reach);
  }
  const ctx = { file, articles, elements, match, doc: docReader(articles), links: file.links.filter((l) => l.articles.some((a) => ids.has(a))), byArticle, byLink };
  return { ...ctx, compared: compare(ctx) };
}

// ------------------------------------------------------------------ reports

function elementsWithoutArticle({ file, match }: Context): Report[] {
  const out = gathering();
  for (const e of match.alone) {
    const id = textOf(file, e, 'id');
    out.add(0, [id], { kind: 'element-without-article', ...(id !== undefined && { id }) }, e);
  }
  return out.reports();
}

function layersWithoutArticle({ match }: Context): Report[] {
  const out = gathering();
  for (const { element, parts } of match.partsAlone) {
    for (const i of parts) {
      const material = element.parts?.[i]?.material?.normalize('NFC') ?? '';
      out.add(0, [fold(material)], { kind: 'layer-without-article', ...(material && { material }) }, element);
    }
  }
  return out.reports();
}

/** Whether the article asks for no element: it is named in `without_model`, or nothing of it is measured on a model. */
function needsNone({ file, doc }: Context, { id, code }: ProjectArticle): boolean {
  if (file.withoutModel.some((w) => ('article' in w ? w.article === id : matchesText(w.code, code)))) return true;
  const d = doc(id);
  // of an article that cannot be read, nothing says that it is not measured
  if (!d) return false;
  const { used } = measureUse(d);
  return !used || keysOf(used).nature === 'PM' || isLumpSum(used);
}

const articlesWithoutElement = (ctx: Context): Report[] =>
  ctx.articles.filter((a) => !ctx.byArticle.has(a.id) && !needsNone(ctx, a)).map((a) => ({ kind: 'article-without-element', article: a.id }));

/** The properties that a condition, `split` or `check` of a link names. */
const namedBy = (file: Elements, link: Link): string[] => [...file.defaults.keys(), ...link.elements.keys(), ...link.split, ...link.check.keys()];

/** On the elements that no limit takes out. */
function unknownValues({ file, elements, match, links }: Context): Report[] {
  const listed = [...file.properties].filter(([, p]) => p.values).map(([name]) => name);
  const named = new Set(links.flatMap((l) => namedBy(file, l)));
  const used = new Map(listed.flatMap((name, at) => (named.has(name) ? [[name, at] as const] : [])));
  const excluded = new Set(match.excluded.flat());
  const out = gathering();
  for (const e of elements) {
    if (excluded.has(e)) continue;
    // by what the element holds, not by all that the links name
    for (const property of e.values.keys()) {
      const at = used.get(property);
      if (at === undefined) continue;
      const v = valueOf(file, e, property);
      if (v.state === 'value' && !v.known) out.add(at, [fold(v.text)], { kind: 'unknown-value', property, value: v.text.normalize('NFC') }, e);
    }
  }
  return out.reports();
}

function noValues({ file, match }: Context): Report[] {
  const out = gathering();
  for (const { element, property } of match.noValue) {
    const id = textOf(file, element, 'id');
    out.add(0, [property, id], { kind: 'no-value', property, ...(id !== undefined && { id }) }, element);
  }
  return out.reports();
}

/** The rules that the match could not decide, and what `split` and `check` cannot read on linked elements. */
function notReadable({ file, match, byLink }: Context): Report[] {
  const out = gathering();
  const places = new Map(file.links.map((l, i) => [l, file.limits.length + i]));
  const add = (link: Link | null, limit: number | null, property: string, element: ModelElement): void => {
    out.add(link ? places.get(link)! : limit!, [property], { kind: 'not-readable', property, ...(link && { link: link.key }) }, element);
  };
  for (const { element, property, link, limit } of match.undecided) add(link, limit, property, element);
  for (const [link, elements] of byLink) {
    for (const property of new Set([...link.split, ...link.check.keys()])) {
      for (const e of elements) if (valueOf(file, e, property).state === 'unreadable') add(link, null, property, e);
    }
  }
  return out.reports();
}

const rulesWithoutElements = ({ links, byLink }: Context): Report[] =>
  links.filter((l) => !byLink.has(l)).map((l) => ({ kind: 'rule-without-elements', link: l.key }));

const about = ({ article, construct, property, elements }: Checked) => ({ article, construct, property, elements: guids(elements) });

const valuesDiffer = ({ compared }: Context): Report[] => compared.flatMap((c) =>
  ('agrees' in c.verdict && !c.verdict.agrees ? [{ kind: 'values-differ', ...about(c), inArticle: c.verdict.inArticle, inModel: c.verdict.inModel }] : []));

/** By rule: a `check` property that does not divide the article, and holds more than one value. */
function severalValues(ctx: Context): Report[] {
  return ctx.articles.flatMap(({ id }) => checking(ctx, id).flatMap((link) => [...link.check].flatMap(([property, construct]): Report[] => {
    if (link.split.includes(property)) return [];
    const { elements, values } = held(ctx.file, reachedBy(ctx, [link]), property);
    const inModel = different(ctx.file, property, values);
    return inModel.length > 1 ? [{ kind: 'several-values', link: link.key, ...about({ article: id, construct, property, elements }), inModel }] : [];
  })));
}

/** An article that gets a zone and another element on one storey of a model. */
function countedTwice({ file, articles, elements, byArticle }: Context): Report[] {
  const reached = new Map<ModelElement, Set<string>>();
  for (const [article, reaches] of byArticle) for (const { element } of reaches) entry(reached, element, () => new Set<string>()).add(article);
  const places = new Map(articles.map((a, i) => [a.id, i]));
  const models = new Map(file.models.map((m, i) => [m.key, i]));
  const found = new Map<string, { article: string; model: string; storey: string; zones: number; elements: ModelElement[] }>();
  for (const e of elements) {
    const storey = reached.has(e) ? textOf(file, e, 'storey') : undefined;
    if (storey === undefined) continue;
    for (const article of reached.get(e)!) {
      if (!places.has(article)) continue;
      const at = entry(found, JSON.stringify([article, e.model, storey]), () => ({ article, model: e.model, storey, zones: 0, elements: [] }));
      at.elements.push(e);
      if (e.kind === 'zone') at.zones += 1;
    }
  }
  return [...found.values()]
    .filter((f) => f.zones && f.zones < f.elements.length)
    .sort((a, b) => places.get(a.article)! - places.get(b.article)! || (models.get(a.model) ?? 0) - (models.get(b.model) ?? 0))
    .map(({ article, model, storey, elements: of }) => ({ kind: 'counted-twice', article, ...(model && { model }), storey, elements: guids(of) }));
}

const decisionsOpen = ({ compared }: Context): Report[] =>
  compared.flatMap((c) => ('open' in c.verdict ? [{ kind: 'decision-open', ...about(c), inModel: c.verdict.open }] : []));

const notComparables = ({ compared }: Context): Report[] =>
  compared.flatMap((c) => ('notComparable' in c.verdict ? [{ kind: 'not-comparable', ...about(c), reason: c.verdict.notComparable }] : []));

/** In the order of `ReportKind`. */
const REPORTS: readonly ((ctx: Context) => Report[])[] = [
  elementsWithoutArticle, layersWithoutArticle, articlesWithoutElement, unknownValues, noValues, notReadable,
  rulesWithoutElements, valuesDiffer, severalValues, countedTwice, decisionsOpen, notComparables,
];

/** `articles`: those of the project, in the order of its outline. */
export function compareModel(file: Elements, articles: readonly ProjectArticle[], elements: readonly ModelElement[], words?: PostWords): Comparison {
  const ctx = context(file, articles, elements);
  const posts = new Map(articles.flatMap(({ id }) => {
    const reached = ctx.byArticle.get(id);
    // only what reaches this article: `subPosts` would look through all of it again
    return reached ? [[id, subPosts(file, { ...ctx.match, reached }, id, words)] as const] : [];
  }));
  return { match: ctx.match, posts, reports: REPORTS.flatMap((report) => report(ctx)) };
}
