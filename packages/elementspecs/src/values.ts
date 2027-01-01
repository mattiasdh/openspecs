// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The properties of a model element and the spellings of their values (design of ElementSpecs, section 4.1).
import type { Property } from './file.ts';

export const KINDS = [
  'wall', 'slab', 'roof', 'column', 'beam', 'stair', 'railing', 'curtain-wall', 'door', 'window', 'skylight', 'zone', 'object', 'other',
] as const;
export type Kind = (typeof KINDS)[number];

/** The properties that every file has: filled by the program that reads the model. */
export const BUILT_IN: readonly string[] = [
  'model', 'kind', 'id', 'layer', 'storey', 'host_layer', 'renovation', 'build_up', 'width', 'height', 'thickness', 'material',
];

/** A text as spellings are compared: without regard to capitals and blanks; accents count, however they are typed. */
export const fold = (s: string): string => s.normalize('NFC').toLowerCase().replace(/\s+/gu, '');

/** The value of the property that `text` spells. `known` is false where the property has a list of values and `text` is none of them. */
export function spelled(p: Property | undefined, text: string): { text: string; known: boolean } {
  if (!p?.values) return { text, known: true };
  const wanted = fold(text);
  for (const [value, others] of p.values) if ([value, ...others].some((s) => fold(s) === wanted)) return { text: value, known: true };
  return { text, known: false };
}
