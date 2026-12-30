// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
// The PyYAML-style writer (src/yaml/pyyaml.ts) against what PyYAML itself emits
// (tests/fixtures/pyyaml/cases.json, from gen_cases.py).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { PROJECT_SCHEMA } from '../src/yaml/schema.ts';
import { dumpYaml, type YamlStyle, type YamlValue } from '../src/yaml/pyyaml.ts';

interface Case {
  style: YamlStyle;
  data: { [key: string]: YamlValue } | YamlValue[];
  text: string;
}

const cases = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/pyyaml/cases.json'), 'utf8')) as Case[];

describe('dumpYaml matches PyYAML', () => {
  it.each(cases.map((c, i) => [i, JSON.stringify(c.data).slice(0, 60), c] as const))('case %i %s', (_i, _label, c) => {
    // the one difference: these line ends are written as escapes in a project file
    if (c.style === 'project' && /[\x85\u2028\u2029]/.test(c.text)) expect(parse(dumpYaml(c.data, c.style), PROJECT_SCHEMA)).toEqual(c.data);
    else expect(dumpYaml(c.data, c.style)).toBe(c.text);
  });
});
