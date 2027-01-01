// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The YAML of an outline as typed values, each fault with its place. Read with the `yaml` library as
// PyYAML's safe_load reads (YAML 1.1; dates stay text). What the format names is text and takes the
// characters of the file, so an id or title that looks like a number (`1.10`) keeps its spelling.
import { isMap, isScalar, isSeq, parseDocument, visit, type Document, type Node, type Pair, type Scalar } from 'yaml';
import { dumpYaml, type YamlValue } from 'openspecs-core/yaml/pyyaml';
import { PROJECT_SCHEMA } from 'openspecs-core/yaml/schema';
import { type OutlineDetail } from './errors.ts';
import { setOwn } from './keys.ts';

/** A number that would be written another way (`1.10`, `007`) becomes the text it is; with `also`, a boolean (`no`) too. */
export function keepSpelling(n: Scalar, also?: 'boolean'): void {
  if ((typeof n.value === 'number' || typeof n.value === also) && n.source !== undefined && dumpYaml([n.value as number | boolean], 'project') !== `- ${n.source}\n`) n.value = n.source;
}

/** How the caller refuses its file: by throwing its own error, with the place. */
export type Refuse = (where: string, what: string, detail?: OutlineDetail) => never;

export class YamlReader {
  private readonly doc: Document;

  constructor(text: string, private readonly refuse: Refuse) {
    this.doc = parseDocument(text, PROJECT_SCHEMA);
    const error = this.doc.errors[0];
    if (error) {
      const line = error.linePos?.[0].line;
      this.fail(line ? `line ${line}` : '', `is not valid YAML: ${error.message.split('\n')[0]!.replace(/ at line \d+, column \d+:?$/, '')}`);
    }
    // No file holds anchors, aliases or merge keys: refused before anything is expanded.
    const holds = (n: Node, what: string): never => this.fail(`line ${text.slice(0, n.range?.[0]).split('\n').length}`, `holds ${what}`);
    visit(this.doc, {
      Alias: (_key, n) => holds(n, `an alias (*${n.source})`),
      Collection: (_key, n) => (n.anchor ? holds(n, `an anchor (&${n.anchor})`) : undefined),
      Pair: (_key, { key }) => (isScalar(key) && key.type === 'PLAIN' && key.source === '<<' ? holds(key, 'a merge key (<<)') : undefined),
      Scalar: (_key, n) => {
        if (n.anchor) holds(n, `an anchor (&${n.anchor})`);
        keepSpelling(n);
      },
    });
  }

  get root(): unknown {
    return this.doc.contents;
  }

  fail(where: string, what: string, detail?: OutlineDetail): never {
    return this.refuse(where, what, detail);
  }

  isNull(n: unknown): boolean {
    return n == null || (isScalar(n) && n.value === null);
  }

  /** A scalar as text: strings as read, other scalars as written in the file. */
  text(n: unknown, where: string): string {
    if (!isScalar(n) || n.value === null || typeof n.value === 'object') this.fail(where, 'must be a text');
    return typeof n.value === 'string' ? n.value : (n.source ?? String(n.value));
  }

  /** The items of a list; none for an empty value. */
  list(n: unknown, where: string): unknown[] {
    if (this.isNull(n)) return [];
    if (!isSeq(n)) this.fail(where, 'must be a list');
    return n.items;
  }

  /** The values of a mapping by key, in the order of the file; none for an empty value. */
  map(n: unknown, where: string): Map<string, unknown> {
    if (this.isNull(n)) return new Map();
    if (!isMap(n)) this.fail(where, 'must be a mapping');
    return new Map((n.items as Pair[]).map((p) => [this.text(p.key, `${where ? `${where}: ` : ''}a key`), p.value]));
  }

  texts(n: unknown, where: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.map(n, where)) setOwn(out, k, this.isNull(v) ? '' : this.text(v, `${where}.${k}`));
    return out;
  }

  /** Any value as plain data. */
  data(n: unknown): unknown {
    return n == null ? null : (n as Node).toJS(this.doc);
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
