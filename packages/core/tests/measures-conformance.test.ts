// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
// The shared cases of measurements (conformance/measure): how each reads and which one is in use.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isLumpSum, listMeasures, measureUse } from '../src/measure.ts';
import { parseDoc } from '../src/model/doc.ts';

const ROOT = join(import.meta.dirname, '../../../conformance/measure');

interface Measured { measures: unknown[]; in_use: string | null; lump_sums?: string[]; error: unknown }

describe('measure/', () => {
  it.each(readdirSync(ROOT))('%s', (name) => {
    const want = JSON.parse(readFileSync(join(ROOT, name, 'expected.json'), 'utf8')) as Measured;
    const md = readFileSync(join(ROOT, name, 'input.md'), 'utf8');
    if (want.error) return expect(() => measureUse(parseDoc(md))).not.toThrow();
    const doc = parseDoc(md);
    const list = listMeasures(doc);
    expect(list.map(({ isDefault, attrs, ...m }) => ({ ...m, default: isDefault, attrs: Object.fromEntries(attrs) }))).toEqual(want.measures);
    expect(measureUse(doc).used?.id ?? null).toBe(want.in_use);
    expect(list.filter((m) => isLumpSum(m)).map((m) => m.id)).toEqual(want.lump_sums ?? []);
  });
});
