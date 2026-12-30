// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The `_scheme.yaml` of a project: its aliases of units and natures, with which measurements and
// quantity lines are written. Its own units, rubrics and profile are not read.
import { parse } from 'yaml';
import { codesWith, OFFICE_CODES, type Codes } from 'openspecs-core/office';
import { META_SCHEMA } from 'openspecs-core/yaml/schema';

const READ = ['unit_aliases', 'nature_aliases'];

/** `more`: it says something else too, or cannot be read. */
export function readScheme(text: string): { codes: Codes; more: boolean } {
  let data: unknown;
  try {
    data = parse(text, META_SCHEMA);
  } catch {
    return { codes: OFFICE_CODES, more: true };
  }
  if (data === null || data === undefined) return { codes: OFFICE_CODES, more: false };
  if (typeof data !== 'object') return { codes: OFFICE_CODES, more: true };
  const [units, natures] = READ.map((key) => {
    const v = (data as Record<string, unknown>)[key];
    return Object.fromEntries(typeof v === 'object' && v ? Object.entries(v).filter(([, to]) => typeof to !== 'object').map(([code, to]) => [code, String(to)]) : []);
  });
  return { codes: codesWith(units!, natures!), more: Object.keys(data).some((key) => !READ.includes(key)) };
}
