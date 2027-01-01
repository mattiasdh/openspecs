// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Which rules reach which elements, and what is left over (design of ElementSpecs, sections 4.2 to 4.4).
import type { Conditions, Elements, Link } from './file.ts';
import type { ModelElement } from './list.ts';
import { fold, spelled, textTest, valueOf } from './values.ts';

/** `parts`: the layers that are linked, by index; null: the element as a whole. */
export interface Reach { link: Link; element: ModelElement; parts: readonly number[] | null }

export interface Match {
  /** By limit, in the order of the file. */
  excluded: readonly (readonly ModelElement[])[];
  /** By link in the order of the file, then by element. */
  reached: readonly Reach[];
  undecided: readonly { element: ModelElement; property: string; link: Link | null; limit: number | null }[];
  noValue: readonly { element: ModelElement; property: string }[];
  /** Not excluded, no link, and nothing undecided. */
  alone: readonly ModelElement[];
  /** The layers that no link takes, of elements that are linked by layer only. */
  partsAlone: readonly { element: ModelElement; parts: readonly number[] }[];
}

/** What an element or a layer holds for a property, ready to be tested. */
type Held = { state: 'value'; text: string } | { state: 'empty' | 'none' | 'unreadable' };
type Holder = (property: string) => Held;

interface Condition {
  property: string;
  /** From `defaults`: passed over where the property does not apply. */
  byDefault: boolean;
  /** Asks for a stated value: an element without one is reported. */
  asks: boolean;
  test: (held: Held) => boolean;
}

interface Rule {
  link: Link;
  /** The place of the link in the file. */
  at: number;
  conditions: readonly Condition[];
  part: readonly Condition[] | null;
}

interface Verdict {
  holds: 'yes' | 'no' | 'undecided';
  unread: readonly string[];
  /** The one property that is empty where a value is asked, and all the other conditions match. */
  missing: string | null;
}

function condition(file: Elements, property: string, wanted: readonly string[], byDefault = false): Condition {
  const p = file.properties.get(property);
  const none = wanted.includes('');
  // a text without `*` may use any spelling of a value
  const tests = wanted.filter((t) => t !== '').map((t) => textTest(t.includes('*') ? t : spelled(p, t).text));
  return {
    property,
    byDefault,
    asks: !none && wanted.some((t) => t !== '*'),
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

const NO: Verdict = { holds: 'no', unread: [], missing: null };

/** No as soon as one condition is; else undecided as soon as one is; else yes. */
function judge(list: readonly Condition[], held: Holder): Verdict {
  const unread: string[] = [];
  let missing: string | null = null;
  for (const c of list) {
    const h = held(c.property);
    if (c.byDefault && h.state === 'none') continue;
    if (h.state === 'unreadable') unread.push(c.property);
    else if (!c.test(h)) {
      if (missing !== null || !c.asks || h.state !== 'empty') return NO;
      missing = c.property;
    }
  }
  if (missing !== null) return unread.length ? NO : { holds: 'no', unread, missing };
  return { holds: unread.length ? 'undecided' : 'yes', unread, missing };
}

/** The values of an element, each read once. */
function holder(file: Elements, e: ModelElement): Holder {
  const seen = new Map<string, Held>();
  return (property) => {
    let held = seen.get(property);
    if (!held) {
      const v = valueOf(file, e, property);
      held = v.state === 'value' ? { state: 'value', text: fold(v.text) } : v;
      seen.set(property, held);
    }
    return held;
  };
}

/** The layers of `parts` that match the conditions of `part`. A layer without material has none. */
function layersFor(part: readonly Condition[], parts: NonNullable<ModelElement['parts']>): number[] {
  return parts.flatMap(({ material }, i) => {
    const text = fold(material ?? '');
    const held: Held = text ? { state: 'value', text } : { state: 'empty' };
    return judge(part, () => held).holds === 'yes' ? [i] : [];
  });
}

/** What the rules say of one element. */
interface Found {
  reached: { rule: Rule; parts: number[] | null }[];
  undecided: { rule: Rule; property: string }[];
  /** Property to the first rule that asked a value for it. */
  missing: Map<string, Rule>;
  /** The layers that an undecided rule may take; 'all' where it may take the whole element. */
  open: Set<number> | 'all';
}

/** The rules of one group, in the order of the file; a rule without group is a group of its own. */
function judgeGroup(group: readonly Rule[], e: ModelElement, held: Holder, found: Found): void {
  /** The layers that an earlier rule of the group took, or may take. */
  const taken = new Set<number>();
  const missing: [string, Rule][] = [];
  let reached = false;
  const unread = (rule: Rule, properties: readonly string[]): void => {
    for (const property of properties) found.undecided.push({ rule, property });
  };
  for (const r of group) {
    const verdict = judge(r.conditions, held);
    if (verdict.missing !== null) missing.push([verdict.missing, r]);
    // without `part`, once a layer is taken: the element as a whole is no longer free
    if (verdict.holds === 'no' || (!r.part && taken.size)) continue;
    if (!r.part) {
      if (verdict.holds === 'yes') {
        found.reached.push({ rule: r, parts: null });
        reached = true;
      } else {
        unread(r, verdict.unread);
        found.open = 'all';
      }
      break;
    }
    if (e.parts === null) {
      unread(r, [...verdict.unread, 'material']);
      found.open = 'all';
      break;
    }
    const free = layersFor(r.part, e.parts).filter((i) => !taken.has(i));
    if (!free.length) continue;
    for (const i of free) taken.add(i);
    if (verdict.holds === 'yes') {
      found.reached.push({ rule: r, parts: free });
      reached = true;
    } else {
      unread(r, verdict.unread);
      const open = found.open;
      if (open !== 'all') for (const i of free) open.add(i);
    }
  }
  if (reached) return;
  for (const [property, r] of missing) if ((found.missing.get(property)?.at ?? Infinity) > r.at) found.missing.set(property, r);
}

/** The layers that no rule takes; none where a rule takes, or may take, the element as a whole. */
function layersAlone(e: ModelElement, found: Found): number[] {
  const { reached, open } = found;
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
  const alone: ModelElement[] = [];
  const partsAlone: Match['partsAlone'][number][] = [];

  for (const element of elements) {
    const held = holder(file, element);
    let limitUnread = false;
    const out = limits.findIndex((limit, i) => {
      const verdict = judge(limit, held);
      for (const property of verdict.unread) byLimit[i]!.push({ element, property, link: null, limit: i });
      limitUnread ||= verdict.unread.length > 0;
      return verdict.holds === 'yes';
    });
    if (out >= 0) {
      excluded[out]!.push(element);
      continue;
    }
    const found: Found = { reached: [], undecided: [], missing: new Map(), open: new Set() };
    for (const group of groups) judgeGroup(group, element, held, found);
    for (const { rule: r, parts } of found.reached) reached[r.at]!.push({ link: r.link, element, parts });
    for (const { rule: r, property } of found.undecided) byLink[r.at]!.push({ element, property, link: r.link, limit: null });
    for (const [property, r] of found.missing) noValue[r.at]!.push({ element, property });
    if (!found.reached.length && !found.undecided.length && !limitUnread) alone.push(element);
    const parts = layersAlone(element, found);
    if (parts.length) partsAlone.push({ element, parts });
  }

  return { excluded, reached: reached.flat(), undecided: [...byLimit.flat(), ...byLink.flat()], noValue: noValue.flat(), alone, partsAlone };
}
