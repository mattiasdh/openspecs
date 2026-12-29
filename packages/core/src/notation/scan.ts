// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What is read before the notation of a clause: code spans and comments (format 1.0,
// section 5.1). Constructs and marks inside them are text. Shared by the block reader,
// the construct reader, the script reader and the mark reader, so that they skip the same text.

/** ASCII punctuation: the characters a backslash escapes in Markdown. */
const PUNCT = /[!-/:-@[-`{-~]/;
export const isEscape = (s: string, i: number): boolean => s[i] === '\\' && i + 1 < s.length && PUNCT.test(s[i + 1]!);

export type CommentClose = '%%' | '-->';

/** The closing sign of the comment that opens at `i`, or null when none opens there. */
export const commentClose = (s: string, i: number): CommentClose | null =>
  s.startsWith('%%', i) ? '%%' : s.startsWith('<!--', i) ? '-->' : null;

/** Offset after the comment that opens at `i`, or -1 when it is not closed (`<!-->` is closed). */
export function commentEnd(s: string, i: number, close: CommentClose): number {
  const k = s.indexOf(close, i + 2);
  return k < 0 ? -1 : k + close.length;
}

/** Length of the run of backticks at `i`. */
export function ticksAt(s: string, i: number): number {
  let n = 0;
  while (s[i + n] === '`') n += 1;
  return n;
}

/** Offset after the code span that opens at `i` and ends before `to`, or -1 (the backticks are then text). */
export function codeSpanEnd(s: string, i: number, to = s.length): number {
  const n = ticksAt(s, i);
  for (let k = s.indexOf('`', i + n); k >= 0 && k < to;) {
    const m = ticksAt(s, k);
    if (m === n) return k + n <= to ? k + n : -1;
    k = s.indexOf('`', k + m);
  }
  return -1;
}

const CONSTRUCT = /\{(choice|fill|prop|ref|measure)#/y;

export type ConstructKind = 'choice' | 'fill' | 'prop' | 'ref' | 'measure';

/** The kind of the construct that opens at `i`, or null: any other brace is ordinary text. */
export function constructAt(s: string, i: number): ConstructKind | null {
  CONSTRUCT.lastIndex = i;
  return (CONSTRUCT.exec(s)?.[1] as ConstructKind | undefined) ?? null;
}

/** The end of a construct at `i` (offset after its brace), or -1; a line end counts as a blank. */
export function constructEnd(s: string, i: number): number {
  for (let k = i + 1; k < s.length; k += 1) {
    if (s[k] === '\\') k += 1;
    else if (s[k] === '{') return -1;
    else if (s[k] === '}') return k + 1;
  }
  return -1;
}

/** The comment that `s`, the text of one block so far, opens and does not close; null when none. */
export const openComment = (s: string): { at: number; close: CommentClose } | null => lookForComment(s).open;

/**
 * The same, and how far the text is settled: nothing that follows `s` can change what stands before
 * that offset (a code span or a construct that is still open may close later).
 */
export function lookForComment(s: string): { open: { at: number; close: CommentClose } | null; settled: number } {
  let settled = s.length;
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '`') {
      const end = codeSpanEnd(s, i);
      if (end < 0) settled = Math.min(settled, i);
      i = end < 0 ? i + ticksAt(s, i) : end;
      continue;
    }
    const close = c === '%' || c === '<' ? commentClose(s, i) : null;
    if (close) {
      const end = commentEnd(s, i, close);
      if (end < 0) return { open: { at: i, close }, settled: i };
      i = end;
      continue;
    }
    if (c === '{' && constructAt(s, i)) {
      const end = constructEnd(s, i);
      if (end < 0) settled = Math.min(settled, i);
      i = Math.max(i + 1, end);
    } else i += 1;
  }
  return { open: null, settled };
}

export interface ConstructSpan { kind: ConstructKind; start: number; /** Offset after its closing brace. */ end: number }

/** The closed constructs of the text of a block; what is escaped, in a code span or in a comment is text. */
export function constructSpans(s: string): ConstructSpan[] {
  const out: ConstructSpan[] = [];
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '`') {
      const end = codeSpanEnd(s, i);
      i = end < 0 ? i + ticksAt(s, i) : end;
      continue;
    }
    const close = c === '%' || c === '<' ? commentClose(s, i) : null;
    if (close) {
      const end = commentEnd(s, i, close);
      if (end < 0) return out;
      i = end;
      continue;
    }
    const kind = c === '{' ? constructAt(s, i) : null;
    const end = kind ? constructEnd(s, i) : -1;
    if (end > 0) out.push({ kind: kind!, start: i, end });
    i = end > 0 ? end : i + 1;
  }
  return out;
}

/** The text cells of a table row, with their offsets: a cell ends at each `|` without a backslash. */
export function tableCells(row: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  let at = 0;
  for (let i = 0; i <= row.length; i += 1) {
    if (i === row.length || (row[i] === '|' && row[i - 1] !== '\\')) {
      out.push({ text: row.slice(at, i), at });
      at = i + 1;
    }
  }
  return out;
}

/** A cell as its notation reads it: `\|` separates (or is a pipe of the text), `\\\|` is a literal pipe. */
export const cellText = (cell: string): string => cell.replace(/(\\\\)?\\\|/g, (_all, literal: string | undefined) => (literal ? '\\|' : '|'));
/** What `cellText` reads as `text`: the source of a construct in a table. */
export const cellSource = (text: string): string => text.replace(/\\\||\|/g, (m) => (m === '|' ? '\\|' : '\\\\\\|'));

/** A table with `f` applied to the source of each cell: a sign that is not closed in its cell reaches into no other one. */
export const mapCells = (raw: string, f: (cell: string) => string): string =>
  raw.split('\n').map((row) => tableCells(row).map((c) => f(c.text)).join('|')).join('\n');

/** A table as its constructs are read; the signs of a code span or comment, and a brace, that open nothing in their cell are blanks. */
export const tableNotation = (raw: string): string => mapCells(raw, (source) => {
  const cell = cellText(source);
  let out = '';
  let at = 0;
  for (const { start, end } of [...constructSpans(cell), { start: cell.length, end: cell.length }]) {
    out += cell.slice(at, start).replace(/[`%<{]/g, ' ') + cell.slice(start, end);
    at = end;
  }
  return out;
});
