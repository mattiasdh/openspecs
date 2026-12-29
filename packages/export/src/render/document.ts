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
import { frontText, readFrontMatter } from '../front-matter.ts';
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
    return String(readFrontMatter(text)?.title ?? '');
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

/**
 * The document of `input`. Throws OpenMarkError for a mark in an article or in a title it prints
 * (`openMarks` finds those of the article files beforehand).
 */
export function buildDocument({ code, title, lang, entries, refs = new Map(), codes }: DocumentInput): ExportDoc {
  const blocks: DocBlock[] = [];
  const gaps: Gap[] = [];

  const heading = (level: number, text: readonly Run[], article: string | null, number: string | null): void => {
    const runs = mergeRuns(text);
    blocks.push({ kind: 'heading', level, rubric: null, runs, article, number });
  };

  /** The Markdown of a title: refused while it holds a mark. `of`: whose title, an article's id or another. */
  const settled = (text: string, of: string | TitleOwner): string => {
    if (hasCriticOpener(text)) throw typeof of === 'string' ? new OpenMarkError(of) : new OpenMarkError('', of);
    return text;
  };
  /** What a title prints as a heading, whose style gives the look: of its own it keeps the highlight. */
  const titled = (text: string): Run[] => titleRuns(text).map(({ text: t, highlight }) => plainRun(t, highlight && { highlight }));

  /** A heading of the text at the margin counts among those of the rubrics; one in a list or quote is no part of the document. */
  const isHeading = (b: Block): b is Block & { kind: 'title' } => b.kind === 'title' && b.level >= 4 && !b.depth && !b.frames;

  /** The article of `entry` at `level`: its heading (number and title), then its text. */
  const article = (entry: Entry & { kind: 'article' }, level: number): void => {
    const id = frontText(entry.text, 'id') || entry.path;
    const number = entry.number ?? frontText(entry.text, 'code');
    const prefix = number ? `${number} ` : '';
    const a = read(entry.text, id, lang, refs, codes);
    const at = { article: id, number: number || null };
    if (!a) {
      blocks.push({ kind: 'para', runs: [plainRun(`${prefix}${id} (?)`)], ...at });
      gaps.push({ code: 'UNREADABLE', article: id, detail: {} });
      return;
    }
    const first = blocks.length;
    heading(level, [plainRun(prefix), ...titled(settled(String(a.meta.title ?? id), id))], id, at.number);
    gaps.push(...a.gaps);
    for (const b of a.blocks) {
      if (b.kind === 'heading') blocks.push({ ...b, level: level + b.level - 1, ...at });
      else if (isHeading(b)) blocks.push({ kind: 'heading', level: level + b.level - 1, rubric: null, runs: b.runs, ...at });
      else if (b.kind === 'figure') {
        const src = figurePath(entry.path, b.src);
        if (!src) gaps.push({ code: 'FIGURE_MISSING', article: id, detail: { src: b.src } });
        blocks.push({ ...b, src, ...at });
      } else blocks.push({ ...b, ...at });
    }
    if (blocks.slice(first).some((b) => texts(b).some((t) => t.includes(SIMULATED)))) gaps.push({ code: 'SIMULATED_TEXT', article: id, detail: {} });
  };

  for (const entry of entries) {
    const level = Math.min(Math.max(entry.level, 1), MAX_WORD_LEVEL);
    if (entry.kind === 'article') article(entry, level);
    else {
      const of: TitleOwner = { kind: 'heading', title: entry.title, ...(entry.number && { number: entry.number }) };
      heading(level, [plainRun(entry.number ? `${entry.number} ` : ''), ...titled(settled(entry.title, of))], null, null);
    }
  }

  return { code, title: title ? mdPlain(settled(title, { kind: 'document' })) : code, lang, blocks, gaps };
}
