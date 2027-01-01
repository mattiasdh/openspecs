// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Which rules reach which elements, and what is left over (design of ElementSpecs, sections 4.2 to 4.4).
import type { Conditions, Elements, Link, Property } from './file.ts';
import type { ModelElement } from './list.ts';
import { fold, hasBuildUp, meansEmpty, spelled, textTest, valueOf } from './values.ts';

/** `parts`: the layers that are linked, by index; null: the element as a whole. */
export interface Reach { link: Link; element: ModelElement; parts: readonly number[] | null }

export interface Match {
  /** By limit, in the order of the file. */
  excluded: readonly (readonly ModelElement[])[];
  /** By link in the order of the file, then by element. */
  reached: readonly Reach[];
  undecided: readonly { element: ModelElement; property: string; link: Link | null; limit: number | null }[];
  noValue: readonly { element: ModelElement; property: string }[];
  /** A value that the list lacks, where a condition of a link could use it: no other condition is no. Each pair once. */
  unknown: readonly { element: ModelElement; property: string }[];
  /** Not excluded, no link but supplements, and nothing undecided for another link or a limit. */
  alone: readonly ModelElement[];
  /** The layers that no link takes, of elements that are linked by layer only. Supplements do not count. */
  partsAlone: readonly { element: ModelElement; parts: readonly number[] }[];
}

/** What an element or a layer holds for a property, ready to be tested. */
type Tested = { state: 'value'; text: string; known: boolean } | { state: 'empty' | 'none' | 'unreadable' };
type Holds = (property: string) => Tested;

interface Condition {
  property: string;
  /** From `defaults`: passed over where the property does not apply. */
  byDefault: boolean;
  /** Asks for a stated value: an element without one is reported. */
  asks: boolean;
  test: (held: Tested) => boolean;
}

interface Rule {
  link: Link;
  /** The place of the link in the file. */
  at: number;
  conditions: readonly Condition[];
  part: readonly Condition[] | null;
}

interface Judgement {
  holds: 'yes' | 'no' | 'undecided';
  unread: readonly string[];
  /** The properties that are empty where a value is asked; none where another condition is no, or unread. */
  missing: readonly string[];
  /** The properties with a value that the list lacks; none where another condition is no. */
  unknown: readonly string[];
}

/** The test of a text of a condition on a folded value; a text without `*` may use any spelling of a value. */
function valueTest(p: Property | undefined, wanted: string): (folded: string) => boolean {
  if (!wanted.includes('*')) return textTest(spelled(p, wanted).text);
  const test = textTest(wanted);
  // a pattern may fit a spelling and not the value: 'EI30*' and 'EI₁ 30'
  const spelledSo = new Set([...(p?.values ?? [])].filter(([v, others]) => [v, ...others].some((s) => test(fold(s)))).map(([v]) => fold(v)));
  return (text) => spelledSo.has(text) || test(text);
}

function condition(file: Elements, property: string, texts: readonly string[], byDefault = false): Condition {
  const p = file.properties.get(property);
  const wanted = texts.map((t) => (meansEmpty(p, t) ? '' : t));
  const none = wanted.includes('');
  const tests = wanted.filter((t) => t !== '').map((t) => valueTest(p, t));
  return {
    property,
    byDefault,
    // an empty `build_up` says that the wall is basic: nothing is left to fill in
    asks: property !== 'build_up' && !none && wanted.some((t) => t !== '*'),
    test: (held) => (held.state === 'value' ? tests.some((test) => test(held.text)) : none),
  };
}

const conditions = (file: Elements, of: Conditions): Condition[] => [...of].map(([property, wanted]) => condition(file, property, wanted));

function rule(file: Elements, link: Link, at: number): Rule {
  const defaults = [...file.defaults].filter(([property]) => !link.elements.has(property));
  return {
    link,
    at,
    conditions: [...conditions(file, link.elements), ...defaults.map(([property, wanted]) => condition(file, property, wanted, true))],
    part: link.part && conditions(file, link.part),
  };
}

const NO: Judgement = { holds: 'no', unread: [], missing: [], unknown: [] };

/** No as soon as one condition is; else undecided as soon as one is; else yes. */
function judge(list: readonly Condition[], held: Holds): Judgement {
  const unread: string[] = [];
  const missing: string[] = [];
  const unknown: string[] = [];
  /** A value that the list lacks does not match: that is no reason not to tell of another one. */
  let failed = false;
  for (const c of list) {
    const h = held(c.property);
    if (c.byDefault && h.state === 'none') continue;
    if (h.state === 'unreadable') {
      unread.push(c.property);
      continue;
    }
    const odd = h.state === 'value' && !h.known;
    if (odd) unknown.push(c.property);
    if (c.test(h)) continue;
    if (c.asks && h.state === 'empty') missing.push(c.property);
    else if (odd) failed = true;
    else return NO;
  }
  if (failed || (missing.length && unread.length)) return { ...NO, unknown };
  if (missing.length) return { holds: 'no', unread, missing, unknown };
  return { holds: unread.length ? 'undecided' : 'yes', unread, missing, unknown };
}

/** The values of an element, each read once. */
function holder(file: Elements, e: ModelElement): Holds {
  const seen = new Map<string, Tested>();
  return (property) => {
    let held = seen.get(property);
    if (!held) {
      const v = valueOf(file, e, property);
      held = v.state === 'value' ? { state: 'value', text: fold(v.text), known: v.known } : v;
      seen.set(property, held);
    }
    return held;
  };
}

/** The layers of `parts` that match the conditions of `part`. A layer without material has none. */
function layersFor(part: readonly Condition[], parts: NonNullable<ModelElement['parts']>): number[] {
  return parts.flatMap(({ material }, i) => {
    const text = fold(material ?? '');
    const held: Tested = text ? { state: 'value', text, known: true } : { state: 'empty' };
    return judge(part, () => held).holds === 'yes' ? [i] : [];
  });
}

/** What the rules say of one element. */
interface Found {
  reached: { rule: Rule; parts: number[] | null }[];
  undecided: { rule: Rule; property: string }[];
  /** Property to the first rule that asked a value for it. */
  missing: Map<string, Rule>;
  /** The properties with a value that the list lacks and that a rule could use. */
  unknown: Set<string>;
  /** The layers that an undecided rule may take; 'all' where it may take the whole element. Not those of supplements. */
  open: Set<number> | 'all';
}

/** The rules of one group, in the order of the file; a rule without group is a group of its own. */
function judgeGroup(group: readonly Rule[], e: ModelElement, held: Holds, found: Found): void {
  /** The layers that an earlier rule of the group took, or may take. */
  const taken = new Set<number>();
  const missing: [string, Rule][] = [];
  let reached = false;
  /** A rule took the element, or may have: what comes after it in the group takes nothing. */
  let stopped = false;
  const unread = (rule: Rule, properties: readonly string[]): void => {
    for (const property of properties) found.undecided.push({ rule, property });
  };
  const mayTake = (rule: Rule, layers: readonly number[] | 'all'): void => {
    if (rule.link.supplement) return;
    if (layers === 'all') found.open = 'all';
    else if (found.open !== 'all') for (const i of layers) found.open.add(i);
  };
  for (const r of group) {
    // what has no build-up has no layer to link, whatever the list holds
    if (r.part && !hasBuildUp(e.kind)) continue;
    const verdict = judge(r.conditions, held);
    // told wherever a rule could use the value, also behind the one that takes the element
    if (verdict.unknown.length && (!r.part || e.parts === null || layersFor(r.part, e.parts).length)) {
      for (const property of verdict.unknown) found.unknown.add(property);
    }
    if (stopped) continue;
    // through `part`, a value is asked only where a layer may be linked
    if (verdict.missing.length && (!r.part || e.parts === null || layersFor(r.part, e.parts).some((i) => !taken.has(i)))) {
      for (const property of verdict.missing) missing.push([property, r]);
    }
    if (verdict.holds === 'no') continue;
    if (!r.part) {
      // a layer is taken for sure: the element as a whole is no longer free
      if (reached) continue;
      if (verdict.holds === 'yes' && !taken.size) {
        found.reached.push({ rule: r, parts: null });
        reached = true;
      } else {
        // where earlier rules only may have taken layers, what comes after this one is a guess
        unread(r, verdict.unread);
        mayTake(r, 'all');
      }
      stopped = true;
      continue;
    }
    if (e.parts === null) {
      unread(r, [...verdict.unread, 'material']);
      mayTake(r, 'all');
      stopped = true;
      continue;
    }
    const free = layersFor(r.part, e.parts).filter((i) => !taken.has(i));
    if (!free.length) continue;
    for (const i of free) taken.add(i);
    if (verdict.holds === 'yes') {
      found.reached.push({ rule: r, parts: free });
      reached = true;
    } else {
      unread(r, verdict.unread);
      mayTake(r, free);
    }
  }
  if (reached) return;
  for (const [property, r] of missing) if ((found.missing.get(property)?.at ?? Infinity) > r.at) found.missing.set(property, r);
}

/** Whether a link reaches the element that describes it. */
const described = (found: Found): boolean => found.reached.some((r) => !r.rule.link.supplement);

/** The layers that no rule takes; none where a rule takes, or may take, the element as a whole. */
function layersAlone(e: ModelElement, found: Found): number[] {
  const { open } = found;
  const reached = found.reached.filter((r) => !r.rule.link.supplement);
  if (!reached.length || open === 'all' || reached.some((r) => r.parts === null)) return [];
  const covered = new Set([...open, ...reached.flatMap((r) => r.parts ?? [])]);
  return (e.parts ?? []).flatMap((_, i) => (covered.has(i) ? [] : [i]));
}

/** The links that take part, by group. A link whose articles are all absent from the project takes none. */
function groupsOf(file: Elements, has: (article: string) => boolean): Rule[][] {
  const groups: Rule[][] = [];
  const named = new Map<string, Rule[]>();
  file.links.forEach((link, at) => {
    if (!link.articles.some(has)) return;
    let group = link.group === null ? undefined : named.get(link.group);
    if (!group) {
      groups.push((group = []));
      if (link.group !== null) named.set(link.group, group);
    }
    group.push(rule(file, link, at));
  });
  return groups;
}

/** `has`: whether the project holds the article with this id. */
export function matchElements(file: Elements, elements: readonly ModelElement[], has: (article: string) => boolean): Match {
  const limits = file.limits.map((limit) => conditions(file, limit.exclude));
  const groups = groupsOf(file, has);
  const excluded: ModelElement[][] = limits.map(() => []);
  // by limit or link, so that the lists come out in the order of the file, then of the elements
  const reached: Reach[][] = file.links.map(() => []);
  const byLimit: Match['undecided'][number][][] = limits.map(() => []);
  const byLink: Match['undecided'][number][][] = file.links.map(() => []);
  const noValue: Match['noValue'][number][][] = file.links.map(() => []);
  const unknown: Match['unknown'][number][] = [];
  const alone: ModelElement[] = [];
  const partsAlone: Match['partsAlone'][number][] = [];

  for (const element of elements) {
    const held = holder(file, element);
    const unsure: { property: string; limit: number }[] = [];
    const out = limits.findIndex((limit, i) => {
      const verdict = judge(limit, held);
      for (const property of verdict.unread) unsure.push({ property, limit: i });
      return verdict.holds === 'yes';
    });
    // what another limit takes out needs no answer
    if (out >= 0) {
      excluded[out]!.push(element);
      continue;
    }
    for (const { property, limit } of unsure) byLimit[limit]!.push({ element, property, link: null, limit });
    const found: Found = { reached: [], undecided: [], missing: new Map(), unknown: new Set(), open: new Set() };
    for (const group of groups) judgeGroup(group, element, held, found);
    for (const { rule: r, parts } of found.reached) reached[r.at]!.push({ link: r.link, element, parts });
    for (const { rule: r, property } of found.undecided) byLink[r.at]!.push({ element, property, link: r.link, limit: null });
    for (const [property, r] of found.missing) noValue[r.at]!.push({ element, property });
    for (const property of found.unknown) unknown.push({ element, property });
    if (!described(found) && found.undecided.every((u) => u.rule.link.supplement) && !unsure.length) alone.push(element);
    const parts = layersAlone(element, found);
    if (parts.length) partsAlone.push({ element, parts });
  }

  return { excluded, reached: reached.flat(), undecided: [...byLimit.flat(), ...byLink.flat()], noValue: noValue.flat(), unknown, alone, partsAlone };
}
