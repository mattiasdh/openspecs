// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// CriticMarkup « à relire » marks, as the Track Changes plugin for Obsidian (2.4.0) writes them
// (format 1.0, section 8; shared cases: conformance/critic):
//   {++ins++}  {--del--}  {~~old~>new~~}  {>>comment<<}  {==highlight==}  {=+AI text+=}
// with an optional metadata prefix between "{" and the sigil:
//   {author="Ann" date="2026-12-12"++added text++}
// Prefix: key="value" pairs, keys kept as written (compare them in lower case), blanks allowed
// before a pair and before the sigil; a value holds no `"`, "{", "}" or newline. OpenSpecs writes
// lower case, one blank between pairs, none before the sigil. Anything else is no mark: literal text.
//
// A mark ends at the first closing sign of its kind, also on a later line or in a later paragraph;
// a mark inside it is part of its text. A comment behind a mark, with only blanks between them on
// the line, is its reason. A backslash escapes the next character (`\}` never closes a mark). Marks
// in code spans, code blocks and comments are text; a mark may hold a code span, and a closing sign
// in that does not close it, nor does one in a code block; a comment protects nothing. A prefix key
// given twice: the first counts.
//
// Pure TS, no DOM and no editor import: an editor reads openers with `scanOpener`; the string
// helpers (count, resolve) work on a text as a whole, blocks included.
import { isRawDiv, parseTree } from './model/blocks.ts';
import { codeSpanEnd, commentClose, commentEnd, ticksAt } from './notation/scan.ts';

export type CriticKind = 'ins' | 'del' | 'sub' | 'comment' | 'hl' | 'ai';
export type CriticRole = 'open' | 'mid' | 'close';

const OPEN_SIGIL: Record<CriticKind, string> = { ins: '++', del: '--', sub: '~~', comment: '>>', hl: '==', ai: '=+' };
export const CLOSE_SIGIL: Record<CriticKind, string> = { ins: '++', del: '--', sub: '~~', comment: '<<', hl: '==', ai: '+=' };
export const MID = '~>';
const KIND_OF_OPEN: Record<string, CriticKind> = { '++': 'ins', '--': 'del', '~~': 'sub', '>>': 'comment', '==': 'hl', '=+': 'ai' };

export interface CriticMeta { [key: string]: string }

export interface CriticScan {
  kind: CriticKind;
  /** Raw prefix between "{" and the sigil ('' when absent), e.g. `author="Ann" date="2026-12-12"`. */
  prefix: string;
  meta: CriticMeta;
  /** Source offsets, relative to the scanned string. */
  start: number;
  end: number; // after the closing "}"
  openEnd: number; // after the opening sigil
  /** First part: [openEnd, partEnd); for a substitution the old text. */
  partEnd: number;
  /** Substitution only: new text [midEnd, closeStart). */
  midEnd: number;
  closeStart: number;
}

const PAIR = /[ \t]*([A-Za-z][A-Za-z0-9_-]*)="([^"{}\n]*)"/y;

/** Parse an opener at `i` (which must hold "{"): prefix + sigil. */
export function scanOpener(src: string, i: number): { kind: CriticKind; prefix: string; meta: CriticMeta; end: number } | null {
  if (src[i] !== '{') return null;
  let j = i + 1;
  const meta: CriticMeta = {};
  PAIR.lastIndex = j;
  for (let m = PAIR.exec(src); m; m = PAIR.exec(src)) {
    meta[m[1]!] ??= m[2]!;
    j = PAIR.lastIndex;
  }
  if (j > i + 1) while (src[j] === ' ' || src[j] === '\t') j += 1;
  const kind = KIND_OF_OPEN[src.slice(j, j + 2)];
  if (!kind) return null;
  return { kind, prefix: src.slice(i + 1, j), meta, end: j + 2 };
}

/** Stretches of a text, in offsets, in order. */
type Stretches = readonly (readonly [from: number, to: number])[];
/** The first of `stretches` that ends behind `i`. */
function firstAfter(stretches: Stretches, i: number): number {
  let [low, high] = [0, stretches.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (stretches[mid]![1] <= i) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Reads the whole mark that starts at a place of `src`; null if there is none (the text is then
 * literal). Asked for many places in order: a sign that was not found from one opener on is not
 * looked for again from the next, nor is the end of a paragraph. `code`: the code blocks of the
 * text, in which no sign closes a mark.
 */
export function criticScanner(src: string, code: Stretches = []): (i: number) => CriticScan | null {
  const read = markReader(src, code);
  return (i) => {
    const mark = read(i);
    return typeof mark === 'string' ? null : mark;
  };
}

/** As `criticScanner`; for an opener that forms no mark, why. */
function markReader(src: string, code: Stretches): (i: number) => CriticScan | string | null {
  const missing = new Set<string>();
  const paragraphEnd = paragraphEnds(src);
  return (i) => {
    const op = scanOpener(src, i);
    if (!op) return null;
    const close = `${CLOSE_SIGIL[op.kind]}}`;
    if (missing.has(close)) return `no closing '${close}'`;
    let mid = -1;
    let block = firstAfter(code, op.end);
    for (let k = op.end; k < src.length; k += 1) {
      while (block < code.length && code[block]![1] <= k) block += 1;
      if (block < code.length && code[block]![0] <= k) {
        k = code[block]![1] - 1;
        continue;
      }
      const c = src[k];
      if (c === '\\') k += 1;
      else if (c === '`') k = Math.max(codeSpanEnd(src, k, paragraphEnd(k)), k + ticksAt(src, k)) - 1;
      else if (op.kind === 'sub' && mid < 0 && src.startsWith(MID, k)) {
        mid = k;
        k += 1;
      } else if (src.startsWith(close, k)) {
        if (op.kind === 'sub' && mid < 0) return `a substitution needs '${MID}'`;
        return {
          kind: op.kind, prefix: op.prefix, meta: op.meta, start: i, end: k + 3, openEnd: op.end,
          partEnd: mid < 0 ? k : mid, midEnd: mid < 0 ? k : mid + 2, closeStart: k,
        };
      }
    }
    missing.add(close);
    return `no closing '${close}'`;
  };
}

/** By offset, where the paragraph ends (the next blank line, quote signs apart): a code span stays within its paragraph. */
function paragraphEnds(text: string): (i: number) => number {
  let from = 0;
  let end = -1;
  return (i) => {
    if (i < from || i > end) {
      const blank = /\n[ \t>]*\r?\n/g;
      blank.lastIndex = i;
      from = i;
      end = blank.exec(text)?.index ?? text.length;
    }
    return end;
  };
}

/** Index of the next possible opener (for marked's `start`), or -1. */
export function nextOpener(src: string): number {
  const re = /\{(?:[ \t]*[A-Za-z][A-Za-z0-9_-]*="|\+\+|--|~~|>>|==|=\+)/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    // an escaped "{" is not an opener
    let b = 0;
    for (let p = m.index - 1; p >= 0 && src[p] === '\\'; p -= 1) b += 1;
    if (b % 2 === 0) return m.index;
  }
  return -1;
}

export function openerText(kind: CriticKind, prefix: string): string {
  return `{${prefix}${OPEN_SIGIL[kind]}`;
}

export function parsePrefix(prefix: string): CriticMeta {
  const op = scanOpener(`{${prefix}++`, 0);
  return op && op.prefix === prefix ? op.meta : {};
}

// --------------------------------------------------------------------------- string level

export interface CriticSpan extends CriticScan {
  /** The reason: a comment behind any other mark. */
  rationale?: CriticScan;
}

/** The code blocks of a text, and the comments that are blocks: what stands there is no mark. */
interface Hidden { code: Stretches; all: Stretches }
const NONE: Hidden = { code: [], all: [] };

function hiddenBlocks(text: string): Hidden {
  if (!/```|~~~|%%|<!--|^(?:[ \t]*>)*(?: {4}| {0,3}\t)/m.test(text)) return NONE;
  let blocks;
  try {
    blocks = parseTree(text).rubrics.flatMap((r) => r.items.flatMap((it) => (isRawDiv(it) ? it.blocks : [it])));
  } catch {
    return NONE; // a malformed part: the reader refuses the article anyway
  }
  const at = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) at.push(i + 1);
  const code: [number, number][] = [];
  const all: [number, number][] = [];
  for (const { kind, src } of blocks) {
    if ((kind !== 'code' && kind !== 'comment') || !src) continue;
    const start = at[src.line - 1]! + (src.gap ? src.lead.length : 0);
    const lines = src.rest.split('\n');
    // the text behind a comment, on the line where it ends, is not of it
    const own = [start, lines.length > 1 ? at[src.line + lines.length - 2]! + lines.at(-1)!.length : start + src.rest.length] as [number, number];
    all.push(own);
    if (kind === 'code') code.push(own);
  }
  return { code, all };
}

/**
 * Walks a text by offset, past what is escaped, code and comments: what stands there is not read. `visit` returns where
 * to go on, behind the offset it is given. Front matter is no part of the text.
 */
export function eachRead(text: string, visit: (i: number) => number, { all: hidden }: Hidden = hiddenBlocks(text)): void {
  const paragraphEnd = paragraphEnds(text);
  let h = 0;
  let i = 0;
  while (i < text.length) {
    while (h < hidden.length && hidden[h]![1] <= i) h += 1;
    if (h < hidden.length && hidden[h]![0] <= i) { i = hidden[h]![1]; continue; }
    const c = text[i]!;
    if (c === '\\') i += 2;
    else if (c === '`') i = Math.max(codeSpanEnd(text, i, paragraphEnd(i)), i + ticksAt(text, i));
    else if (commentClose(text, i)) {
      const end = commentEnd(text, i, commentClose(text, i)!);
      i = end < 0 ? text.length : end;
    } else i = visit(i);
  }
}

/** Walks the openers of a text in the same way. */
const eachOpener = (text: string, hidden: Hidden, visit: (i: number) => number): void =>
  eachRead(text, (i) => (text[i] === '{' && scanOpener(text, i) ? visit(i) : i + 1), hidden);

/** Whether a text can hold an opener at all: most hold none, and are not looked at any further. */
const mayHoldMarks = (text: string): boolean => nextOpener(text) >= 0;

/** Marks of a Markdown text, in order; the reason of a mark is not listed on its own. */
export function findCritic(text: string): CriticSpan[] {
  const out: CriticSpan[] = [];
  if (!mayHoldMarks(text)) return out;
  const hidden = hiddenBlocks(text);
  const scan = criticScanner(text, hidden.code);
  eachOpener(text, hidden, (i) => {
    const s = scan(i);
    if (!s) return i + 1;
    const span: CriticSpan = { ...s };
    out.push(span);
    if (s.kind === 'comment') return s.end;
    let k = s.end;
    while (text[k] === ' ' || text[k] === '\t') k += 1;
    const r = scan(k);
    if (r?.kind !== 'comment') return s.end;
    span.rationale = r;
    return r.end;
  });
  return out;
}

/** Number of marks to review (a rationale comment counts with its suggestion). */
export const countCritic = (text: string): number => findCritic(text).length;

/** Broken marks, as openspecs-import `broken_marks`: the openers outside a mark that form none, and why. */
export function findBroken(text: string): { at: number; reason: string }[] {
  const out: { at: number; reason: string }[] = [];
  if (mayHoldMarks(text)) {
    const hidden = hiddenBlocks(text);
    const read = markReader(text, hidden.code);
    eachOpener(text, hidden, (at) => {
      const mark = read(at);
      if (typeof mark === 'string') out.push({ at, reason: mark });
      return mark && typeof mark !== 'string' ? mark.end : at + 1;
    });
  }
  return out;
}

export const countBroken = (text: string): number => findBroken(text).length;

/** A mark to review or a broken one: an opener anywhere in the text, code and comments left out. */
export function hasCriticOpener(text: string): boolean {
  let found = false;
  if (mayHoldMarks(text)) {
    eachOpener(text, hiddenBlocks(text), () => {
      found = true;
      return text.length;
    });
  }
  return found;
}

// ---- lines, as resolving a mark looks at them

/** A line behind what its containers put before it. */
interface Line {
  /** The quote signs, and the blanks, markers and boxes of list items. */
  lead: string;
  quotes: number;
  /** Where the first marker of a list item stands, or -1; the text of the line starts a block then. */
  item: number;
  rest: string;
}
const RULE = /^(?:-[ \t]*){3,}$|^(?:\*[ \t]*){3,}$|^(?:_[ \t]*){3,}$/;
/** Where the last three signs of a rule that ends `line` stand; a rule may start there or before. */
function ruleEnd(line: string): number {
  const sign = line.trimEnd().at(-1) ?? '';
  if (sign !== '-' && sign !== '*') return -1;
  let seen = 0;
  for (let i = line.length - 1; i >= 0; i -= 1) {
    if (line[i] === sign && (seen += 1) === 3) return i;
    if (line[i] !== sign && line[i] !== ' ' && line[i] !== '\t') return -1;
  }
  return -1;
}
const ITEM_SIGN = /^(?:[-*+]|\d{1,9}[.)])/;
const ITEM_MARKER = /(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[^\]]\])?(?=[ \t]|$)/y;

function readLine(line: string): Line {
  let i = 0;
  let quotes = 0;
  let item = -1;
  const rule = ruleEnd(line);
  for (;;) {
    let k = i;
    while (line[k] === ' ' || line[k] === '\t') k += 1;
    ITEM_MARKER.lastIndex = k;
    const marker = line[k] === '>' ? null : ITEM_MARKER.exec(line);
    if (line[k] === '>') {
      quotes += 1;
      i = k + 1;
    } else if (marker && !(k <= rule && RULE.test(line.slice(k)))) {
      if (item < 0) item = k;
      i = k + marker[0].length;
    } else return { lead: line.slice(0, k), quotes, item, rest: line.slice(k).trimEnd() };
  }
}

/** Comments, and an id behind them. */
const COMMENT_AND_ID = /^((?:%%(?:(?!%%).)*%%|<!--(?:(?!-->).)*-->)[ \t]*)+\^[A-Za-z0-9-]+$/;
const ID_AT_END = /(?:^|[ \t])\^[A-Za-z0-9-]+$/;
const ID_ONLY = /^\^[A-Za-z0-9-]+$/;
const UNDERLINE = /^(?:=+|-+)$/;
const EMPTY_HEADING = /^#{1,6}(?:[ \t]+\^[A-Za-z0-9-]+)?$/;
const CALLOUT_HEAD = /^\[![A-Za-z][A-Za-z0-9_-]*\][+-]?(?:[ \t]|$)/;
/** A line that is a block of its own, or belongs to one that is no paragraph: heading, table row, fence, figure, embed, comment, formula. */
const NO_TEXT = /^(?:#{1,6}(?:\s|$)|\||:::|`{3}|~{3}|\$\$|!\[[^\]]*\]\([^)]*\)(?: \^[A-Za-z0-9-]+)?$|!\[\[[^\]]*\]\](?: \^[A-Za-z0-9-]+)?$|(?:%%.*%%|<!--.*-->)$)/;
const isBlank = (l: Line): boolean => !l.rest && l.item < 0;
const isText = (l: Line): boolean => !!l.rest && !NO_TEXT.test(l.rest) && !RULE.test(l.rest) && !(l.quotes && CALLOUT_HEAD.test(l.rest));

/** What stays of a mark. */
function resolved(text: string, s: CriticSpan, accept: boolean): string {
  const first = text.slice(s.openEnd, s.partEnd);
  switch (s.kind) {
    case 'ins':
    case 'ai': return accept ? first : '';
    case 'del': return accept ? '' : first;
    case 'sub': return accept ? text.slice(s.midEnd, s.closeStart) : first;
    case 'hl': return first;
    default: return '';
  }
}

/**
 * Resolve every mark. accept: keep insertions, AI text and the new side, drop deletions; reject: the
 * reverse. Comments are dropped and highlights unwrapped in both modes. Then what that emptied goes
 * (`withoutEmptied`). Same rule as openspecs-import (critic.py). Line endings are kept. `only`: one mark, by its
 * place in `findCritic`, or those that it says yes to; the others stay as they are written.
 */
export function resolveCritic(text: string, mode: 'accept' | 'reject', only?: number | ((mark: CriticSpan) => boolean)): string {
  const marks = findCritic(text).filter((mark, i) => (typeof only === 'function' ? only(mark) : only === undefined || i === only));
  if (!marks.length) return text;
  let whole = '';
  let last = 0;
  /** The lines of the result where a mark stood. */
  const marked = new Set<number>();
  let line = 0;
  const add = (part: string): void => {
    whole += part;
    line += part.split('\n').length - 1;
    marked.add(line);
  };
  for (const s of marks) {
    const before = text.slice(last, s.start);
    whole += before;
    line += before.split('\n').length - 1;
    add('');
    add(resolved(text, s, mode === 'accept'));
    last = (s.rationale ?? s).end;
  }
  whole += text.slice(last);
  return withoutEmptied(whole.split('\n'), marked);
}

/**
 * The text of `lines` without what the marks emptied (rule 12.22). A mark over several lines has left the
 * line it starts in joined to the rest of the one it ends in, so only lines where one stood (`marked`)
 * can be empty by it.
 *   - A line of a paragraph of which text remains is dropped; an id at its end goes to the end of that text.
 *   - A block of which nothing remains goes with its id, the marker of its list item and a blank line
 *     beside it. An item that holds more keeps its marker.
 */
function withoutEmptied(lines: string[], marked: ReadonlySet<number>): string {
  const out: string[] = [];
  // a CRLF line is a line like any other: the tests look at it without its `\r`, which is kept
  const cr = (l: string): string => (l.endsWith('\r') ? '\r' : '');
  const lineAt = (k: number): Line | null => (k < lines.length ? readLine(lines[k]!.replace(/\r$/, '')) : null);
  const isEmptied = (k: number, l: Line | null): boolean => marked.has(k) && !!l && isBlank(l);
  const blankAt = (k: number): boolean => { const l = lineAt(k); return !l || isBlank(l); };
  /** The first line from `k` on that is not blank; a row of blank lines is walked once. */
  const row = { from: 0, to: -1 };
  const skipBlank = (k: number): number => {
    if (k < row.from || k > row.to) {
      Object.assign(row, { from: k, to: k });
      while (row.to < lines.length && blankAt(row.to)) row.to += 1;
    }
    return row.to;
  };

  /** The first line of what the item that starts on line `k` holds after its own text, or -1. */
  const heldAt = (k: number, item: Line): number => {
    const text = item.item + ITEM_SIGN.exec(item.lead.slice(item.item))![0].length + 1;
    for (let j = skipBlank(k + 1); j < lines.length; j = skipBlank(j + 1)) {
      const line = lineAt(j)!;
      if (!lines[j]!.startsWith(item.lead.slice(0, item.item)) || (line.item >= 0 ? line.item : line.lead.length) < text) return -1;
      if (!ID_ONLY.test(line.rest) && !(marked.has(j) && !line.rest)) return j;
    }
    return -1;
  };

  for (let k = 0; k < lines.length; k += 1) {
    const full = lines[k]!;
    const line = marked.has(k) ? lineAt(k)! : null;
    const id = line && ID_ONLY.test(line.rest) ? line.rest : '';
    const isHeading = !!line && EMPTY_HEADING.test(line.rest);
    if (line && COMMENT_AND_ID.test(line.rest)) { // a comment alone has no id
      out.push(full.slice(0, full.lastIndexOf('^')).trimEnd() + cr(full));
      continue;
    }
    if (!line || !(id || isHeading || !line.rest)) {
      out.push(full);
      continue;
    }
    let n = k + 1; // the next line that the marks did not empty
    let next = lineAt(n);
    while (isEmptied(n, next)) next = lineAt(n += 1);

    const above = out.length ? readLine(out.at(-1)!.replace(/\r$/, '')) : null;
    const goesOn = line.item < 0 && !!above && above.quotes >= line.quotes && isText(above);
    /** The line under a heading that the marks emptied. */
    const underline = !id && !isHeading && !goesOn && !!next && next.item < 0 && UNDERLINE.test(next.rest);
    if (!isHeading) {
      if (next && !underline && next.item < 0 && next.quotes <= line.quotes && isText(next) && !ID_ONLY.test(next.rest)) {
        // the paragraph goes on: under the marker of its item, if this line had it
        if (line.item >= 0) {
          const lead = full.slice(0, Math.max(line.lead.trimEnd().length + 1, id ? 0 : line.lead.length));
          lines[n] = lead + next.rest + cr(lines[n]!);
        }
        k = n - 1;
        continue;
      }
      if (goesOn) {
        // the paragraph ends above: without the backslash that broke its line, and with the id
        const kept = out.at(-1)!.replace(/\r$/, '').replace(/(^|[^\\])((?:\\\\)*)\\$/, '$1$2');
        out[out.length - 1] = `${id && !ID_AT_END.test(kept) ? `${kept.trimEnd()} ${id}` : kept}${cr(out.at(-1)!)}`;
        continue;
      }
      if (line.item < 0 && above && above.item >= 0 && !above.rest) out.pop(); // the marker alone on the line above
    }

    // nothing remains of the block
    const held = line.item >= 0 ? heldAt(k, line) : -1;
    if (held >= 0) {
      const lead = lineAt(held)!.quotes < line.quotes ? line.lead.replace(/(?:[ \t]*>)+[ \t]*$/, '') : line.lead;
      if (above && isText(above) && above.lead.length <= line.item) out.push(`${line.lead.slice(0, line.item).trimEnd()}${cr(full)}`); // an empty item does not end a paragraph
      out.push(`${lead.trimEnd()} ${cr(full)}`);
      k = held - 1;
      continue;
    }
    if (next && next.item < 0 && next.quotes === line.quotes && (ID_ONLY.test(next.rest) || underline)) n += 1; // its id, or the line under a heading
    // the id that a quote, or a block within the mark, has below it
    const below = skipBlank(n);
    const named = lineAt(below);
    const last = out.length ? readLine(out.at(-1)!.replace(/\r$/, '')) : null;
    if (named && below > n && named.item < 0 && ID_ONLY.test(named.rest) && (named.quotes === line.quotes ? !id : named.quotes < line.quotes && (last?.quotes ?? 0) < line.quotes)) n = below + 1;
    const follows = lineAt(n);
    if (last && isText(last) && follows && follows.item < 0 && isText(follows)) out.push(full.slice(0, line.quotes ? line.lead.trimEnd().length : 0) + cr(full)); // it parted two paragraphs
    else if (blankAt(n)) {
      if (last && isBlank(last)) out.pop();
      else if (!last && n < lines.length) n += 1;
    }
    k = n - 1;
  }
  // the last line ends as it did
  if (out.length && !cr(lines.at(-1)!)) out[out.length - 1] = out.at(-1)!.replace(/\r$/, '');
  return out.join('\n');
}

