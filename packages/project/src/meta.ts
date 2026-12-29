// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The front matter of an article (format, section 3): the keys in writing order, that of a new
// article, and changes to that of a file, made on the lines themselves so that every other byte stays as it
// was: other keys, quoting, comments (also those beside and under a value that changes or goes), line ends,
// a byte order mark. Each change checks that its result reads back to the value asked for; if not, it
// throws instead of returning a broken file. Reading it is the work of `openspecs-core/meta`.
import { isMap, isNode, isScalar, parseDocument } from 'yaml';
import { ArticleMetaError, isOldFormat, readFrontMatter, unknownMajor } from 'openspecs-core/meta';
import { dumpYaml, yamlString, type YamlValue } from 'openspecs-core/yaml/pyyaml';
import { META_SCHEMA } from 'openspecs-core/yaml/schema';
import { placeOf } from './keys.ts';

/** The version of the format that is written. */
export const SPEC_FORMAT = '1.0';

const FIRST = ['spec_format', 'id', 'scheme', 'edition', 'code', 'parent', 'title', 'kind', 'lang', 'main_lang', 'classifications'];
/** The keys of what an article follows, and of its place in a project, in writing order. */
export const LINK_KEYS = {
  translates: ['translates_lang', 'translates_version'],
  project: ['project', 'project_lot', 'project_number', 'project_number_manual', 'project_status'],
  base: ['base_scheme', 'base_edition', 'base_code', 'base_id', 'base_commit', 'base_version'],
} as const;
export const KNOWN_KEYS: readonly string[] = [...FIRST, ...LINK_KEYS.translates, ...LINK_KEYS.project, ...LINK_KEYS.base];

/** Whether a front matter key is one the format gives to a link: `isKeyOf('base', 'base_id')`. Not `project_manager`, a key of the user's own; every `source_*` is the format's. */
export const isKeyOf = (link: keyof typeof LINK_KEYS | 'source', key: string): boolean =>
  (link === 'source' ? key.startsWith('source_') : (LINK_KEYS[link] as readonly string[]).includes(key));

/** Front matter that is not that of format 1.x (E-FORMAT): the article is not read or changed. */
export class ArticleFormatError extends ArticleMetaError {
  override name = 'ArticleFormatError';
  constructor() {
    super('the front matter is not that of format 1.x');
  }
}

/** Whether front matter is that of format 1.x, as the check E-FORMAT has it; none at all is. */
export const isReadFormat = (meta: Record<string, unknown> | null): boolean => !isOldFormat(meta) && !unknownMajor(meta);

/** The keys in writing order: the known ones, then `source_*`, then the others as they come. */
function orderedMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const rank = (k: string): number => {
    const i = KNOWN_KEYS.indexOf(k);
    return i >= 0 ? i : KNOWN_KEYS.length + (k.startsWith('source_') ? 0 : 1);
  };
  return Object.fromEntries(Object.entries(meta).sort(([a], [b]) => rank(a) - rank(b)));
}

/** The front matter of a new article, fences included ('' without any key). */
export const writeFrontMatter = (meta: Record<string, unknown>): string =>
  Object.keys(meta).length ? `---\n${dumpYaml(orderedMeta(meta) as { [key: string]: YamlValue }, 'meta')}---\n` : '';

interface Line {
  body: string;
  /** '\n', '\r\n', or '' for a last line without a line break. */
  end: string;
}

function splitLines(text: string): Line[] {
  const out: Line[] = [];
  let i = 0;
  while (i < text.length) {
    const j = text.indexOf('\n', i);
    if (j < 0) {
      out.push({ body: text.slice(i), end: '' });
      break;
    }
    const crlf = j > i && text[j - 1] === '\r';
    out.push({ body: text.slice(i, crlf ? j - 1 : j), end: crlf ? '\r\n' : '\n' });
    i = j + 1;
  }
  return out;
}

const joinLines = (lines: Line[]): string => lines.map((l) => l.body + l.end).join('');

/** The index of the closing fence among the lines of an article that has front matter (`readFrontMatter`): the first fence behind the first line, by the library's rule (a BOM may stand before it). */
const closingLine = (lines: readonly string[]): number => lines.findIndex((l, i) => i > 0 && l.replace(/^\uFEFF/, '').trimEnd() === '---');

/**
 * An article with front matter (`readFrontMatter`), its line ends `\n`, cut behind the closing fence: `head`, the
 * front matter with both fences written plain (a BOM stays), and `rest`, what follows.
 */
export function cutFrontMatter(text: string): { head: string; rest: string } {
  const lines = text.split('\n');
  const close = closingLine(lines);
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  return { head: [`${bom}---`, ...lines.slice(1, close), '---', ''].join('\n'), rest: lines.slice(close + 1).join('\n') };
}

/** Throws ArticleFormatError for an article that is not in format 1.x; front matter that is broken otherwise passes. */
export function assertReadFormat(text: string): void {
  let meta: Record<string, unknown> | null;
  try {
    meta = readFrontMatter(text);
  } catch {
    return;
  }
  if (!isReadFormat(meta)) throw new ArticleFormatError();
}

/** An entry of the front matter: its lines, those behind its value (blank lines and comments, up to the next key), and a comment on the line of a value of one line. */
interface Entry {
  key: string;
  own: Line[];
  behind: Line[];
  beside: string;
}

/** A blank line, or a comment at the left margin: an indented `#` may belong to the value. */
const isBehind = (l: Line): boolean => /^(?:[ \t]*|#.*)$/.test(l.body);

/** The entries between the two fences, and the lines before the first; null when they do not each start on a line of their own. */
function entriesOf(lines: Line[]): { head: Line[]; entries: Entry[] } | null {
  const starts = [0];
  for (const l of lines) starts.push(starts.at(-1)! + l.body.length + 1);
  const rowOf = (at: number): number => starts.findLastIndex((x) => x <= at);
  const top = parseDocument(lines.map((l) => `${l.body}\n`).join(''), META_SCHEMA).contents;
  if (top === null) return { head: lines, entries: [] };
  if (!isMap(top) || top.flow) return null;
  const found: { key: string; row: number; beside: string }[] = [];
  for (const { key, value } of top.items) {
    if (!isScalar(key) || !key.range) return null;
    const row = rowOf(key.range[0]);
    if (key.range[0] !== starts[row] || found.at(-1)?.row === row) return null;
    // an empty value ends at the colon
    const line = lines[row]!.body;
    const range = isNode(value) ? value.range : null;
    const end = range && range[1] > range[0] ? range[1] : key.range[1] + /^[ \t]*:?/.exec(line.slice(key.range[1] - key.range[0]))![0].length;
    const beside = rowOf(end) === row ? /^[ \t]+#.*$/.exec(line.slice(end - starts[row]!))?.[0].trimEnd() ?? '' : '';
    found.push({ key: String(key.value), row, beside });
  }
  const entries = found.map(({ key, row, beside }, i): Entry => {
    const own = lines.slice(row, found[i + 1]?.row ?? lines.length);
    let n = own.length;
    while (n > 1 && isBehind(own[n - 1]!)) n -= 1;
    return { key, own: own.slice(0, n), behind: own.slice(n), beside };
  });
  return { head: lines.slice(0, found[0]?.row ?? lines.length), entries };
}

/** New lines for `key: value`; a multi-line value keeps the file's line ending. */
function entryLines(key: string, value: string, eol: string): Line[] {
  return `${key}: ${value}`.split('\n').map((body) => ({ body, end: eol }));
}

/** The lines of an article with front matter, the index of its closing fence and what it holds. */
function frame(text: string): { lines: Line[]; close: number; meta: Record<string, unknown>; eol: string } {
  const meta = readFrontMatter(text);
  if (!meta) throw new ArticleMetaError('the article has no front matter');
  if (!isReadFormat(meta)) throw new ArticleFormatError();
  const lines = splitLines(text);
  const close = closingLine(lines.map((l) => l.body));
  return { lines, close, meta, eol: lines[0]!.end || '\n' };
}

function checked(out: string, ok: (meta: Record<string, unknown>) => boolean, what: string): string {
  const meta = readFrontMatter(out);
  if (!meta || !ok(meta)) throw new ArticleMetaError(`cannot set ${what} without rewriting the front matter`);
  return out;
}

/**
 * The article with the top-level entries `values` (null: the entry is removed); only those lines
 * change, and a value that is the same stays as it is written. A missing key is added where
 * `placeOf` says. The comments under an entry that goes stand behind the one above it.
 */
export function setMeta(text: string, values: Record<string, string | boolean | null>): string {
  const { lines, close, meta: old, eol } = frame(text);
  const keys = Object.keys(values);
  const read = entriesOf(lines.slice(1, close));
  if (!read) throw new ArticleMetaError(`cannot set ${keys.join(', ')} without rewriting the front matter`);
  const { head, entries } = read;
  const kept = entries.filter((e, i) => {
    if (values[e.key] !== null) return true;
    if (e.behind.some((l) => l.body.includes('#'))) (entries.slice(0, i).findLast((x) => values[x.key] !== null)?.behind ?? head).push(...e.behind);
    return false;
  });
  for (const [key, value] of Object.entries(values)) {
    if (value === null) continue;
    const at = kept.find((e) => e.key === key);
    if (at && old[key] === value) continue;
    const own = entryLines(key, typeof value === 'string' ? yamlString(value, 'meta', 0) : String(value), at?.own.at(-1)!.end || eol);
    if (!at) kept.splice(placeOf(kept.map((e) => e.key), key, KNOWN_KEYS), 0, { key, own, behind: [], beside: '' });
    else {
      if (own.length === 1) own[0]!.body += at.beside;
      at.own = own;
    }
  }
  const out = [lines[0]!, ...head, ...kept.flatMap((e) => [...e.own, ...e.behind]), ...lines.slice(close)];
  return checked(joinLines(out), (m) => keys.every((k) => (values[k] === null ? !(k in m) : m[k] === values[k])), keys.join(', '));
}

/** The article with front matter `title: <title>`; only that entry's lines change. */
export const setTitle = (text: string, title: string): string => setMeta(text, { title });

/**
 * The article with `project_number: <number>`, and `project_number_manual: true` when `manual` (the
 * line is removed when false). `manual` null leaves that entry as it is (renumbering a file whose
 * flag is false or absent: an explicit `false` line stays).
 */
export const setNumber = (text: string, number: string, manual: boolean | null): string =>
  setMeta(text, { project_number: number, ...(manual === null ? {} : { project_number_manual: manual || null }) });

/**
 * The article with `project_lot: <lot>` when the file has
 * that entry; a file without it is returned unchanged.
 */
export const setProjectLot = (text: string, lot: string): string =>
  (readFrontMatter(text)?.project_lot === undefined ? text : setMeta(text, { project_lot: lot }));

/**
 * The article without the links it had (project, base, translation, source trace), then
 * with the entries `values` (null: removed): how a copy of an article starts in another place. The keys the format
 * does not know, the user's own, stay as they are written.
 */
export function relink(text: string, values: Record<string, string | null>): string {
  const links = Object.keys(readFrontMatter(text) ?? {})
    .filter((k) => (['project', 'base', 'translates', 'source'] as const).some((link) => isKeyOf(link, k)));
  return setMeta(text, { ...Object.fromEntries(links.map((k) => [k, null])), ...values });
}

/** The `base_*` entries of an article that follows the article `link`. */
export const baseEntries = (link: { scheme: string; edition: string; code: string; id: string }): Record<string, string> => ({
  base_scheme: link.scheme, base_edition: link.edition, base_code: link.code, base_id: link.id,
});
