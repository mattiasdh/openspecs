// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A project folder: its outline, its article files and its quantities; and how issues are printed.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { projectMarks, type OpenMarks } from 'openspecs-export';
import {
  articleFileLang, indexArticles, isMisnamed, isQuantityFile, knownPosts, latestFiles, latestQuantities, OutlineError, parseOutline, QuantityFileError, readQuantityFile, relabelledPosts, type ArticleIndex, type Issue, type KnownPost, type Outline, type QtyLine,
} from 'openspecs-project';
import { safe, type ExitCode } from './command.ts';
import { isFile, isFolder, readText, Refused } from './files.ts';

export const PROJECT = '_project.yaml';

export interface Project {
  root: string;
  /** Of `_project.yaml`, as read. */
  text: string;
  outline: Outline;
  /** Of the articles: path in the project, with `/`, to text; '' for a file whose name is not that of an article (W-ARTICLE-FILE). */
  files: Map<string, string>;
  index: ArticleIndex;
}

/** The outline in the text of the `_project.yaml` of `root`. */
export function readOutline(root: string, text: string): Outline {
  try {
    return parseOutline(text);
  } catch (e) {
    if (!(e instanceof OutlineError)) throw e;
    throw new Refused(`${e.code} ${join(root, PROJECT)}: ${e.message.replace(/^_project\.yaml: /, '').trim().split('\n')[0]}`);
  }
}

/** The Markdown files in the folders of the lots. */
function readFiles(root: string, outline: Outline): Map<string, string> {
  const rels = outline.lots.flatMap(({ key }) => (isFolder(join(root, key)) ? readdirSync(join(root, key)).sort().map((name) => `${key}/${name}`) : []));
  return new Map(rels.filter((rel) => (articleFileLang(rel) !== null || isMisnamed(rel)) && isFile(join(root, rel))).map((rel) => [rel, isMisnamed(rel) ? '' : readText(join(root, rel))]));
}

export const isProject = (root: string): boolean => isFile(join(root, PROJECT));

export function loadProject(root: string): Project {
  if (!isProject(root)) throw new Refused(`${root}: not a project folder (no ${PROJECT})`);
  const text = readText(join(root, PROJECT));
  const outline = readOutline(root, text);
  const files = readFiles(root, outline);
  return { root, text, outline, files, index: indexArticles([...files].map(([rel, text]) => ({ rel, text }))) };
}

const quantityFolder = (root: string): string => join(root, 'quantities');

const quantityNames = (folder: string): string[] => (isFolder(folder) ? readdirSync(folder).filter((name) => isFile(join(folder, name))) : []);

/** The files of `folder` by these names, each with its lines. */
function readQuantities(folder: string, names: readonly string[]): { name: string; lines: QtyLine[] }[] {
  try {
    return names.map((name) => ({ name, lines: readQuantityFile(name, readText(join(folder, name))) }));
  } catch (e) {
    throw e instanceof QuantityFileError ? new Refused(join(folder, e.message)) : e;
  }
}

/** The lines of the files in `quantities/` that count, and what is wrong with the files. */
export function loadQuantities(root: string): { lines: QtyLine[]; issues: Issue[] } {
  const folder = quantityFolder(root);
  const all = quantityNames(folder);
  const { names, issues } = latestFiles(all);
  const counting = readQuantities(folder, names);
  const read = latestQuantities(counting);
  // the older files only say what a letter stood for: one that cannot be read is passed over
  const older = all.filter((name) => isQuantityFile(name) && !names.includes(name)).flatMap((name) => {
    try {
      return readQuantities(folder, [name]);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return [];
    }
  });
  return { lines: read.lines, issues: [...issues, ...read.issues, ...relabelledPosts([...older, ...counting])] };
}

/** By article, the letters of sub-posts that the quantity files in `quantities/` hold, also those that no longer count. */
export function loadKnownPosts(root: string): Map<string, KnownPost[]> {
  const folder = quantityFolder(root);
  return knownPosts(readQuantities(folder, quantityNames(folder).filter(isQuantityFile)));
}

/** An issue of a project, or of another library that reads one. */
type Printed = Pick<Issue, 'level' | 'message' | 'file'> & { code: string; line?: number };

/** A line for each issue, then their number; 1 when one is an error. */
export function printIssues(root: string, issues: readonly Printed[]): ExitCode {
  for (const { level, code, file, line, message } of issues) console.log(safe(`${level} ${code} ${file ? join(root, file) : root}:${line ?? '-'} ${message}`));
  const errors = issues.filter((i) => i.level === 'error').length;
  console.log(`${errors} errors, ${issues.length - errors} warnings`);
  return errors ? 1 : 0;
}

export const reviewLabel = (n: number): string => `${n} ${n === 1 ? 'mark' : 'marks'} to review`;
export const brokenLabel = (n: number): string => `${n} broken ${n === 1 ? 'mark' : 'marks'}`;

/** Refuses to print articles that hold review marks: a decision that nobody took, or signs in the text. */
export function refuseMarks(found: readonly OpenMarks[], where: string): void {
  if (!found.length) return;
  const [open, broken] = [found.reduce((n, m) => n + m.open, 0), found.reduce((n, m) => n + m.broken, 0)];
  const what = [...(open ? [reviewLabel(open)] : []), ...(broken ? [brokenLabel(broken)] : [])].join(' and ');
  const names = found.slice(0, 3).map((m) => m.rel).join(', ') + (found.length > 3 ? ', ...' : '');
  throw new Refused(`${what} in ${found.length} ${found.length === 1 ? 'file' : 'files'}: ${names}; ${broken ? 'resolve or repair them first' : 'resolve them first'} (openspecs marks ${where})`);
}

export const refuseProjectMarks = (p: Project): void => refuseMarks(projectMarks(p.files), p.root);
