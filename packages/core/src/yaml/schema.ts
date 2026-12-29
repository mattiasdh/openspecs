// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The YAML schemas the project model reads with (`yaml` library), set up to read as openspecs-import
// (PyYAML safe_load, YAML 1.1) reads: the `yaml` library's own 1.1 types differ (it reads `y` / `n`
// as booleans and `1e3` as a number, PyYAML reads them as text), so booleans, integers and floats
// use PyYAML's resolvers (pyyaml.ts); dates, bytes, sets and ordered pairs are left out.
import type { ScalarTag, Tags } from 'yaml';
import { PY_BOOL, PY_FLOAT, PY_INT } from './pyyaml.ts';

const dropped = /(^|:)(bool|int|float|timestamp|binary|omap|pairs|set)([A-Z]\w*)?$/;
const own = (tags: Tags): Tags => tags.filter((t: Tags[number]) => !dropped.test(typeof t === 'string' ? t : t.tag));

const pyBool: ScalarTag = {
  tag: 'tag:yaml.org,2002:bool',
  default: true,
  identify: (v) => typeof v === 'boolean',
  test: PY_BOOL,
  resolve: (s) => /^(?:yes|true|on)$/i.test(s),
};

/** Base-60 `1:30:15` as PyYAML reads it. */
const sexagesimal = (s: string): number => s.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);

const pyInt: ScalarTag = {
  tag: 'tag:yaml.org,2002:int',
  default: true,
  identify: (v) => typeof v === 'number' && Number.isInteger(v),
  test: PY_INT,
  resolve: (raw) => {
    const v = raw.replace(/_/g, '');
    const sign = v.startsWith('-') ? -1 : 1;
    const s = /^[-+]/.test(v) ? v.slice(1) : v;
    if (s === '0') return 0;
    if (s.startsWith('0b')) return sign * parseInt(s.slice(2), 2);
    if (s.startsWith('0x')) return sign * parseInt(s.slice(2), 16);
    if (s.startsWith('0')) return sign * parseInt(s, 8);
    return sign * (s.includes(':') ? sexagesimal(s) : Number(s));
  },
};

const pyFloat: ScalarTag = {
  tag: 'tag:yaml.org,2002:float',
  default: true,
  identify: (v) => typeof v === 'number',
  test: PY_FLOAT,
  resolve: (raw) => {
    const v = raw.replace(/_/g, '').toLowerCase();
    const sign = v.startsWith('-') ? -1 : 1;
    const s = /^[-+]/.test(v) ? v.slice(1) : v;
    if (s === '.inf') return sign * Infinity;
    if (s === '.nan') return NaN;
    return sign * (s.includes(':') ? sexagesimal(s) : Number(s));
  },
};

/** `_project.yaml`: PyYAML safe_load types, so that `extra` is plain data read as Python reads it. */
export const PROJECT_SCHEMA = { version: '1.1' as const, customTags: (tags: Tags): Tags => [...own(tags), pyBool, pyInt, pyFloat] };

/** The scalars that are no text in front matter. */
const metaBool: ScalarTag = { ...pyBool, test: /^(?:true|false)$/, resolve: (s) => s === 'true' };
const isNull = (t: Tags[number]): boolean => t === 'null' || (typeof t !== 'string' && t.tag === 'tag:yaml.org,2002:null');

/** Article front matter (format 1.0, section 3): every scalar is text as written, `01.10`, `yes` or nothing at all, but `true` and `false`. */
export const META_SCHEMA = { version: '1.1' as const, customTags: (tags: Tags): Tags => [...own(tags).filter((t) => !isNull(t)), metaBool] };
