// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// How the elements of an article divide into sub-posts (design of ElementSpecs, section 6).
import type { Elements } from './file.ts';
import type { Match, Reach } from './match.ts';
import { fold, SIZES, sizeValue, valueOf, type PropertyValue } from './values.ts';

/** The words of a label where there is no value to show. */
export interface PostWords { empty: string; unreadable: string }

export const WORDS: PostWords = { empty: 'no value', unreadable: 'not readable' };

/** The letters are provisional: they follow the values of this list of elements, and a quantity file will keep them. */
export interface SubPost {
  /** Null: the links of the article that reach these elements have no `split`. */
  letter: string | null;
  /** The values in the order of `values`, as `EI₁ 30 · 930 mm`. */
  label: string;
  values: ReadonlyMap<string, PropertyValue>;
  /** Every reach: an element that two links reach stands twice. */
  reached: readonly Reach[];
}

/** A, B ... Z, AA, AB ... */
export const letterAt = (i: number): string => (i < 26 ? '' : letterAt(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

interface Combination {
  values: Map<string, PropertyValue>;
  reached: Reach[];
}

const unitOf = (file: Elements, property: string): string | null =>
  SIZES.includes(property) ? 'mm' : (file.properties.get(property)?.unit ?? null);

/** The number that a value stands for. Without a unit, digits may be a code: '01' is not '1'. */
const quantity = (file: Elements, property: string, v: PropertyValue): number | null =>
  v.state === 'value' && unitOf(file, property) ? v.number : null;

/**
 * What a reach holds for a property. Through `part`, the thickness is that of the layers that are taken: where
 * they differ, the reach is divided, each piece with the layers of one thickness.
 */
export function reachValues(file: Elements, reach: Reach, property: string): { value: PropertyValue; reach: Reach }[] {
  const { element, parts } = reach;
  if (property !== 'thickness' || !parts) return [{ value: valueOf(file, element, property), reach }];
  const found = new Map<string, { value: PropertyValue; parts: number[] }>();
  for (const i of parts) {
    const mm = element.parts![i]!.thickness;
    const value: PropertyValue = mm === null ? { state: 'unreadable' } : sizeValue(mm);
    const key = value.state === 'value' ? value.text : '';
    const same = found.get(key);
    if (same) same.parts.push(i);
    else found.set(key, { value, parts: [i] });
  }
  return [...found.values()].map((f) => ({ value: f.value, reach: found.size > 1 ? { ...reach, parts: f.parts } : reach }));
}

/** The reaches by what they hold for the properties of their link's `split`, which are taken in the order of `properties`. */
function combine(file: Elements, reached: readonly Reach[], properties: readonly string[]): Combination[] {
  const out = new Map<string, Combination>();
  const pieces = reached.flatMap((reach) => (reach.link.split.includes('thickness') ? reachValues(file, reach, 'thickness') : [{ reach, value: { state: 'none' } as const }]));
  for (const { reach, value: thickness } of pieces) {
    const values = new Map(properties.filter((p) => reach.link.split.includes(p)).map((p) => {
      const v = p === 'thickness' ? thickness : valueOf(file, reach.element, p);
      return [p, v.state === 'none' ? ({ state: 'empty' } as const) : v];
    }));
    // one value: a quantity however it is written, and any other text however it is spaced
    const key = JSON.stringify([...values].map(([p, v]) => [p, v.state, v.state === 'value' ? (quantity(file, p, v) ?? fold(v.text)) : null]));
    const found = out.get(key);
    if (!found) {
      out.set(key, { values, reached: [reach] });
      continue;
    }
    found.reached.push(reach);
    // of two spellings the same one is shown, whatever the order of the list
    for (const [p, v] of values) {
      const shown = found.values.get(p)!;
      if (v.state === 'value' && shown.state === 'value' && v.text < shown.text) found.values.set(p, v);
    }
  }
  return [...out.values()];
}

/** Where a value stands among those of its property: by list, other text, number, empty, unreadable; last where there is none. */
function place(file: Elements, property: string, v: PropertyValue | undefined): [number, number, string] {
  if (!v) return [5, 0, ''];
  if (v.state !== 'value') return [v.state === 'unreadable' ? 4 : 3, 0, ''];
  const text = v.text.normalize('NFC');
  // with or without a unit, '2' comes before '10'
  if (v.number !== null) return [2, v.number, text];
  const listed = [...(file.properties.get(property)?.values?.keys() ?? [])].indexOf(v.text);
  return listed < 0 ? [1, 0, text] : [0, listed, ''];
}

const order = (file: Elements, properties: readonly string[]) => (a: Combination, b: Combination): number => {
  for (const property of properties) {
    const [group, x, s] = place(file, property, a.values.get(property));
    const [other, y, t] = place(file, property, b.values.get(property));
    if (group !== other) return group - other;
    if (x !== y) return x < y ? -1 : 1;
    if (s !== t) return s < t ? -1 : 1;
  }
  return 0;
};

function word(file: Elements, property: string, v: PropertyValue, words: PostWords): string {
  const p = file.properties.get(property);
  if (v.state === 'unreadable') return words.unreadable;
  if (v.state !== 'value') return p?.empty[0] || words.empty;
  const number = quantity(file, property, v);
  return number === null ? v.text.normalize('NFC') : `${number} ${unitOf(file, property)}`;
}

/** The sub-posts of an article, from all the links that name it. None where no element is reached. */
export function subPosts(file: Elements, match: Match, article: string, words: PostWords = WORDS): SubPost[] {
  const names = (r: { articles: readonly string[] }): boolean => r.articles.includes(article);
  // the split of the first link of the file, then what the next ones add
  const properties = [...new Set(file.links.filter(names).flatMap((link) => link.split))];
  const combinations = combine(file, match.reached.filter((r) => names(r.link)), properties).sort(order(file, properties));
  // a combination of no property sorts last, so it leaves no gap in the letters
  return combinations.map(({ values, reached }, i) => ({
    letter: values.size ? letterAt(i) : null,
    label: [...values].map(([property, v]) => word(file, property, v, words)).join(' · '),
    values,
    reached,
  }));
}
