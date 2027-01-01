// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The text of the format names what the source can give, each once: the report kinds in section 10, the codes in 12.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const text = (path: string): string => readFileSync(join(import.meta.dirname, '..', path), 'utf8');

/** The first column of the tables of a section, without its backticks. */
function firstColumn(section: number): string[] {
  const body = new RegExp(`^## ${section}\\. .*?(?=^## |(?![\\s\\S]))`, 'ms').exec(text('../../format/elementspecs.md'))![0];
  return [...body.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!);
}

const quoted = (source: string): string[] => [...source.matchAll(/'([^']+)'/g)].map((m) => m[1]!);

it('section 10 lists each report kind once', () => {
  const kinds = quoted(/export type ReportKind =(.*?);/s.exec(text('src/report.ts'))![1]!);
  expect(firstColumn(10).sort()).toEqual(kinds.sort());
});

it('section 12 lists each code once', () => {
  const codes = new Set(['errors', 'checks'].flatMap((name) => text(`src/${name}.ts`).match(/\b[EW]-ELEM(?:-[A-Z]+)?\b/g) ?? []));
  expect(firstColumn(12).sort()).toEqual([...codes].sort());
});
