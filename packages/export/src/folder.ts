// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Reading a folder of articles for the program: which files there are and which are printed, the
// levels, and what `_references.yaml`, `_scheme.yaml` and the images say. What is left out is told
// on stderr.
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { compareCodes, inOrder } from 'openspecs-core/order';
import { codesWith, NATURES, UNITS, type Codes, type TableEntry } from 'openspecs-core/office';
import type { Gap } from 'openspecs-core/render/types';
import { META_SCHEMA } from 'openspecs-core/yaml/schema';
import { parse } from 'yaml';
import type { Image } from './export/docx.ts';
import { readImage } from './export/image.ts';
import { frontText, readFrontMatter } from 'openspecs-core/meta';

/** Nothing can be written; the message says why. */
export class Refused extends Error {}

export interface Article { path: string; text: string; id: string; code: string; parent: string }

/** A folder given to the program, or that of a file given to it, with the files to read. */
export interface Input { folder: string; files: string[]; given: boolean }

const slashed = (p: string): string => p.split(sep).join('/');

/** The `.md` files of `folder` and its subfolders, without those that start with `_` or `.`; links are not followed to folders. */
export function markdownFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return /^[_.]/.test(entry.name) ? [] : markdownFiles(path);
    return entry.name.endsWith('.md') ? [path] : [];
  }).sort();
}

/** The deepest folder that holds all of `folders`. */
export function commonFolder(folders: readonly string[]): string {
  return folders.reduce((common, folder) => {
    let at = common;
    while (relative(at, folder).split(sep)[0] === '..') at = dirname(at);
    return at;
  });
}

/** Whether the existing file `path`, with its links followed, lies outside `root`. */
function leadsOutside(root: string, path: string): boolean {
  const to = relative(realpathSync(root), realpathSync(path));
  return isAbsolute(to) || to.split(sep)[0] === '..';
}

// ------------------------------------------------------------------ articles

/** The languages the core library has words for. */
const KNOWN = new Set(['fr', 'nl', 'en']);
/** `fr` of `FR-be`. */
export const primary = (lang: string): string => lang.split(/[-_]/)[0]!.toLowerCase();

/** The language a file name ends in before `.md`, when it is a known one or that of the front matter; '' else. */
function namedLanguage(file: string, front: string): { named: string; stem: string } {
  const [suffix = '', named = ''] = /\.([a-z]{2,3}(?:-[a-z0-9]+)*)\.md$/i.exec(file) ?? [];
  const is = !!named && (KNOWN.has(primary(named)) || primary(named) === primary(front));
  return { named: is ? named : '', stem: file.slice(0, -(is ? suffix.length : '.md'.length)) };
}

/**
 * The articles of `inputs` in `lang` (a primary subtag), sorted by code, and with an `order` first by the place
 * of their top level code in it; those without a code come last.
 * `others`: the languages of the files not taken. `missing`: a gap for each article that has no file in `lang`.
 */
export function readArticles(inputs: readonly Input[], root: string, lang: string, order: readonly string[] = []): { articles: Article[]; others: string[]; missing: Gap[] } {
  const articles: Article[] = [];
  const others = new Set<string>();
  const foreign: { id: string; stem: string; code: string }[] = [];
  const stems = new Set<string>();
  const ids = new Map<string, string>();
  const walked = new Set(inputs.filter((i) => !i.given).flatMap((i) => i.files));
  for (const file of new Set(inputs.flatMap((i) => i.files))) {
    const path = slashed(relative(root, file));
    let text: string;
    try {
      if (walked.has(file) && leadsOutside(root, file)) {
        console.error(`skipped, leads outside the folder: ${path}`);
        continue;
      }
      text = readFileSync(file, 'utf8');
    } catch (e) {
      console.error(`skipped, ${(e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable'}: ${path}`);
      continue;
    }
    let meta: Record<string, unknown> | null = {};
    try {
      meta = readFrontMatter(text);
    } catch {
      // broken front matter: the file is an article that cannot be read, and the document says so
    }
    if (!meta) {
      console.error(`skipped, no front matter: ${path}`);
      continue;
    }
    const front = frontText(text, 'lang');
    const { named, stem } = namedLanguage(path, front);
    if (named && front && primary(named) !== primary(front)) console.error(`name says ${named}, front matter ${front}, which is taken: ${path}`);
    const id = frontText(text, 'id');
    const code = frontText(text, 'code');
    const language = primary(front || named);
    if (language && language !== lang) {
      console.error(`skipped, in ${language}: ${path}`);
      others.add(language);
      foreign.push({ id, stem, code });
      continue;
    }
    const first = ids.get(id);
    if (first !== undefined) {
      console.error(`skipped, same id ${id} as ${first}: ${path}`);
      continue;
    }
    if (id) ids.set(id, path);
    stems.add(stem);
    articles.push({ path, text, id, code, parent: frontText(text, 'parent') });
  }
  const top = topCodes(articles);
  const byTop = order.length ? inOrder(order) : () => 0;
  articles.sort((a, b) => Number(!a.code) - Number(!b.code) || byTop(top.get(a)!, top.get(b)!) || compareCodes(a.code, b.code) || (a.path < b.path ? -1 : 1));

  // the language files of one article share their id; without one, their name
  const absent = new Map(foreign.filter((f) => !ids.has(f.id) && !stems.has(f.stem)).map((f) => [f.id || f.stem, f.code]));
  const missing = [...absent].sort(([, a], [, b]) => compareCodes(a, b)).map(([article, code]): Gap => ({ code: 'LANG_MISSING', article, detail: { code, lang } }));
  return { articles, others: [...others].sort(), missing };
}

/** Each code to its article; of two with one code, the first by path. */
function firstByCode(articles: readonly Article[]): Map<string, Article> {
  const byCode = new Map<string, Article>();
  for (const a of articles) {
    const first = byCode.get(a.code);
    if (a.code && (!first || a.path < first.path)) byCode.set(a.code, a);
  }
  return byCode;
}

/**
 * The code of the top level of each article: the end of its parent chain, also when that parent is not in
 * the set. A member of a parent cycle is its own top.
 */
function topCodes(articles: readonly Article[]): Map<Article, string> {
  const byCode = firstByCode(articles);
  return new Map(articles.map((article) => {
    let code = article.code;
    const seen = new Set<string>();
    for (let parent = article.parent; parent && !seen.has(code); parent = byCode.get(code)?.parent ?? '') {
      seen.add(code);
      code = parent;
    }
    return [article, code];
  }));
}

/**
 * The level of each article by its parent chain: one below the parent that is in the set, else 1.
 * The members of a parent cycle get 1, and are told.
 */
export function levels(articles: readonly Article[]): number[] {
  const byCode = firstByCode(articles);
  const parentOf = (a: Article): Article | undefined => byCode.get(a.parent);
  const cyclic = new Set(articles.filter((article) => {
    const seen = new Set<Article>();
    let at = parentOf(article);
    while (at && at !== article && !seen.has(at)) {
      seen.add(at);
      at = parentOf(at);
    }
    return at === article;
  }));
  if (cyclic.size) console.error(`parent cycle, printed at level 1: ${[...cyclic].map((a) => a.code).join(', ')}`);
  return articles.map((article) => {
    let level = 1;
    for (let at = article; !cyclic.has(at) && parentOf(at); at = parentOf(at)!) level += 1;
    return level;
  });
}

// ------------------------------------------------------------------ the other files

/** The mapping in the YAML file `name` of `folder`; empty without the file or a mapping. */
function yamlMapping(folder: string, name: string): Record<string, unknown> {
  let text: string;
  try {
    text = readFileSync(join(folder, name), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw e;
  }
  let data: unknown;
  try {
    data = parse(text, META_SCHEMA);
  } catch (e) {
    throw new Refused(`${join(folder, name)} is not valid YAML: ${(e as Error).message.split('\n')[0]}`);
  }
  return mapping(data);
}

const mapping = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Reference key to the code printed for it, of the `_references.yaml` of `folder`. */
export function references(folder: string): [string, string][] {
  return Object.entries(yamlMapping(folder, '_references.yaml'))
    .flatMap(([key, ref]) => (ref && typeof ref === 'object' && 'code' in ref && ref.code ? [[key, String(ref.code)] as [string, string]] : []));
}

/**
 * The `order` of the top level of the `_scheme.yaml` of `folders`, the last one that has it; empty without one.
 */
export function schemeOrder(folders: readonly string[]): string[] {
  let order: string[] = [];
  for (const folder of folders) {
    const scheme = yamlMapping(folder, '_scheme.yaml');
    if (!('order' in scheme)) continue;
    const list: unknown = scheme.order; // every scalar is text: `0` is '0'
    if (!Array.isArray(list) || !list.every((c) => typeof c === 'string') || new Set(list).size !== list.length) {
      throw new Refused(`${join(folder, '_scheme.yaml')}: order is not a list of different codes`);
    }
    order = list;
  }
  return order;
}

/** Whether the core library prints for `key` other labels than `labels`, language to text. */
function ownLabel(table: readonly TableEntry[], key: string, labels: unknown): boolean {
  const entry = table.find((e) => e.key === key);
  return !entry || Object.entries(mapping(labels)).some(([lang, label]) => (lang !== 'fr' && lang !== 'nl') || entry[lang] !== label);
}

/**
 * The codes of units and natures, with the `unit_aliases` and `nature_aliases` of the `_scheme.yaml`
 * of `folders`. Labels of their own (`units`, `natures`) cannot be given to the core library: that is told.
 */
export function schemeCodes(folders: readonly string[]): Codes {
  const units: Record<string, string> = {};
  const natures: Record<string, string> = {};
  for (const folder of folders) {
    const scheme = yamlMapping(folder, '_scheme.yaml');
    for (const [to, from] of [[units, scheme.unit_aliases], [natures, scheme.nature_aliases]] as const) {
      for (const [alias, key] of Object.entries(mapping(from))) to[alias] = String(key);
    }
    const own = ([[UNITS, scheme.units], [NATURES, scheme.natures]] as const)
      .flatMap(([table, declared]) => Object.entries(mapping(declared)).filter(([key, labels]) => ownLabel(table, key, labels)).map(([key]) => key));
    if (own.length) console.error(`${join(folder, '_scheme.yaml')}: own labels of units and natures are not used: ${own.join(', ')}`);
  }
  return codesWith(units, natures);
}

/** The image of the file `src` of `root`, or why there is none. A link that leads out of `root` is not followed. */
export function image(root: string, src: string): Image | string {
  try {
    const path = join(root, src);
    if (leadsOutside(root, path)) return 'outside';
    return readImage(readFileSync(path)) ?? 'format';
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable';
  }
}
