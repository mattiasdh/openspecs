// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The YAML of an outline as typed values, each fault with its place. Read with the `yaml` library as
// PyYAML's safe_load reads (YAML 1.1; dates stay text). What the format names is text and takes the
// characters of the file, so an id or title that looks like a number (`1.10`) keeps its spelling.
import { isAlias, isMap, isScalar, isSeq, parseDocument, visit, type Document, type Node, type Pair } from 'yaml';
import { dumpYaml, type YamlValue } from 'openspecs-core/yaml/pyyaml';
import { PROJECT_SCHEMA } from 'openspecs-core/yaml/schema';
import { OutlineError } from './errors.ts';
import { setOwn } from './keys.ts';

export class YamlReader {
  private readonly doc: Document;

  constructor(text: string) {
    this.doc = parseDocument(text, PROJECT_SCHEMA);
    const error = this.doc.errors[0];
    if (error) {
      const line = error.linePos?.[0].line;
      throw new OutlineError('E-PROJECT', line ? `line ${line}` : '', `is not valid YAML: ${error.message.split('\n')[0]!.replace(/ at line \d+, column \d+:?$/, '')}`);
    }
    // A number that would be written another way (`1.10`, `007`) stays the text it is.
    visit(this.doc, {
      Scalar: (_key, n) => {
        if (typeof n.value === 'number' && n.source !== undefined && dumpYaml([n.value], 'project') !== `- ${n.source}\n`) n.value = n.source;
      },
    });
  }

  get root(): unknown {
    return this.doc.contents;
  }

  fail(where: string, what: string): never {
    throw new OutlineError('E-PROJECT', where, what);
  }

  private deref(n: unknown): unknown {
    if (!isAlias(n)) return n;
    return n.resolve(this.doc) ?? this.fail(`*${n.source}`, 'is an alias of nothing');
  }

  isNull(n: unknown): boolean {
    const v = this.deref(n);
    return v == null || (isScalar(v) && v.value === null);
  }

  /** A scalar as text: strings as read, other scalars as written in the file. */
  text(n: unknown, where: string): string {
    const v = this.deref(n);
    if (!isScalar(v) || v.value === null || typeof v.value === 'object') this.fail(where, 'must be a text');
    return typeof v.value === 'string' ? v.value : (v.source ?? String(v.value));
  }

  /** The items of a list; none for an empty value. */
  list(n: unknown, where: string): unknown[] {
    if (this.isNull(n)) return [];
    const v = this.deref(n);
    if (!isSeq(v)) this.fail(where, 'must be a list');
    return v.items;
  }

  /** The values of a mapping by key, in the order of the file; none for an empty value. */
  map(n: unknown, where: string): Map<string, unknown> {
    if (this.isNull(n)) return new Map();
    const v = this.deref(n);
    if (!isMap(v)) this.fail(where, 'must be a mapping');
    return new Map((v.items as Pair[]).map((p) => [this.text(p.key, `${where ? `${where}: ` : ''}a key`), p.value]));
  }

  texts(n: unknown, where: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.map(n, where)) setOwn(out, k, this.isNull(v) ? '' : this.text(v, `${where}.${k}`));
    return out;
  }

  /** Any value as plain data. */
  data(n: unknown, where: string): unknown {
    try {
      return n == null ? null : (n as Node).toJS(this.doc);
    } catch (e) {
      return this.fail(where, `cannot be read: ${(e as Error).message}`);
    }
  }
}

/** Plain data as the writer takes it; a TypeError for anything else. */
export function toYaml(v: unknown, where: string): YamlValue {
  if (v === null || typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number') return v;
  if (Array.isArray(v)) return v.map((x, i) => toYaml(x, `${where}[${i}]`));
  if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out: Record<string, YamlValue> = {};
    for (const [k, x] of Object.entries(v)) setOwn(out, k, toYaml(x, `${where}.${k}`));
    return out;
  }
  throw new TypeError(`${where} is not plain data`);
}
