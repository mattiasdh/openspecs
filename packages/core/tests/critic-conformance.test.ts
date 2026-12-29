// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
// @vitest-environment node
// The shared conformance cases (conformance/): the same marks, count and resolutions. `issues` is Python only. Positions are the
// 1-based line and the mark's raw text, never offsets (JS counts UTF-16 units, Python code points).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { countCritic, findCritic, resolveCritic } from '../src/critic.ts';

const CRITIC = join(import.meta.dirname, '..', '..', '..', 'conformance', 'critic');
const CASES = readdirSync(CRITIC, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

interface Expected {
  marks: { line: number; kind: string; meta: Record<string, string>; raw: string; text: string; new: string | null; rationale: string | null }[];
  count: number;
  accept: string;
  reject: string;
  issues: string[];
}

const read = (name: string, file: string) => readFileSync(join(CRITIC, name, file), 'utf8');

/** The view shared with openspecs-import. */
function view(body: string): Expected['marks'] {
  return findCritic(body).map((m) => ({
    line: body.slice(0, m.start).split('\n').length,
    kind: m.kind,
    meta: m.meta,
    raw: body.slice(m.start, m.end),
    text: body.slice(m.openEnd, m.partEnd),
    new: m.kind === 'sub' ? body.slice(m.midEnd, m.closeStart) : null,
    rationale: m.rationale ? body.slice(m.rationale.openEnd, m.rationale.partEnd) : null,
  }));
}

describe('shared CriticMarkup conformance cases', () => {
  it('holds at least twenty cases, each with an input and an expected.json', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(20);
    for (const n of CASES) expect(() => [read(n, 'input.md'), read(n, 'expected.json')]).not.toThrow();
  });

  it.each(CASES)('%s', (name) => {
    const file = read(name, 'input.md');
    expect(file.endsWith('\n') && !file.includes('\r')).toBe(true);
    // `-crlf` cases: the file is LF (git keeps it so), the case runs with CRLF endings.
    const body = name.endsWith('-crlf') ? file.replace(/\n/g, '\r\n') : file;
    const exp = JSON.parse(read(name, 'expected.json')) as Expected;
    expect(Object.keys(exp).sort()).toEqual(['accept', 'count', 'issues', 'marks', 'reject']);
    expect(view(body)).toEqual(exp.marks);
    expect(countCritic(body)).toBe(exp.count);
    expect(resolveCritic(body, 'accept')).toBe(exp.accept);
    expect(resolveCritic(body, 'reject')).toBe(exp.reject);
    // resolving a mark can reveal the one inside it, or a broken one
    if (!exp.issues.includes('E-CRITIC') && !name.includes('-nested-')) {
      for (const mode of ['accept', 'reject'] as const) {
        const once = resolveCritic(body, mode);
        expect(resolveCritic(once, mode)).toBe(once);
      }
    }
  });
});
