// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the rubric `measure` prints beside its measurement: the shared cases of `measure-text`; and
// whether it tells how to measure in text alone: those of `measure`.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { isUnsettled, textDiffers } from '../src/measure-text.ts';

const CASES = JSON.parse(readFileSync(join(import.meta.dirname, '../../../conformance/measure-text/cases.json'), 'utf8')) as { name: string; rubric: string; differs: object }[];
const HEAD = "---\nspec_format: '1.0'\nid: demo:1\nscheme: DEMO\nedition: '1'\ncode: '1'\ntitle: Dalle\nlang: fr\nmain_lang: fr\nproject: P1\n---\n\n";

it('there are cases', () => expect(CASES.length).toBeGreaterThan(40));
it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, { rubric, differs }) => {
  expect(textDiffers(`${HEAD}## Mesurage {#measure}\n\n${rubric}\n`)).toEqual(differs);
});
it('a mark elsewhere in the article does not hide it', () => {
  expect(textDiffers(`${HEAD}## Description {#scope}\n\n{++A++} ^b1\n\n## Mesurage {#measure}\n\nNature du marché : PG ^b2\n\n- {measure#m1: | unit=EUR | nature=QF} ^m1\n`)).toEqual({ nature: ['PG', 'QF'] });
});

const MEASURE = join(import.meta.dirname, '../../../conformance/measure');
interface Measured { measures: unknown[]; in_use: string | null; error: unknown; ready: string[] }
const MEASURED = readdirSync(MEASURE, { withFileTypes: true }).filter((d) => d.isDirectory())
  .map((d) => [d.name, JSON.parse(readFileSync(join(MEASURE, d.name, 'expected.json'), 'utf8')) as Measured] as const)
  // the other cases say neither: published text without a measurement, or a measurement in use
  .filter(([, want]) => !want.error && ((want.ready.includes('E-MEASURE') && !want.measures.length) || want.in_use));
it('there are cases of both kinds', () => {
  expect(MEASURED.some(([, want]) => want.in_use)).toBe(true);
  expect(MEASURED.some(([, want]) => !want.in_use)).toBe(true);
});
it.each(MEASURED)('measure/%s: unsettled or not', (name, want) => {
  const input = readFileSync(join(MEASURE, name, 'input.md'), 'utf8');
  const md = name.endsWith('-crlf') ? input.replaceAll('\n', '\r\n') : input;
  expect(isUnsettled(md)).toBe(!want.in_use);
});
