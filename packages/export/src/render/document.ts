// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A document, its headings and articles in order, to one list of blocks, without the look.
import { splitFrontMatter } from 'openspecs-core/frontmatter';
import { countBroken, countCritic, hasCriticOpener } from 'openspecs-core/critic';
import { ArticleError } from 'openspecs-core/model/blocks';
import { NotationError } from 'openspecs-core/notation/notation';
import type { Codes } from 'openspecs-core/office';
import { mdPlain, mergeRuns, plainRun, pyTrim, titleRuns } from 'openspecs-core/render/runs';
import type { Block, Gap, Run } from 'openspecs-core/render/types';
import { frontText, readFrontMatter, textOf } from 'openspecs-core/meta';
import { OpenMarkError, renderArticle, type TitleOwner } from './article.ts';

/**
 * One line of the document. `level` starts at 1. `path`: of the article file, with `/`, from the
 * root of the set of files; the figures of the article are found from it. Without `number` an
 * article prints its own `code`.
 */
export type Entry =
  | { kind: 'heading'; level: number; number?: string; title: string }
  | { kind: 'article'; level: number; number?: string; path: string; text: string };

export interface DocumentInput {
  code: string;
  /** Without one, the code. */
  title: string;
  lang: string;
  entries: readonly Entry[];
  /** Reference key to the code printed for it. */
  refs?: ReadonlyMap<string, string>;
  codes?: Codes;
}

export interface ExportDoc { code: string; title: string; lang: string; blocks: DocBlock[]; gaps: Gap[] }
/** `article` and `number`: of the article the block belongs to (its `id`, else its path), null on a heading. */
export type DocBlock = Block & { article: string | null; number: string | null };
export interface OpenMarks { rel: string; open: number; broken: number }

/** Word's deepest heading style: a level above it is a bold paragraph. */
const MAX_WORD_LEVEL = 9;
const SIMULATED = '[reformulation proposée]';

/** The text of an article file after its front matter. */
const body = (text: string): string => splitFrontMatter(text.replace(/\r\n?/g, '\n')).body;

/** The title in the front matter of an article file; '' when there is none to read. */
function frontTitle(text: string): string {
  try {
    return textOf(readFrontMatter(text)?.title);
  } catch {
    return ''; // such a file is not printed
  }
}

/** An article file: `*.<lang>.md`, or `*.md` with front matter; not in a folder that starts with `_`. */
function isArticleFile(rel: string, text: string): boolean {
  const folders = rel.split('/');
  const name = folders.pop()!;
  if (folders.some((f) => f.startsWith('_')) || !name.endsWith('.md')) return false;
  return /.\.[a-z]{2,3}\.md$/.test(name) || splitFrontMatter(text.replace(/\r\n?/g, '\n')).fm !== '';
}

/**
 * The article files holding marks to review or broken ones, in their text or their title.
 * `files`: path, with `/`, to text.
 */
export function openMarks(files: ReadonlyMap<string, string>): OpenMarks[] {
  return [...files]
    .filter(([rel, text]) => isArticleFile(rel, text))
    .map(([rel, text]) => {
      const parts = [body(text), frontTitle(text)];
      return { rel, open: parts.reduce((n, t) => n + countCritic(t), 0), broken: parts.reduce((n, t) => n + countBroken(t), 0) };
    })
    .filter((m) => m.open || m.broken)
    .sort((a, b) => (a.rel < b.rel ? -1 : 1));
}

/** Percent-decoding; a sequence that is no UTF-8 stays as written. */
const unquote = (s: string): string =>
  s.replace(/(?:%[0-9a-f]{2})+/gi, (seq) => {
    try {
      return decodeURIComponent(seq);
    } catch {
      return seq;
    }
  });

/**
 * The path, from the root of the set of files, of the file `src` links to from the article file `rel`; '' for an empty
 * link, a web address, an absolute path, one that leaves that root and one to a folder.
 */
function figurePath(rel: string, src: string): string {
  const link = pyTrim(src).replace(/\\([!-/:-@[-`{-~])/g, '$1').replace(/^</, '').replace(/>$/, '');
  const path = unquote(link).replace(/\\/g, '/');
  // a scheme (a drive letter too) or a root
  if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(link) || /^(?:[a-z]:|\/)/i.test(path)) return '';
  const out = rel.split('/').slice(0, -1);
  const parts = path.split('/');
  if (['', '.', '..'].includes(parts.at(-1)!)) return '';
  for (const part of parts) {
    if (part === '..') {
      if (!out.pop()) return '';
    } else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}

const texts = (b: Block): string[] => {
  if (b.kind === 'code') return [b.text];
  if (b.kind === 'rule') return [];
  const join = (runs: Run[]) => runs.map((r) => r.text).join('');
  if (b.kind === 'table') return [b.header, ...b.rows].flat().map(join);
  return [b.kind === 'figure' ? b.alt : join(b.runs)];
};

/** An article as it prints in `lang`; null when it cannot be read. */
function read(text: string, id: string, lang: string, refs: ReadonlyMap<string, string>, codes?: Codes) {
  try {
    const rendered = renderArticle(text, { lang, refs, articleId: id, codes });
    const meta = readFrontMatter(text) ?? {};
    if (!['string', 'number'].includes(typeof (meta.title ?? ''))) throw new ArticleError('the title is no text', 1);
    return { meta, ...rendered };
  } catch (e) {
    if (!(e instanceof ArticleError || e instanceof NotationError)) throw e;
    return null;
  }
}

/** The Markdown of a title: refused while it holds a mark. `of`: whose title, an article's id or another. */
export function settled(text: string, of: string | TitleOwner): string {
  if (hasCriticOpener(text)) throw typeof of === 'string' ? new OpenMarkError(of) : new OpenMarkError('', of);
  return text;
}

/** What a title prints as a heading, whose style gives the look: of its own it keeps the highlight. */
export const titled = (text: string): Run[] => titleRuns(text).map(({ text: t, highlight }) => plainRun(t, highlight && { highlight }));

/** A heading of the text at the margin counts among those of the rubrics; one in a list or quote is no part of the document. */
const isHeading = (b: Block): b is Block & { kind: 'title' } => b.kind === 'title' && b.level >= 4 && !b.depth && !b.frames;

const clamped = (level: number): number => Math.min(Math.max(level, 1), MAX_WORD_LEVEL);

/** A heading of the document; `at`: the article it belongs to, when it stands for one. */
export const headingBlock = (level: number, runs: readonly Run[], at: Pick<DocBlock, 'article' | 'number'> = { article: null, number: null }): DocBlock =>
  ({ kind: 'heading', level: clamped(level), rubric: null, runs: mergeRuns(runs), ...at });

/** What stands for an article that cannot be read. */
export const unreadable = (id: string, number: string): { blocks: DocBlock[]; gaps: Gap[] } => ({
  blocks: [{ kind: 'para', runs: [plainRun(`${number && `${number} `}${id} (?)`)], article: id, number: number || null }],
  gaps: [{ code: 'UNREADABLE', article: id, detail: {} }],
});

/** The title of the document, plain; without one, the code. */
export const documentTitle = (title: string | undefined, code: string): string => (title ? mdPlain(settled(title, { kind: 'document' })) : code);

export interface ArticleInput {
  text: string;
  /** Of the article file, with `/`, from the root of the set of files; the figures are found from it. */
  path: string;
  /** Of its heading, 1 to 9; one outside that range is taken to the nearest. */
  level: number;
  /** The language it is printed in, whatever that of its text. */
  lang: string;
  /** Without one, the `id` of the front matter, else `path`. */
  id?: string;
  /** Without one, the `code` of the front matter; '' prints none. */
  number?: string;
  /** Printed between number and title, as it stands: with its own blank at the end. */
  mark?: string;
  /** Printed in place of number, mark and title. */
  heading?: readonly Run[];
  /** Reference key to the code printed for it. */
  refs?: ReadonlyMap<string, string>;
  codes?: Codes;
}

/** What an article is called in the document: its id and its number, '' for none. */
const named = ({ text, path, id, number }: Pick<ArticleInput, 'text' | 'path' | 'id' | 'number'>): { id: string; number: string } =>
  ({ id: id ?? (frontText(text, 'id') || path), number: number ?? frontText(text, 'code') });

/**
 * One article: its heading, then its text. null when it cannot be read. Throws OpenMarkError for an
 * open mark in its text or its own title, also when `heading` replaces that title.
 */
export function articleBlocks(input: ArticleInput): { blocks: DocBlock[]; gaps: Gap[] } | null {
  const { text, path, lang, mark = '', refs = new Map(), codes } = input;
  const { id, number } = named(input);
  const level = clamped(input.level);
  const a = read(text, id, lang, refs, codes);
  if (!a) return null;
  const title = titled(settled(String(a.meta.title ?? id), id));
  const at = { article: id, number: number || null };
  const blocks = [headingBlock(level, input.heading ?? [plainRun(`${number && `${number} `}${mark}`), ...title], at)];
  const gaps = [...a.gaps];
  for (const b of a.blocks) {
    if (b.kind === 'heading') blocks.push({ ...b, level: level + b.level - 1, ...at });
    else if (isHeading(b)) blocks.push({ kind: 'heading', level: level + b.level - 1, rubric: null, runs: b.runs, ...at });
    else if (b.kind === 'figure') {
      const src = figurePath(path, b.src);
      if (!src) gaps.push({ code: 'FIGURE_MISSING', article: id, detail: { src: b.src } });
      blocks.push({ ...b, src, ...at });
    } else blocks.push({ ...b, ...at });
  }
  if (blocks.some((b) => texts(b).some((t) => t.includes(SIMULATED)))) gaps.push({ code: 'SIMULATED_TEXT', article: id, detail: {} });
  return { blocks, gaps };
}

/**
 * The document of `input`. Throws OpenMarkError for a mark in an article or in a title it prints
 * (`openMarks` finds those of the article files beforehand).
 */
export function buildDocument({ code, title, lang, entries, refs, codes }: DocumentInput): ExportDoc {
  const blocks: DocBlock[] = [];
  const gaps: Gap[] = [];
  for (const entry of entries) {
    if (entry.kind === 'article') {
      // nothing else an entry may carry goes on
      const a = articleBlocks({ text: entry.text, path: entry.path, level: entry.level, number: entry.number, lang, refs, codes });
      const { id, number } = named(entry);
      const printed = a ?? unreadable(id, number);
      blocks.push(...printed.blocks);
      gaps.push(...printed.gaps);
    } else {
      const of: TitleOwner = { kind: 'heading', title: entry.title, ...(entry.number && { number: entry.number }) };
      blocks.push(headingBlock(entry.level, [plainRun(entry.number ? `${entry.number} ` : ''), ...titled(settled(entry.title, of))]));
    }
  }
  return { code, title: documentTitle(title, code), lang, blocks, gaps };
}
