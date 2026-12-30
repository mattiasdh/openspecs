// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
// The check *readable*: what opens, and what is refused and at which line. The shared cases are in
// markdown-conformance.test.ts.
import { describe, expect, it } from 'vitest';
import { readableError, readError } from '../src/readable.ts';

const titled = 'Un.\n\n## Titre {fill#f1: x} {#scope}\n\n### Sous {fill#f2: y}\n';

describe('readable', () => {
  it('notation in the title of a rubric: opens, but is not readable', () => {
    expect(readError(titled)).toBeNull();
    expect(readableError(titled)).toMatchObject({ code: 'E-RUBRIC', line: 3 });
  });
  it('a nested value is read past; another major version is refused', () => {
    expect(readError('---\nid: a:1\nproject: {number: 1.1}\nmeasure:\n- {unit: m2}\n---\n')).toBeNull();
    for (const v of ["'2.0'", '{major: 1}', "['1.0']"]) expect(readError(`---\nspec_format: ${v}\n---\n`)).toMatchObject({ code: 'E-FORMAT', line: 1 });
  });
});
