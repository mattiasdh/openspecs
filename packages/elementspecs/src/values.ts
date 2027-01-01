// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The properties of a model element and the spellings of their values (design of ElementSpecs, section 4.1).
import type { Elements, Property } from './file.ts';
import type { ModelElement } from './list.ts';

export const KINDS = [
  'wall', 'slab', 'roof', 'column', 'beam', 'stair', 'railing', 'curtain-wall', 'door', 'window', 'skylight', 'zone', 'object', 'other',
] as const;
export type Kind = (typeof KINDS)[number];

/** The texts of `renovation`; '' where it is not set. */
export const RENOVATION: readonly string[] = ['new', 'existing', 'demolish', ''];

/** The properties that every file has: filled by the program that reads the model. */
export const BUILT_IN: readonly string[] = [
  'model', 'kind', 'id', 'layer', 'storey', 'host_layer', 'renovation', 'build_up', 'width', 'height', 'thickness', 'material',
];

const OPENINGS: readonly Kind[] = ['door', 'window', 'skylight'];
const BUILT_UP: readonly Kind[] = ['wall', 'slab', 'roof', 'column', 'beam'];
const WIDE: readonly Kind[] = [...OPENINGS, 'curtain-wall', 'column', 'beam', 'object', 'other'];

/** The kinds that a built-in property applies to; a property that is not here applies to all. */
const APPLIES = new Map<string, readonly Kind[]>([
  ['host_layer', OPENINGS],
  ['renovation', KINDS.filter((k) => k !== 'zone')],
  ['build_up', BUILT_UP],
  ['thickness', BUILT_UP],
  ['width', WIDE],
  ['height', [...WIDE, 'wall', 'railing']],
]);

/** The built-in properties that hold a number of mm. */
export const SIZES: readonly string[] = ['width', 'height', 'thickness'];

/** The unit of the numbers of a property: mm for a built-in size, else the declared one. */
export const unitOf = (file: Elements, property: string): string | null => (SIZES.includes(property) ? 'mm' : (file.properties.get(property)?.unit ?? null));

/** A text as spellings are compared: without regard to capitals and blanks; accents count, however they are typed. */
export const fold = (s: string): string => s.normalize('NFC').toLowerCase().replace(/\s+/gu, '');

/** Whether a wall, slab and the like: what has a composite, and so layers. */
export const hasBuildUp = (kind: Kind): boolean => BUILT_UP.includes(kind);

/** Whether the text is one that the property has for "no value". */
export const meansEmpty = (p: Property | undefined, text: string): boolean => p?.empty.some((e) => fold(e) === fold(text)) ?? false;

/** The value of the property that `text` spells. `known` is false where the property has a list of values and `text` is none of them. */
export function spelled(p: Property | undefined, text: string): { text: string; known: boolean } {
  if (!p?.values) return { text, known: true };
  const wanted = fold(text);
  for (const [value, others] of p.values) if ([value, ...others].some((s) => fold(s) === wanted)) return { text: value, known: true };
  return { text, known: false };
}

/** The pattern as a test on a folded text; `*` stands for any characters, but `*` alone asks for a text. */
export function textTest(pattern: string): (folded: string) => boolean {
  const [first = '', ...rest] = fold(pattern).split('*');
  const last = rest.pop();
  if (last === undefined) return (t) => t === first;
  return (t) => {
    if (!t || t.length < first.length + last.length || !t.startsWith(first) || !t.endsWith(last)) return false;
    // no regex: a name may hold any character, and each piece is taken where it stands first
    let at = first.length;
    for (const piece of rest) {
      const found = t.indexOf(piece, at);
      if (found < 0) return false;
      at = found + piece.length;
    }
    return at <= t.length - last.length;
  };
}

export const matchesText = (pattern: string, text: string): boolean => textTest(pattern)(fold(text));

/** The number of a text as a model writes it: `0,24`, or `35 dB` where the unit is dB. Null where there is none to compare. */
export function numberIn(text: string, unit: string | null): number | null {
  const [, digits, after] = /^(-?\d+(?:[.,]\d+)?)\s*(.*)$/su.exec(text.trim()) ?? [];
  if (digits === undefined || after === undefined) return null;
  if (after && (unit === null || fold(after) !== fold(unit))) return null;
  // '1.000' may be one or a thousand
  if (/^-?[1-9]\d{0,2}\.\d{3}$/.test(digits)) return null;
  return Number(digits.replace(',', '.'));
}

export type PropertyValue =
  /** `text`: the value of the list where the property has one; `known` is false where the list lacks it. */
  | { state: 'value'; text: string; number: number | null; known: boolean }
  | { state: 'empty' }
  | { state: 'unreadable' }
  /** The property does not apply to the element. */
  | { state: 'none' };

const value = (text: string, number: number | null = null, known = true): PropertyValue => ({ state: 'value', text, number, known });

const applies = (e: ModelElement, property: string): boolean => !e.notApplicable.has(property) && (APPLIES.get(property)?.includes(e.kind) ?? true);

/** The value of a property that `file` declares: in the spelling of its list, with the number where it is one. */
function declared(p: Property | undefined, given: string | number | boolean): PropertyValue {
  // without the noise of a float: 930.0000001 and 930 are one value; a whole number, as a code is, has none
  const raw = typeof given === 'number' && !Number.isInteger(given) ? Number(given.toPrecision(9)) : given;
  const text = String(raw);
  if (meansEmpty(p, text)) return { state: 'empty' };
  const s = spelled(p, text);
  if (p?.values) return value(s.text, null, s.known);
  const number = typeof raw === 'number' ? raw : typeof raw === 'string' ? numberIn(raw, p?.unit ?? null) : null;
  return value(text, number);
}

/** A size in mm, as it is compared: rounded to 0.1. */
export const rounded = (mm: number): number => Math.round(mm * 10) / 10;

export function sizeValue(given: number): PropertyValue {
  const mm = rounded(given);
  return value(String(mm), mm);
}

/** What the element holds for the property. `material` belongs to a layer and is not asked here. */
export function valueOf(file: Elements, e: ModelElement, property: string): PropertyValue {
  if (property === 'kind') return value(e.kind);
  if (property === 'model') return e.model ? value(e.model) : { state: 'empty' };
  if (!applies(e, property)) return { state: 'none' };
  const raw = e.values.get(property);
  if (raw === undefined) return { state: 'unreadable' };
  if (raw === null || (typeof raw === 'string' && !fold(raw))) return { state: 'empty' };
  if (SIZES.includes(property) && typeof raw === 'number') return sizeValue(raw);
  // a built-in text is as the model writes it
  return BUILT_IN.includes(property) ? value(String(raw)) : declared(file.properties.get(property), raw);
}
