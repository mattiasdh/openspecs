// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rules that come along when an article is copied: from the `_elements.yaml` of a mother to that of a project. They go as
// text, whole lines at a time, so that comments and spellings stay; the result is read again before it is given.
import { YamlReader } from 'openspecs-project/yaml';
import { ElementsError } from './errors.ts';
import { parseElements, TOP_KEYS, type Elements } from './file.ts';
import { BUILT_IN } from './values.ts';

export interface Brought {
  /** The text of `_elements.yaml` of the project; null when nothing changes. */
  text: string | null;
  /** The keys of the links that came along. */
  links: string[];
  /**
   * What the project had under the same key and the mother says otherwise: it stays. `without`: the articles of the
   * mother's link that no link of the project then names. Given where there are any, and, empty or not, where the kept
   * link names none of the articles.
   */
  kept: { what: 'link' | 'property'; key: string; without?: string[] }[];
}

type Whose = 'mother' | 'project';
/** What is taken over entry by entry. */
type Section = 'links' | 'properties';

/** A file, without its byte order mark. */
interface File { of: Whose; text: string; r: YamlReader }

/**
 * The lines of a link, a property or a key at the top. The comment right above it is part of it, and below it one that is
 * indented deeper. Any other comment, as a heading between blank lines, belongs to no entry.
 */
interface Entry {
  key: string;
  /** Where the blank lines above it start. */
  above: number;
  start: number;
  end: number;
  /** The column of its dash or key. */
  indent: number;
}

const BOM = /^\uFEFF/;

const refusal = (of: Whose, where: string, what: string, line: number | null = null): ElementsError =>
  Object.assign(new ElementsError('E-ELEM', where, what, line), { of });

const open = (of: Whose, text: string): File => ({ of, text, r: new YamlReader(text, (where, what) => { throw refusal(of, where, what); }) });

function read(of: Whose, text: string): File & { rules: Elements } {
  try {
    return { rules: parseElements(text), ...open(of, text.replace(BOM, '')) };
  } catch (e) {
    throw e instanceof ElementsError ? Object.assign(e, { of }) : e;
  }
}

// ------------------------------------------------------------------ the lines of an entry

const lineStart = (text: string, at: number): number => text.lastIndexOf('\n', at - 1) + 1;
/** The start of the next line; `at` itself where a line starts there. */
const lineEnd = (text: string, at: number): number => (at === lineStart(text, at) ? at : text.indexOf('\n', at) + 1 || text.length);
const eolOf = (text: string): string => /\r?\n/.exec(text)?.[0] ?? '\n';

/** The entries of a section, or with '' the keys at the top, in the order of the file. */
function entriesOf({ text, r }: File, section: Section | ''): Entry[] {
  const node = section ? r.find(section).node : r.root;
  const isList = section === 'links';
  const places = isList
    ? r.list(node, section).map((n, i) => [r.text(r.map(n, section).get('key'), section), `links[${i}]`] as const)
    : [...r.map(node, section).keys()].map((key) => [key, section ? `${section}.${key}` : key] as const);
  let floor = section ? lineEnd(text, r.find(section).range![0]) : 0;
  return places.map(([key, where]) => {
    const [from, , to] = r.find(where).range!;
    let start = lineStart(text, from);
    // the dash may stand on a line of its own
    while (isList && start > floor && !/^ *-\s/.test(text.slice(start))) start = lineStart(text, start - 1);
    const indent = /^ */.exec(text.slice(start))![0].length;
    /** Goes up over the lines that are as `re`, not into the entry before. */
    const up = (at: number, re: RegExp): number => {
      let top = at;
      while (top > floor && re.test(text.slice(lineStart(text, top - 1), top))) top = lineStart(text, top - 1);
      return top;
    };
    start = up(start, /^[ \t]*#/);
    const above = up(start, /^\s*$/);
    let end = lineEnd(text, to);
    while ((/^ *(?=#)/.exec(text.slice(end))?.[0].length ?? 0) > indent) end = lineEnd(text, end + indent + 1);
    floor = end;
    return { key, above, start, end, indent };
  });
}

/** The lines of an entry, the last one with its line end. */
const linesOf = (text: string, { start, end }: Entry): string => text.slice(start, end) + (text[end - 1] === '\n' ? '' : eolOf(text));

/** Lines of one file as another has them: at its indent and with its line ends. */
const fitted = (lines: string, from: number, to: number, eol: string): string =>
  lines.replace(/^ *(?=[^\s])/gm, (blanks) => ' '.repeat(Math.max(0, blanks.length + to - from))).replace(/\r?\n/g, eol);

// ------------------------------------------------------------------ adding

/** An entry of the mother as it goes into the project, with the blank lines above it. */
interface Piece { lines: string; gap: string }

/**
 * `text` with a piece among its entries `own`: before the first one that comes later in `order`; else behind the last one that
 * comes earlier; else at the end. `gaps`: the blank lines above each entry of the mother.
 */
function placed(text: string, own: readonly Entry[], order: readonly string[], key: string, { lines, gap }: Piece, gaps: ReadonlyMap<string, string>): string {
  const rank = order.indexOf(key);
  const next = own.findIndex((e) => order.indexOf(e.key) > rank);
  const insert = (at: number, piece: string): string => `${text.slice(0, at)}${at && text[at - 1] !== '\n' ? eolOf(text) : ''}${piece}${text.slice(at)}`;
  // the first entry has no blank lines of its own: it gets them now that another one comes before it
  if (next === 0) return insert(own[0]!.start, lines + (gaps.get(own[0]!.key) ?? ''));
  if (next > 0) {
    const at = own[next]!.above;
    // a heading of the project is no comment on what comes below it
    const isHeading = own[next - 1]!.end !== at;
    return insert(at, (gap || (isHeading ? eolOf(text) : '')) + lines);
  }
  return insert((own.findLast((e) => { const at = order.indexOf(e.key); return at >= 0 && at < rank; }) ?? own.at(-1)!).end, gap + lines);
}

const gapsOf = (text: string, entries: readonly Entry[], eol: string): Map<string, string> =>
  new Map(entries.map((e) => [e.key, text.slice(e.above, e.start).replace(/[^\n]*\n/g, eol)]));

/** Refuses a section in flow style that holds something: nothing can be cut from it or added to it by lines. */
function inBlocks({ of, text, r }: File, section: Section): void {
  const { line, range } = r.find(section);
  if (/[[{]/.test(text[range![1]]!)) throw refusal(of, section, 'stands in […] or {…}, from which no rule is taken and to which none is added: write it in block style', line);
}

/** The project with an entry of the mother added. */
function withEntry(project: string, mother: File, section: Section, key: string): string {
  const eol = eolOf(project);
  const theirs = entriesOf(mother, section);
  const entry = theirs.find((e) => e.key === key)!;
  let own = open('project', project);
  if (!own.r.map(own.r.root, '').has(section)) {
    const gaps = gapsOf(mother.text, entriesOf(mother, ''), eol);
    own = open('project', placed(project, entriesOf(own, ''), TOP_KEYS, section, { lines: `${section}:${eol}`, gap: gaps.get(section)! }, gaps));
  }
  const { text } = own;
  const entries = entriesOf(own, section);
  const lines = (indent: number): string => fitted(linesOf(mother.text, entry), entry.indent, indent, eol);
  if (!entries.length) {
    // `links:`, `links: ~` or `links: []`, the empty list, which has no other form
    const [, value, end] = own.r.find(section).range!;
    const head = text.slice(0, value).trimEnd();
    const rest = text.slice(end);
    // a comment right behind the colon needs its blank
    const bare = head + (rest.startsWith('#') ? ' ' : '') + rest;
    const at = lineEnd(bare, head.length);
    return `${bare.slice(0, at)}${bare[at - 1] === '\n' ? '' : eol}${lines(entry.indent)}${bare.slice(at)}`;
  }
  inBlocks(own, section);
  const gaps = gapsOf(mother.text, theirs, eol);
  return placed(text, entries, theirs.map((e) => e.key), key, { lines: lines(entries[0]!.indent), gap: gaps.get(key)! }, gaps);
}

/** The mother as the first file of a project: without its models, and with the links `keys` only. */
function firstFile(mother: File, keys: readonly string[]): string {
  const { text } = mother;
  const links = entriesOf(mother, 'links');
  const taken = links.filter((e) => keys.includes(e.key)).map((e, i) => (i ? text.slice(e.above, e.start) : '') + linesOf(text, e));
  const out = text.slice(0, links[0]!.start) + taken.join('') + text.slice(links.at(-1)!.end);
  const models = entriesOf(open('mother', out), '').find((e) => e.key === 'models');
  return models ? out.slice(0, models.above) + out.slice(models.end) : out;
}

// ------------------------------------------------------------------ what a file says

/** What a value says, each text as written, whatever its quotes, line ends, comments and order of keys. Only the order of `values` counts. */
function said(r: YamlReader, n: unknown, name = ''): unknown {
  const data = r.data(n);
  if (data === null) return null;
  if (Array.isArray(data)) {
    const items = r.list(n, name).map((item) => said(r, item));
    return items.length === 1 ? items[0] : items;
  }
  if (typeof data !== 'object') return r.text(n, name).replaceAll('\r\n', '\n');
  const pairs = [...r.map(n, name)].map(([key, v]) => [key, said(r, v, key)] as const);
  return { pairs: name === 'values' ? pairs : pairs.sort(([a], [b]) => (a < b ? -1 : 1)) };
}

/** Everything that a file says, by place: each link and property on its own, in the order of the file. */
function factsOf({ r }: File): Map<string, string> {
  return new Map([...r.map(r.root, '')].flatMap(([key, n]): [string, string][] => {
    if (key === 'links') return r.list(n, key).map((l) => [`link ${r.text(r.map(l, key).get('key'), key)}`, JSON.stringify(said(r, l))]);
    if (key === 'properties') return [...r.map(n, key)].map(([name, p]) => [`property ${name}`, JSON.stringify(said(r, p))]);
    return [[`key ${key}`, JSON.stringify(said(r, n))]];
  }));
}

/** Whether a file says `had`, in that order, and `added`, and nothing else. */
function holds(file: File, had: ReadonlyMap<string, string>, added: ReadonlyMap<string, string>): boolean {
  const all = [...factsOf(file)];
  const rest = all.filter(([place]) => !added.has(place));
  return JSON.stringify(rest) === JSON.stringify([...had]) && all.length === had.size + added.size && all.every(([place, fact]) => (added.get(place) ?? had.get(place)) === fact);
}

// ------------------------------------------------------------------ the rules of an article

/** The properties that a link names and that a file declares. */
const namedBy = (rules: Elements, keys: readonly string[]): Set<string> => new Set(rules.links.filter((l) => keys.includes(l.key))
  .flatMap((l) => [...l.elements.keys(), ...l.split, ...l.check.keys()]).filter((name) => !BUILT_IN.includes(name)));

/**
 * The rules of the mother for `articles`, brought to a project. `project`: its `_elements.yaml`, null without one. Throws
 * ElementsError for a text that is not read or to which nothing can be added, with `of` mother or project.
 */
export function bringRules(mother: string, project: string | null, articles: readonly string[]): Brought {
  const from = read('mother', mother);
  const wanted = from.rules.links.filter((l) => l.articles.some((id) => articles.includes(id))).map((l) => l.key);
  if (!wanted.length) return { text: null, links: [], kept: [] };
  const theirs = factsOf(from);
  const only = (places: readonly string[]): Map<string, string> => new Map(places.map((p) => [p, theirs.get(p)!]));
  /** The result, when it is read and holds what it should. */
  const checked = (of: Whose, text: string, had: ReadonlyMap<string, string>, added: readonly string[]): string => {
    const byHand = `add by hand what it should hold: ${added.join(', ')}`;
    let result: File;
    try {
      result = read(of, text);
    } catch (e) {
      throw e instanceof ElementsError ? refusal(of, '', `does not fit with what comes along (${e.message.replace(/^_elements\.yaml: /, '')}); ${byHand}`) : e;
    }
    if (!holds(result, had, only(added))) throw refusal(of, '', `is written in a form that no rule can be brought to or from; ${byHand}`);
    return text;
  };

  if (project === null) {
    inBlocks(from, 'links');
    const places = wanted.map((key) => `link ${key}`);
    const had = new Map([...theirs].filter(([place]) => !place.startsWith('link ') && place !== 'key models'));
    return { text: (BOM.exec(mother)?.[0] ?? '') + checked('mother', firstFile(from, wanted), had, places), links: wanted, kept: [] };
  }

  const to = read('project', project);
  const own = factsOf(to);
  const links = wanted.filter((key) => !own.has(`link ${key}`));
  const names = namedBy(from.rules, links);
  const properties = [...from.rules.properties.keys()].filter((name) => names.has(name) && !own.has(`property ${name}`));
  const named = namedBy(from.rules, wanted);
  const differs = (place: string): boolean => own.has(place) && own.get(place) !== theirs.get(place);
  const ruled = new Set([...to.rules.links, ...from.rules.links.filter((l) => links.includes(l.key))].flatMap((l) => l.articles));
  const without = articles.filter((id) => !ruled.has(id));
  const kept: Brought['kept'] = [
    ...wanted.filter((key) => differs(`link ${key}`)).map((key) => {
      const named = to.rules.links.find((l) => l.key === key)!.articles.some((id) => articles.includes(id));
      const left = without.filter((id) => from.rules.links.some((l) => l.key === key && l.articles.includes(id)));
      return { what: 'link' as const, key, ...((!named || left.length) && { without: left }) };
    }),
    ...[...from.rules.properties.keys()].filter((name) => named.has(name) && differs(`property ${name}`)).map((key) => ({ what: 'property' as const, key })),
  ];
  if (!links.length) return { text: null, links, kept };
  inBlocks(from, 'links');
  if (properties.length) inBlocks(from, 'properties');
  let { text } = to;
  for (const name of properties) text = withEntry(text, from, 'properties', name);
  for (const key of links) text = withEntry(text, from, 'links', key);
  const places = [...properties.map((name) => `property ${name}`), ...links.map((key) => `link ${key}`)];
  return { text: (BOM.exec(project)?.[0] ?? '') + checked('project', text, own, places), links, kept };
}
