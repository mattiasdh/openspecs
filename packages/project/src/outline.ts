// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The outline of a project, `_project.yaml` (format, section 11.2), read and written. A file that
// `writeOutline` wrote comes back byte for byte, with its line ends and byte order mark. Keys that the format does not name are kept, with their place.
import { dumpYaml, type YamlValue } from 'openspecs-core/yaml/pyyaml';
import { unknownMajor } from 'openspecs-core/meta';
import { OutlineError } from './errors.ts';
import { arranged, setOwn } from './keys.ts';
import { SPEC_FORMAT } from './meta.ts';
import { MAX_DEPTH } from './nodes.ts';
import { toYaml, YamlReader } from './yaml.ts';

export { OutlineError, type OutlineCode, type OutlineReason } from './errors.ts';

/**
 * A node of the outline: a section, an article, or both (a section with its own text). `code` is a
 * code of its own (`43.5`); `title` is absent on a node whose title is its article's; `article` is
 * the node's own text (an article id); `children` come after it.
 */
export interface ProjectNode {
  code?: string;
  title?: Record<string, string>;
  article?: string;
  children: ProjectNode[];
  /** The keys that the format does not name, as parsed; absent when there are none. */
  extra?: Record<string, unknown>;
  /** The order of the keys in the file, when it is not that of a node written anew. */
  keys?: string[];
}

/** A node of level 1 (lot, chapter, tome): `key` names the folder of its article files. */
export interface Lot extends ProjectNode {
  key: string;
  title: Record<string, string>;
}

/** How the file was written. */
export interface OutlineFormat {
  /** The line end of its first line. */
  eol: '\n' | '\r\n';
  /** It started with a byte order mark. */
  bom: boolean;
  /** Its keys at the top, in order, those of `extra` included. */
  keys: string[];
}

export interface Outline {
  /** `spec_format` as read (`1.x`); absent for a new outline, which is written in the version of today. */
  specFormat?: string;
  code: string;
  title?: string;
  languages: string[];
  lots: Lot[];
  /** Every other key, as parsed. */
  extra: Record<string, unknown>;
  /** Absent for a new outline (`\n`, no byte order mark, the keys in writing order). */
  format?: OutlineFormat;
}

/** The part of an outline that holds the nodes: what the operations read and change. */
export type Tree = Pick<Outline, 'lots'>;

/** The keys of the format at the top, in writing order. */
export const OUTLINE_KEYS: readonly string[] = ['spec_format', 'code', 'title', 'languages', 'lots'];
const LOT_KEYS: readonly string[] = ['key', 'code', 'title', 'article', 'children'];
const NODE_KEYS = LOT_KEYS.slice(1);

const FOLDER = /^(?![_.])[^/\\:<>"|?*\x00-\x1f\x7f-\x9f]+(?<![. ])$/;
/** What Windows takes for a device, also with an extension; and the folder of the quantity files. */
const TAKEN = /^(?:(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3]) *(?:\..*)?|quantities)$/i;
/** Whether a key can be the name of one folder that holds articles, on every system. */
export const isLotKey = (key: string): boolean => FOLDER.test(key) && !TAKEN.test(key);

function extraOf(r: YamlReader, items: Map<string, unknown>, named: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of items) if (!named.includes(k)) setOwn(out, k, r.data(v));
  return out;
}

/** `articles`: the place of each article read so far. */
function readNode(r: YamlReader, n: unknown, where: string, level: number, articles: Map<string, string>): ProjectNode {
  if (level > MAX_DEPTH) throw new OutlineError('E-PROJECT-DEPTH', where, `is at level ${level}; the outline has at most ${MAX_DEPTH} levels`);
  const items = r.map(n, where);
  const has = (key: string): boolean => !r.isNull(items.get(key));
  const out: ProjectNode = { children: [] };
  if (has('code')) out.code = r.text(items.get('code'), `${where}.code`);
  if (has('title')) out.title = r.texts(items.get('title'), `${where}.title`);
  if (has('article')) out.article = r.text(items.get('article'), `${where}.article`);
  if (out.article) {
    const first = articles.get(out.article);
    if (first !== undefined) r.fail(`${where}.article`, `stands twice: ${out.article} is also at ${first}`, { reason: 'article-twice', value: out.article, first });
    articles.set(out.article, where);
  }
  if (level > 1 && out.title === undefined && !out.article) r.fail(where, "needs a 'title' or an 'article'");
  out.children = r.list(items.get('children'), `${where}.children`).map((c, i) => readNode(r, c, `${where}.children[${i}]`, level + 1, articles));
  const named = level === 1 ? LOT_KEYS : NODE_KEYS;
  const extra = extraOf(r, items, named);
  if (Object.keys(extra).length) out.extra = extra;
  const keys = [...items.keys()];
  if (keys.join('\n') !== named.filter((k) => items.has(k)).join('\n')) out.keys = keys;
  return out;
}

function readLots(r: YamlReader, n: unknown): Lot[] {
  /** By the name as Windows and macOS compare it. */
  const seen = new Map<string, number>();
  const articles = new Map<string, string>();
  return r.list(n, 'lots').map((l, i): Lot => {
    const where = `lots[${i}]`;
    const at = r.map(l, where).get('key');
    if (r.isNull(at)) r.fail(where, "needs a 'key'");
    const key = r.text(at, `${where}.key`);
    if (!isLotKey(key)) r.fail(`${where}.key`, `must be the name of a folder for articles (found ${JSON.stringify(key)})`, { reason: 'key-no-folder', value: key });
    const folder = key.normalize('NFC').toLowerCase();
    const same = seen.get(folder);
    if (same !== undefined) r.fail(`${where}.key`, `names the same folder as that of lots[${same}]: ${key}`, { reason: 'key-twice', value: key, first: `lots[${same}]` });
    seen.set(folder, i);
    const { title, ...node } = readNode(r, l, where, 1, articles);
    if (!title) r.fail(where, "needs a 'title'");
    return { key, ...node, title };
  });
}

/** Throws OutlineError, with the code and the place, for a file that is no outline or not in format 1.x. */
export function parseOutline(text: string): Outline {
  const bom = text.startsWith('\uFEFF');
  const body = bom ? text.slice(1) : text;
  const r = new YamlReader(body, (where, what, detail) => {
    throw new OutlineError('E-PROJECT', where, what, detail);
  });
  if (r.isNull(r.root)) r.fail('', 'is empty');
  const top = r.map(r.root, '');
  const has = (key: string): boolean => !r.isNull(top.get(key));
  if (!has('spec_format')) throw new OutlineError('E-PROJECT-FORMAT', '', "has no 'spec_format'");
  const specFormat = r.text(top.get('spec_format'), 'spec_format');
  if (unknownMajor({ spec_format: specFormat })) throw new OutlineError('E-PROJECT-FORMAT', 'spec_format', `'${specFormat}' is not read, only 1.x`);
  if (!has('lots')) r.fail('', "has no 'lots'");
  const lineEnd = body.indexOf('\n');
  return {
    specFormat,
    code: has('code') ? r.text(top.get('code'), 'code') : '',
    ...(has('title') ? { title: r.text(top.get('title'), 'title') } : {}),
    languages: r.list(top.get('languages'), 'languages').map((l, i) => r.text(l, `languages[${i}]`)),
    lots: readLots(r, top.get('lots')),
    extra: extraOf(r, top, OUTLINE_KEYS),
    format: { eol: lineEnd > 0 && body[lineEnd - 1] === '\r' ? '\r\n' : '\n', bom, keys: [...top.keys()] },
  };
}

function putExtra(values: Record<string, YamlValue>, extra: Record<string, unknown>, named: readonly string[], where: string): void {
  for (const [k, v] of Object.entries(extra)) if (!named.includes(k)) setOwn(values, k, toYaml(v, `${where}${k}`));
}

function dumpNode(n: ProjectNode, where: string, key?: string): Record<string, YamlValue> {
  const named = key === undefined ? NODE_KEYS : LOT_KEYS;
  const values: Record<string, YamlValue> = {};
  if (key !== undefined) values.key = key;
  if (n.code) values.code = n.code;
  if (n.title !== undefined) values.title = { ...n.title };
  if (n.article) values.article = n.article;
  if (n.children.length) values.children = n.children.map((c, i) => dumpNode(c, `${where}.children[${i}]`));
  putExtra(values, n.extra ?? {}, named, `${where}.`);
  return arranged(values, n.keys ?? [], named);
}

/**
 * The text of `_project.yaml`. The keys keep the order of the file that was read. A new one goes
 * where `order` puts it (`placeOf`), else at the end: a program with keys of its own in `extra`
 * gives `OUTLINE_KEYS` with its keys among them.
 */
export function writeOutline(o: Outline, order: readonly string[] = OUTLINE_KEYS): string {
  const keys = o.format?.keys ?? [];
  const isWritten = (key: string, holds: boolean): boolean => holds || !o.format || keys.includes(key);
  const values: Record<string, YamlValue> = { spec_format: o.specFormat ?? SPEC_FORMAT };
  if (isWritten('code', o.code !== '')) values.code = o.code;
  if (o.title !== undefined) values.title = o.title;
  if (isWritten('languages', o.languages.length > 0)) values.languages = [...o.languages];
  values.lots = o.lots.map((l, i) => dumpNode(l, `lots[${i}]`, l.key));
  putExtra(values, o.extra, OUTLINE_KEYS, '');
  const text = dumpYaml(arranged(values, keys, order), 'project');
  return (o.format?.bom ? '\uFEFF' : '') + (o.format?.eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text);
}
