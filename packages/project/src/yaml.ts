// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A YAML file of a project, as its outline or `_elements.yaml`, as typed values, each fault with its place. Read
// with the `yaml` library as PyYAML's safe_load reads (YAML 1.1; dates stay text). What the format names is text and takes the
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

/** The text of a scalar as the file has it; `1` and `'1'` are one. */
const written = (n: Scalar): string => (typeof n.value === 'string' ? n.value : (n.source ?? String(n.value)));

/** One key given twice: by its text, and else by its value, as `yes` and `Yes`; not by a number, as `1.1` and `1.10` are two codes. */
const sameKey = (a: unknown, b: unknown): boolean =>
  a === b || (isScalar(a) && isScalar(b) && (written(a) === written(b) || (a.value === b.value && typeof a.value !== 'number')));

/** How the caller refuses its file: by throwing its own error, with the place. */
export type Refuse = (where: string, what: string, detail?: OutlineDetail) => never;

export class YamlReader {
  private readonly doc: Document;

  constructor(private readonly source: string, private readonly refuse: Refuse) {
    this.doc = parseDocument(source, { ...PROJECT_SCHEMA, uniqueKeys: sameKey });
    const error = this.doc.errors[0];
    if (error) {
      const line = error.linePos?.[0].line;
      this.fail(line ? `line ${line}` : '', `is not valid YAML: ${error.message.split('\n')[0]!.replace(/ at line \d+, column \d+:?$/, '')}`);
    }
    // No file holds anchors, aliases or merge keys: refused before anything is expanded.
    const holds = (n: Node, what: string): never => this.fail(`line ${this.lineAt(n.range?.[0])}`, `holds ${what}`);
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

  private lineAt(offset = 0): number {
    return this.source.slice(0, offset).split('\n').length;
  }

  /**
   * The node at a place, as `links[2].split[0]`, and its line. Where the file does not go that far, the last node
   * on the way, with the `rest` of the place; no line where not even its start is there. `range` of what was found: where its key
   * or item starts, where its value starts, and the end of the last text in it, before any comment that follows.
   */
  find(where: string): { node: unknown; line: number | null; rest: string; range: readonly [start: number, value: number, end: number] | null } {
    let node: unknown = this.doc.contents;
    let line: number | null = null;
    let start: number | null = null;
    let rest = where;
    for (;;) {
      let at: unknown;
      if (isSeq(node)) {
        const [step, i] = /^\[(\d+)\]/.exec(rest) ?? [];
        at = step === undefined ? undefined : node.items[Number(i)];
        if (at === undefined) break;
        node = at;
        rest = rest.slice(step!.length);
      } else if (isMap(node)) {
        const path = rest.replace(/^\./, '');
        // a name may hold '.' or '[': the longest key that fits
        const fits = (node.items as Pair<Scalar, unknown>[])
          .filter(({ key }) => path === written(key) || ['.', '[', ':'].some((end) => path.startsWith(written(key) + end)))
          .sort((a, b) => written(b.key).length - written(a.key).length)[0];
        if (!fits) break;
        at = fits.key;
        node = fits.value;
        rest = path.slice(written(fits.key).length);
      } else break;
      start = (at as Node).range?.[0] ?? 0;
      line = this.lineAt(start);
    }
    return { node, line, rest, range: start === null ? null : [start, (node as Node | null)?.range?.[0] ?? start, this.endOf(node, start)] };
  }

  /** The end of the last text in a node. The range of a collection in block style takes in the comments behind it. */
  private endOf(node: unknown, start: number): number {
    let end = start;
    const take = (n: Node): void => void (end = Math.max(end, n.range?.[1] ?? 0));
    if (node) visit(node as Node, { Scalar: (_key, n) => take(n), Collection: (_key, n) => (n.flow ? take(n) : undefined) });
    return end;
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
    return written(n);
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
