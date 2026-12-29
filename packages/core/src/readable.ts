// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Is the notation of the format in a text well formed? Ordinary Markdown never fails it. The
// structure comes from the reader (model/blocks.ts), which refuses a malformed part; here the
// constructs and marks of every text are read once more, for the line where the first malformed one
// stands.
import { ArticleMetaError, isOldFormat, readFrontMatter, unknownMajor } from './meta.ts';
import { NotationError, findClose } from './notation/notation.ts';
import { parseConstruct } from './notation/constructs.ts';
import { CLOSE_SIGIL, criticScanner, scanOpener } from './critic.ts';
import { cellText, codeSpanEnd, commentClose, commentEnd, constructAt, constructSpans, tableCells, ticksAt } from './notation/scan.ts';
import { isRawDiv, readTree, type Quote, type RawBlock, type Source } from './model/blocks.ts';

export interface ReadError {
  code: 'E-PARSE' | 'E-CRITIC' | 'E-FORMAT' | 'E-RUBRIC';
  /** 1-based, in the file. */
  line: number;
  message: string;
}

type Found = Pick<ReadError, 'code' | 'message'> & { at: number };

/**
 * The first malformed construct or mark of `s`, the text of one block. `closedLater`: whether a mark
 * that the text opens is closed after it, by that sign; its delimiters are then text. `marks`: false
 * inside a mark, which holds no other; `constructs`: false in the title of a callout, where they are text.
 */
function firstError(s: string, closedLater: (sign: string) => boolean, { marks = true, constructs = true } = {}): Found | null {
  const flat = s.replaceAll('\n', ' ');
  const scan = criticScanner(s);
  for (let i = 0; i < s.length;) {
    const c = s[i]!;
    if (c === '\\') { i += 2; continue; }
    if (c === '`') { i = Math.max(codeSpanEnd(s, i), i + ticksAt(s, i)); continue; }
    const close = commentClose(s, i);
    if (close) {
      const end = commentEnd(s, i, close);
      if (end < 0) return null;
      i = end;
      continue;
    }
    if (constructs && constructAt(s, i)) {
      const end = findClose(flat, i);
      if (end < 0) return { code: 'E-PARSE', message: `'{' not closed: ${JSON.stringify(s.slice(i, i + 40))}`, at: i };
      try {
        parseConstruct(s.slice(i, end + 1));
      } catch (e) {
        if (!(e instanceof NotationError)) throw e;
        return { code: 'E-PARSE', message: e.message, at: i };
      }
      i = end + 1;
      continue;
    }
    const opener = marks ? scanOpener(s, i) : null;
    if (!opener) { i += 1; continue; }
    const mark = scan(i);
    if (mark) {
      const parts = [[mark.openEnd, mark.partEnd], ...(mark.kind === 'sub' ? [[mark.midEnd, mark.closeStart]] : [])] as [number, number][];
      for (const [a, b] of parts) {
        const e = firstError(s.slice(a, b), closedLater, { marks: false, constructs });
        if (e) return { ...e, at: e.at + a };
      }
      i = mark.end;
      continue;
    }
    const sign = `${CLOSE_SIGIL[opener.kind]}}`;
    if (s.includes(sign, opener.end) || !closedLater(sign)) {
      const substitution = opener.kind === 'sub' && s.includes(sign, opener.end);
      return { code: 'E-CRITIC', message: substitution ? "CriticMarkup: a substitution needs '~>'" : `CriticMarkup: no closing '${sign}'`, at: i };
    }
    i = opener.end;
  }
  return null;
}

/** Line ends of `s` before the offset `at`. */
const lineEnds = (s: string, at: number): number => s.slice(0, at).split('\n').length - 1;

/** The first malformed notation of an article, in the order in which it is read, or null when it is readable. */
export function readError(md: string): ReadError | null {
  const text = md.replace(/\r\n?/g, '\n');
  let meta: Record<string, unknown> | null;
  try {
    meta = readFrontMatter(text);
  } catch (e) {
    if (!(e instanceof ArticleMetaError)) throw e;
    return { code: 'E-PARSE', line: e.line, message: e.message };
  }
  if (isOldFormat(meta)) return { code: 'E-FORMAT', line: 1, message: 'the front matter is not that of format 1.0' };
  if (unknownMajor(meta)) return { code: 'E-FORMAT', line: 1, message: `spec_format ${String(meta?.spec_format)} is not read, only 1.x` };
  const tree = readTree(text); // with a malformed part: what stands before it
  const last = new Map<string, number>();
  /** Whether a sign stands from `at` on. */
  const after = (sign: string, at: number): boolean => {
    if (!last.has(sign)) last.set(sign, text.lastIndexOf(sign));
    return last.get(sign)! >= at;
  };
  let found: ReadError | null = null;
  /** `line`: of the start of `s`; `end`: offset in the file after its block. */
  const check = (s: string, line: number, end: number, { table = false, constructs = true } = {}): void => {
    if (found || !s.includes('{')) return;
    const e = firstError(s, (sign) => after(sign, end), { constructs });
    if (e) found = { code: e.code, line: line + lineEnds(s, e.at), message: `${e.message}${table && e.message.includes('not closed') ? '; in a table, write \\|' : ''}` };
  };
  /** The same for a heading; of an underlined one, the text is that of its lines joined by a blank. */
  const heading = (title: string, src: Source, end: number): void => {
    const lines = src.rest.split('\n').slice(0, -1).map((l) => l.trim());
    check(lines.length > 1 ? lines.join('\n') : title, src.textLine, end);
  };
  let at = tree.src.head?.length ?? 0;
  /** The pieces come in order: the end of each follows from the one before. */
  const next = (src: Source): number => {
    at += src.gap.length + src.lead.length + src.rest.length;
    return at;
  };
  const seen = new Set<Quote>();
  let open: Quote[] = [];
  /** Passes over the ids of the quotes that `b` is not in, and the title lines of those it opens. */
  const quotes = (b: RawBlock | null): void => {
    for (const q of open.filter((x) => !b?.quote.includes(x)).reverse()) if (q.end) next(q.end);
    open = b ? [...b.quote] : [];
    for (const q of open) {
      if (seen.has(q)) continue;
      seen.add(q);
      if (q.src) check(q.title, q.src.line, next(q.src), { constructs: false });
    }
  };
  const block = (b: RawBlock): void => {
    quotes(b);
    if (!b.src) return;
    const { textLine } = b.src;
    const end = next(b.src);
    if (b.kind === 'heading') heading(b.raw, b.src, end);
    else if (b.kind === 'table') b.raw.split('\n').forEach((row, i) => tableCells(row).forEach((c) => check(cellText(c.text), textLine + i, end, { table: true })));
    else if (b.kind === 'para' || b.kind === 'item' || b.kind === 'footnote') check(b.raw, textLine, end);
  };
  for (const r of tree.rubrics) {
    if (r.src) heading(r.title, r.src, next(r.src));
    for (const it of r.items) {
      if (!isRawDiv(it)) {
        block(it);
        continue;
      }
      quotes(null);
      if (it.src) next(it.src);
      it.blocks.forEach(block);
      quotes(null);
      if (it.end) next(it.end);
    }
    quotes(null);
  }
  const { error } = tree;
  return found ?? (error && { code: 'E-PARSE', line: error.line, message: error.message });
}

/** The check *readable*: the first malformed notation, else notation in the title of a rubric, which is text only. Such an article opens and prints. */
export function readableError(md: string): ReadError | null {
  const error = readError(md);
  if (error) return error;
  const held = readTree(md.replace(/\r\n?/g, '\n')).rubrics.find((r) => r.src && constructSpans(r.title).length);
  return held ? { code: 'E-RUBRIC', line: held.src!.line, message: `heading '${held.key ?? held.title}' holds notation: a title is text only` } : null;
}
