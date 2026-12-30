// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One article of a library as a project gets it: the name and text of its files, its place in the outline,
// the references that it cites and the images that it links to. Pure: the program reads and writes the files.
import { eachRead } from 'openspecs-core/critic';
import { ArticleMetaError, readFrontMatter, textOf } from 'openspecs-core/meta';
import { notationText } from 'openspecs-core/model/blocks';
import { allBlocks, parseDoc } from 'openspecs-core/model/doc';
import { parseRef } from 'openspecs-core/notation/constructs';
import { constructSpans } from 'openspecs-core/notation/scan';
import { dumpYaml, type YamlValue } from 'openspecs-core/yaml/pyyaml';
import { PROJECT_SCHEMA } from 'openspecs-core/yaml/schema';
import { isMap, parseDocument, visit, type Document } from 'yaml';
import { issue, type Issue } from './issues.ts';
import { ArticleFormatError, baseEntries, cutFrontMatter, isKeyOf, isReadFormat, setMeta, SPEC_FORMAT, writeFrontMatter } from './meta.ts';
import type { ProjectNode, Tree } from './outline.ts';
import { keepSpelling } from './yaml.ts';

// ------------------------------------------------------------------ the article

/** The name of the copy of a library file: the scheme goes before it, so that two libraries with one code stay apart. */
export function projectFileName(name: string, scheme: string): string {
  const prefix = scheme.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return !prefix || name.startsWith(`${prefix}-`) ? name : `${prefix}-${name}`;
}

/**
 * A library article as the project `project` (its code) has it in `lot`: with the links to its base and its project in
 * place of those that it had. Every other key stays as it is written; line ends become `\n`. `commit`: the version of the library, or ''.
 */
export function articleCopy(text: string, { project, lot, commit }: { project: string; lot: string; commit: string }): string {
  const lf = text.replace(/\r\n?/g, '\n');
  const meta = readFrontMatter(lf);
  if (!meta) throw new ArticleMetaError('no front matter');
  if (!isReadFormat(meta)) throw new ArticleFormatError();
  const id = textOf(meta.id);
  if (!id) throw new ArticleMetaError("no 'id' in the front matter");
  const { head, rest } = cutFrontMatter(lf);
  const links = Object.keys(meta).filter((k) => isKeyOf('project', k) || isKeyOf('base', k));
  const own = {
    spec_format: textOf(meta.spec_format ?? SPEC_FORMAT), project, project_lot: lot, project_number: '', project_status: 'draft',
    ...baseEntries({ scheme: textOf(meta.scheme), edition: textOf(meta.edition), code: textOf(meta.code), id }), base_commit: commit,
  };
  try {
    return setMeta(head, { ...Object.fromEntries(links.map((k) => [k, null])), ...own }) + rest;
  } catch (e) {
    if (!(e instanceof ArticleMetaError)) throw e;
    // its keys do not each stand on a line (`{id: x}`)
    const bom = head.startsWith('\uFEFF') ? '\uFEFF' : '';
    return bom + writeFrontMatter({ ...Object.fromEntries(Object.entries(meta).filter(([k]) => !links.includes(k))), ...own }) + rest;
  }
}

/** The outline with the article at the end of the lot `key`; a lot that is not there is made, its key its title in `lang`. */
export function appendArticle<T extends Tree>(p: T, key: string, article: string, lang: string): T {
  const node: ProjectNode = { article, children: [] };
  const lots = p.lots.some((l) => l.key === key)
    ? p.lots.map((l) => (l.key === key ? { ...l, children: [...l.children, node] } : l))
    : [...p.lots, { key, title: { [lang]: key }, children: [node] }];
  return { ...p, lots };
}

// ------------------------------------------------------------------ references

/** A `_references.yaml` that cannot be read. */
export class ReferencesError extends Error {
  override name = 'ReferencesError';
}

/** The keys of the documents that an article cites (`{ref#…}`). Throws ArticleError for a text that cannot be read. */
export const citedReferences = (text: string): string[] => [...new Set(allBlocks(parseDoc(text)).map(notationText).flatMap((t) =>
  constructSpans(t).filter((s) => s.kind === 'ref').map((s) => parseRef(t.slice(s.start, s.end)).key)))];

interface References { doc: Document; entries: Record<string, unknown> }

function readReferences(text: string, whose: string): References {
  const doc = parseDocument(text, PROJECT_SCHEMA);
  if (doc.errors[0]) throw new ReferencesError(`the _references.yaml of the ${whose} is not valid YAML: ${doc.errors[0].message.split('\n')[0]!.replace(/:$/, '')}`);
  visit(doc, { Scalar: (_key, n) => keepSpelling(n, 'boolean') });
  return { doc, entries: entriesOf(doc.toJS(), whose) };
}

function entriesOf(data: unknown, whose: string): Record<string, unknown> {
  if (data === null || data === undefined) return {};
  if (typeof data !== 'object' || Array.isArray(data)) throw new ReferencesError(`the _references.yaml of the ${whose} is no mapping`);
  return data as Record<string, unknown>;
}

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** With sorted keys, at every level. */
function sorted(v: unknown): YamlValue {
  if (Array.isArray(v)) return v.map(sorted);
  if (v === null || typeof v !== 'object') return v as YamlValue;
  return Object.fromEntries(Object.entries(v).sort(([a], [b]) => byCode(a, b)).map(([k, x]) => [k, sorted(x)]));
}

const said = (v: unknown): string => JSON.stringify(sorted(v));

/** The text of a `_references.yaml` with the entries `added` at its end; every byte that is there stays. */
function withEntries(text: string, { doc, entries }: References, added: Record<string, unknown>): string {
  const root = doc.contents;
  const eol = /\r?\n/.exec(text)?.[0] ?? '\n';
  let out: string;
  if (isMap(root) && root.flow) {
    const close = root.range![1] - 1;
    const more = Object.entries(added).map(([key, v]) => `${JSON.stringify(key)}: ${said(v)}`).join(', ');
    out = `${text.slice(0, close)}${root.items.length ? ', ' : ''}${more}${text.slice(close)}`;
  } else {
    // in the column of the entries that are there, before the sign that ends the document
    const before = isMap(root) ? text.slice(text.lastIndexOf('\n', root.range![0] - 1) + 1, root.range![0]) : '';
    const lines = dumpYaml(sorted(added) as Record<string, YamlValue>, 'project').replace(/^(?=.)/gm, /^ *$/.test(before) ? before : '').replaceAll('\n', eol);
    const end = /^\.\.\.(?=\s|$)/m.exec(text)?.index ?? text.length;
    out = `${text.slice(0, end)}${end && !/(?:\n|^\uFEFF)$/.test(text.slice(0, end)) ? eol : ''}${lines}${text.slice(end)}`;
  }
  const isWhole = (): boolean => {
    try {
      return said(readReferences(out, 'project').entries) === said({ ...entries, ...added });
    } catch {
      return false;
    }
  };
  if (!isWhole()) throw new ReferencesError(`the _references.yaml of the project is written in a form that nothing can be added to; add there by hand: ${Object.keys(added).join(', ')}`);
  return out;
}

/**
 * The `_references.yaml` of a project with the entries `keys` of that of the library; each text null without a file. `text` is
 * null when nothing is added; what is there stays as it is written, and the new entries follow it. An entry that the project has is kept: another one in the library gives
 * W-REF-CONFLICT. One that neither has gives W-REF-NOTFOUND.
 */
export function addReferences(project: string | null, library: string | null, keys: Iterable<string>): { text: string | null; issues: Issue[] } {
  const cited = [...new Set(keys)].sort(byCode);
  if (!cited.length) return { text: null, issues: [] };
  const read = readReferences(project ?? '', 'project');
  const [own, theirs] = [read.entries, readReferences(library ?? '', 'library').entries];
  const issues: Issue[] = [];
  const tell = (code: 'W-REF-CONFLICT' | 'W-REF-NOTFOUND', reference: string, message: string): void => void issues.push(issue(code, message, { file: '_references.yaml', reference }));
  const added: Record<string, unknown> = {};
  for (const key of cited) {
    if (!Object.hasOwn(theirs, key)) {
      if (!Object.hasOwn(own, key)) tell('W-REF-NOTFOUND', key, `reference '${key}' is not in the _references.yaml of the library`);
    } else if (!Object.hasOwn(own, key)) added[key] = theirs[key];
    else if (said(own[key]) !== said(theirs[key])) {
      tell('W-REF-CONFLICT', key, `reference '${key}' differs between the library and the project; the project entry is kept`);
    }
  }
  return { text: Object.keys(added).length ? withEntries(project ?? '', read, added) : null, issues };
}

// ------------------------------------------------------------------ images

const IMAGE_TYPE = /^(.+)\.(png|jpe?g|gif|bmp|svg|webp|avif)$/i;
/** Where a link leads: bare (its parentheses in pairs) or in `<…>`. */
const TARGET = String.raw`(<[^>\n]*>|(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))+)`;
const TITLE = String.raw`(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?`;
/** `![alt](link`; and `![[link` of an image, in a table before `\|`. */
const IMAGE = new RegExp(String.raw`(!\[(?:\\.|[^\]\\])*\]\(\s*)${TARGET}|(!\[\[\s*)([^\]|\\\n]+\.(?:avif|bmp|gif|jpe?g|png|svg|webp))(?=\s*(?:\\?\||\]\]))`, 'iy');
/** The rest of a link behind its text, from `](`. */
const LINK = new RegExp(String.raw`\]\(\s*${TARGET}${TITLE}\s*\)`, 'y');
/** `[name]: link` on a line. */
const DEFINITION = new RegExp(String.raw`(?<=^[ \t>]*)\[(?!\^)([^\]\n]+)\]:[ \t]*${TARGET}${TITLE}[ \t]*$`, 'my');
const TAG = /<[a-z][^>]*?\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/iy;

const FRONT = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\n)??---[ \t]*(?:\r?\n|$)/;
/** Front matter, whatever its line ends, and the text behind it. */
function cut(text: string): [front: string, body: string] {
  const at = FRONT.exec(text)?.[0].length ?? 0;
  return [text.slice(0, at), text.slice(at)];
}

/** What `re`, a sticky one, finds at `i`. */
function matchAt(re: RegExp, text: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(text);
}

/**
 * The text with the link of each image, `![…](link)` or `![[link]]`, replaced by what `to` gives for it; the same link stays
 * as it is written. What stands in code, in a comment or in the front matter is no image.
 */
export function relinkImages(text: string, to: (link: string) => string): string {
  const [front, body] = cut(text);
  let out = front;
  let at = 0;
  eachRead(body, (i) => {
    const m = body[i] === '!' ? matchAt(IMAGE, body, i) : null;
    if (!m) return i + 1;
    out += body.slice(at, i) + (m[1] === undefined ? m[3]! + to(m[4]!) : m[1] + to(m[2]!));
    at = i + m[0].length;
    return at;
  });
  return out + body.slice(at);
}

/** Whether a link leads to a file, not to a web address or a place in the text. */
const isFileLink = (link: string): boolean => {
  const path = imagePath('', link);
  return path !== undefined && path !== '';
};

/**
 * The links to a file, each once, that `relinkImages` does not touch: of `<img src>` or another tag, of `[text](link)`, and of
 * `[name]: link` that a text or an image names. A web address or a place in the text is none.
 */
export function linksLeft(text: string): string[] {
  const body = cut(text)[1];
  /** `name`: of a definition, which counts when something names it. */
  const found: { link: string; name?: string }[] = [];
  const named = new Set<string>();
  const nameOf = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();
  eachRead(body, (i) => {
    const c = body[i];
    if (c === '!') return i + (matchAt(IMAGE, body, i)?.[0].length ?? 1);
    if (c === '<') {
      const m = matchAt(TAG, body, i);
      if (m) found.push({ link: m[1] ?? m[2] ?? m[3]! });
      return i + (m?.[0].length ?? 1);
    }
    if (c === '[') {
      const m = matchAt(DEFINITION, body, i);
      if (m) {
        found.push({ link: m[2]!, name: nameOf(m[1]!) });
        return i + m[0].length;
      }
      const name = matchAt(/\[([^[\]\n]+)\]/y, body, i)?.[1];
      if (name) named.add(nameOf(name));
    } else if (c === ']') {
      const m = matchAt(LINK, body, i);
      if (m) found.push({ link: m[1]! });
      return i + (m?.[0].length ?? 1);
    }
    return i + 1;
  });
  const links = found.filter(({ link, name }) => isFileLink(link) && (name === undefined || named.has(name))).map(({ link }) => link);
  return [...new Set(links)];
}

/**
 * The file that an image link points to: its path from the root of the source, for an article in the folder `folder` of it.
 * Null when it leads out of the source; undefined for a web address.
 */
export function imagePath(folder: string, link: string): string | null | undefined {
  let target = link.startsWith('<') ? link.slice(1, -1) : link.replace(/\\([!-/:-@[-`{-~])/g, '$1');
  if (/^(?:[a-z][a-z0-9+.-]+:|\/\/|#)/i.test(target)) return undefined;
  try {
    target = decodeURIComponent(target);
  } catch { /* a `%` on its own */ }
  target = target.replaceAll('\\', '/');
  if (/^(?:\/|[a-z]:)/i.test(target)) return null;
  const out = folder ? folder.split('/') : [];
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') out.push(part);
    else if (out.pop() === undefined) return null;
  }
  return out.join('/');
}

/** The name of an image in a project, without blanks, accents or signs that a link would have to escape; `n` above 1 when the name is taken. Null for a file that is no image. */
export function imageName(file: string, n = 1): string | null {
  const [, stem, type] = IMAGE_TYPE.exec(file) ?? [];
  if (!stem || !type) return null;
  const clean = stem.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'image';
  return `${clean}${n > 1 ? `-${n}` : ''}.${type.toLowerCase()}`;
}
