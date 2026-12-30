// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The index of the article files of a project: files
// `<lot folder>/<stem>.<lang>.md` (folders starting with `_`, such as `_history`, are not lots),
// paired by their front-matter `id`; the main file is the one whose `lang` equals `main_lang`.
// Nothing here throws on a bad file: it is skipped and reported .
import { readFrontMatter } from 'openspecs-core/meta';
import { isReadFormat } from './meta.ts';
import { languageFile } from './names.ts';
import { lotArticles } from './nodes.ts';
import type { Tree } from './outline.ts';

export interface ArticleFile {
  rel: string;
  lang: string;
}

export interface ArticleEntry {
  id: string;
  /** Folder of the main-language file (or of the first file when there is none). */
  lotKey: string;
  /** Root-relative path of the main-language file (`lang` = `main_lang`). */
  mainRel: string | null;
  files: ArticleFile[];
  /** Title per language, from each language file. */
  title: Record<string, string>;
  /** `project_number` of the main file (or of the first file when there is none); for an article
   * numbered by hand, of a file that says so, the main file first. */
  number?: string;
  /** Any language file says `project_number_manual: true`. */
  numberManual: boolean;
  /** The front matter of the main file (or of the first file when there is none). */
  meta: Record<string, unknown>;
}

/** What does not fit between an outline and the files beside it. */
export type ProjectWarning =
  | { kind: 'missing-file'; id: string }
  | { kind: 'unlisted-file'; rel: string }
  | { kind: 'no-main'; id: string }
  | { kind: 'unreadable-file'; rel: string; reason: string }
  /** A Markdown file in the folder of a lot whose name is not that of an article file, such as a copy that a shared folder makes of a conflict: it is not read. */
  | { kind: 'misnamed-file'; rel: string }
  /** An article file whose front matter has no `id`: it belongs to no article. */
  | { kind: 'no-id-file'; rel: string }
  /** An article whose `spec_format` is of another major version (E-FORMAT): its text is not read. */
  | { kind: 'format-file'; rel: string }
  /** `kept`: the file of the same article and language that is used. */
  | { kind: 'duplicate-file'; id: string; rel: string; kept: string };

export interface ArticleIndex {
  byId: Map<string, ArticleEntry>;
  warnings: ProjectWarning[];
}

/** The language in the name of an article file (`<lot folder>/<stem>.<lang>.md`; folders starting with `_`, such as `_history`, hold none), else null. */
export function articleFileLang(rel: string): string | null {
  const [folder, name, ...deeper] = rel.split('/');
  return name && !deeper.length && !folder!.startsWith('_') ? (languageFile(name)?.lang ?? null) : null;
}

/** Whether a path is that of a Markdown file in the folder of a lot that is no article file by its name. A README, and a name that starts with `_` or `.`, are meant so. */
export function isMisnamed(rel: string): boolean {
  const [folder, name, ...deeper] = rel.split('/');
  return !!name && !deeper.length && !/^[_.]/.test(folder!) && /\.md$/i.test(name) && !/^(?:README|[_.])/i.test(name) && languageFile(name) === null;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : v == null || typeof v === 'object' ? undefined : String(v));

/**
 * Index of article files (root-relative paths with `/`). Pass all `.md` files of the lot folders: one whose name is
 * not that of an article file gives `misnamed-file`, its text is not looked at (`isMisnamed`); other paths are ignored. A file that cannot be read gives `unreadable-file`, one whose front
 * matter has no `id` gives `no-id-file` (it belongs to no article); a second file of the same id
 * and language (a copy) gives `duplicate-file` and is left out. An article is numbered by hand when any of
 * its language files says `project_number_manual: true`; its number is then the one of a file that says so, the main file first.
 */
export function indexArticles(files: { rel: string; text: string }[]): ArticleIndex {
  const byId = new Map<string, ArticleEntry>();
  const warnings: ProjectWarning[] = [];
  /** The file kept for each article and language. */
  const seenLang = new Map<string, string>();
  /** Per article: the number and manual flag of each of its files, main file first. */
  const numbers = new Map<string, { number: string | undefined; manual: boolean }[]>();
  // Shortest path first, so that of a file and its copy (`… - Copie.fr.md`, `… (1).fr.md`) the
  // original is kept and the copy reported.
  const order = (a: { rel: string }, b: { rel: string }): number => a.rel.length - b.rel.length || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);
  for (const f of [...files].sort(order)) {
    const parts = f.rel.split('/');
    const fileLang = articleFileLang(f.rel);
    if (!fileLang) {
      if (isMisnamed(f.rel)) warnings.push({ kind: 'misnamed-file', rel: f.rel });
      continue;
    }
    let meta: Record<string, unknown> | null;
    try {
      meta = readFrontMatter(f.text);
    } catch (e) {
      warnings.push({ kind: 'unreadable-file', rel: f.rel, reason: (e as Error).message });
      continue;
    }
    const id = text(meta?.id);
    if (!meta || !id) {
      warnings.push({ kind: 'no-id-file', rel: f.rel });
      continue;
    }
    if (!isReadFormat(meta)) warnings.push({ kind: 'format-file', rel: f.rel });
    const lang = text(meta.lang) ?? fileLang;
    const kept = seenLang.get(`${id}\n${lang}`);
    if (kept !== undefined) {
      warnings.push({ kind: 'duplicate-file', id, rel: f.rel, kept });
      continue;
    }
    seenLang.set(`${id}\n${lang}`, f.rel);
    let e = byId.get(id);
    // Both missing counts too; the first main file is kept.
    const isMain = meta.lang === meta.main_lang && e?.mainRel == null;
    if (!e) {
      e = { id, lotKey: parts[0]!, mainRel: null, files: [], title: {}, numberManual: false, meta };
      byId.set(id, e);
    }
    e.files.push({ rel: f.rel, lang });
    const title = text(meta.title);
    if (title !== undefined) e.title[lang] = title;
    // Lot folder and number: from the main file, else from the first file.
    if (isMain || (e.files.length === 1 && e.mainRel === null)) {
      if (isMain) e.mainRel = f.rel;
      e.lotKey = parts[0]!;
      e.meta = meta;
      const number = text(meta.project_number);
      if (number === undefined) delete e.number;
      else e.number = number;
    }
    const own = { number: text(meta.project_number), manual: meta.project_number_manual === true };
    const list = numbers.get(id) ?? [];
    if (isMain) list.unshift(own);
    else list.push(own);
    numbers.set(id, list);
  }
  // By hand when any file says so; the number of the first such file (main first).
  for (const [id, list] of numbers) {
    const e = byId.get(id)!;
    const manual = list.find((x) => x.manual);
    e.numberManual = manual !== undefined;
    if (manual) {
      if (manual.number === undefined) delete e.number;
      else e.number = manual.number;
    }
  }
  for (const e of byId.values()) e.files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { byId, warnings };
}

/**
 * What does not match between `_project.yaml` and the files: a listed id with no file
 * (`missing-file`), a file whose id is not listed (`unlisted-file`), a listed article with no
 * main-language file (`no-main`); then the index's own warnings (unreadable, duplicate files).
 */
export function projectWarnings(p: Tree, index: ArticleIndex): ProjectWarning[] {
  const listed = new Set(p.lots.flatMap((l) => lotArticles(l)));
  const out: ProjectWarning[] = [];
  for (const id of listed) {
    const e = index.byId.get(id);
    if (!e) out.push({ kind: 'missing-file', id });
    else if (e.mainRel === null) out.push({ kind: 'no-main', id });
  }
  for (const e of index.byId.values()) {
    if (!listed.has(e.id)) for (const f of e.files) out.push({ kind: 'unlisted-file', rel: f.rel });
  }
  return [...out, ...index.warnings];
}
