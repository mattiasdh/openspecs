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
  it('front matter of an older form is refused', () => {
    expect(readError('---\nid: a:1\nproject: {number: 1.1}\n---\n')).toMatchObject({ code: 'E-FORMAT', line: 1 });
  });
});
