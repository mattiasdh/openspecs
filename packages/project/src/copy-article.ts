// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One article of a library as a project gets it: the name and text of its files, its place in the outline,
// the references that it cites and the images that it links to. Pure: the program reads and writes the files.
import { ArticleMetaError, readFrontMatter } from 'openspecs-core/meta';
import { notationText } from 'openspecs-core/model/blocks';
import { allBlocks, parseDoc } from 'openspecs-core/model/doc';
import { parseRef } from 'openspecs-core/notation/constructs';
import { constructSpans } from 'openspecs-core/notation/scan';
import { dumpYaml, type YamlValue } from 'openspecs-core/yaml/pyyaml';
import { PROJECT_SCHEMA } from 'openspecs-core/yaml/schema';
import { parse } from 'yaml';
import { issue, type Issue } from './issues.ts';
import { ArticleFormatError, baseEntries, cutFrontMatter, isKeyOf, isReadFormat, setMeta, SPEC_FORMAT, writeFrontMatter } from './meta.ts';
import type { ProjectNode, Tree } from './outline.ts';

// ------------------------------------------------------------------ the article

/** The name of the copy of a library file: the scheme goes before it, so that two libraries with one code stay apart. */
export function projectFileName(name: string, scheme: string): string {
  const prefix = scheme.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return !prefix || name.startsWith(`${prefix}-`) ? name : `${prefix}-${name}`;
}

const textOf = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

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

function references(text: string | null, whose: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = parse(text ?? '', PROJECT_SCHEMA);
  } catch (e) {
    throw new ReferencesError(`the _references.yaml of the ${whose} is not valid YAML: ${(e as Error).message.split('\n')[0]!.replace(/:$/, '')}`);
  }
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

/**
 * The `_references.yaml` of a project with the entries `keys` of that of the library; each text null without a file. `text` is
 * null when nothing is added. An entry that the project has is kept: another one in the library gives
 * W-REF-CONFLICT. One that neither has gives W-REF-NOTFOUND.
 */
export function addReferences(project: string | null, library: string | null, keys: Iterable<string>): { text: string | null; issues: Issue[] } {
  const cited = [...new Set(keys)].sort(byCode);
  if (!cited.length) return { text: null, issues: [] };
  const [own, theirs] = [references(project, 'project'), references(library, 'library')];
  const issues: Issue[] = [];
  const tell = (code: 'W-REF-CONFLICT' | 'W-REF-NOTFOUND', message: string): void => void issues.push(issue(code, message, { file: '_references.yaml' }));
  const added: Record<string, unknown> = {};
  for (const key of cited) {
    if (!Object.hasOwn(theirs, key)) {
      if (!Object.hasOwn(own, key)) tell('W-REF-NOTFOUND', `reference '${key}' is not in the _references.yaml of the library`);
    } else if (!Object.hasOwn(own, key)) added[key] = theirs[key];
    else if (JSON.stringify(sorted(own[key])) !== JSON.stringify(sorted(theirs[key]))) {
      tell('W-REF-CONFLICT', `reference '${key}' differs between the library and the project; the project entry is kept`);
    }
  }
  return { text: Object.keys(added).length ? dumpYaml(sorted({ ...own, ...added }) as Record<string, YamlValue>, 'project') : null, issues };
}

// ------------------------------------------------------------------ images

const IMAGE_TYPE = /^(.+)\.(png|jpe?g|gif|bmp|svg|webp|avif)$/i;
/** `![alt](link`, the link bare (its parentheses in pairs) or in `<…>`; and `![[link` of an image. */
const IMAGE = /(!\[(?:\\.|[^\]\\])*\]\(\s*)(<[^>\n]*>|(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))+)|(!\[\[\s*)([^\]|\n]+\.(?:avif|bmp|gif|jpe?g|png|svg|webp))(?=\s*(?:\||\]\]))/gi;

/** The text with each image link replaced by what `to` gives for it; the same link stays as it is written. */
export const relinkImages = (text: string, to: (link: string) => string): string =>
  text.replace(IMAGE, (_all, before: string | undefined, link: string, wiki: string, name: string) => (before === undefined ? wiki + to(name) : before + to(link)));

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
