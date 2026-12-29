// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The block model of an article and its reader (format 1.0, section 4), the counterpart of
// openspecs-import `blocks.py`. No DOM, no engine: inline notation is not read here, a block's `raw` is its
// source without the id, the quote signs, the indentation of the items around it and its marker.
//
// The body is Markdown as Obsidian reads it (CommonMark 0.31.2, GFM tables, callouts, comments,
// embeds, block ids) plus what OpenSpecs adds: rubric keys `{#key .class}` and the parts
// `:::variant#v1 … :::`. Reading is total: every line ends up in a block, or in the blank space
// between two. `ArticleError` comes from the notation of the parts only (malformed, nested, in a
// quote or a list, never closed); a malformed construct or mark is found by `readable.ts`.
//
// The reader is written by hand, like the Python one: both must cut any text the same way, down to
// the characters each block came from, which a Markdown library gives neither for Obsidian's own
// forms nor for the blanks and signs between blocks.
//
// Structure
//   article -> rubrics (headings of level 2 and 3) -> items: a block, or a part holding blocks.
//   Blocks are flat, in document order. `depth` is the number of list items around a block, `quote`
//   the quotes and callouts around it, outside in; blocks of one quote share the one `Quote`. A
//   callout without text holds one stand-in block (`isEmptyCallout`).
//
// Decided beyond CommonMark
//   - A line starting with a pipe opens a table, with or without a delimiter row; an image or an
//     embed alone on its line is a block, also directly under a paragraph.
//   - Code by indentation needs a blank line before it and no list around it.
//   - A comment (`%%`, `<!--`) is above the block structure: until it is closed, lines belong to the
//     block in which it opens, blank lines and the limits of quotes and lists included. Never
//     closed, it takes the rest of the article. One that starts a line is a `comment` block, and
//     what follows its closing sign on that line starts a new paragraph; elsewhere it is text.
//   - `^id` on a line of its own names the table, code, formula, HTML, embed or quote before it.
//
// Losslessness
//   Reading cuts the text into pieces, in order: a block, a rubric heading, the opening and closing
//   line of a part, the title line of a callout, the `^id` line of a quote. Each piece remembers its
//   exact characters and the gap before it (blank lines, with the `>` of a quote), in `Source`. So
//   pieces and gaps together are the whole text, and an article that was not edited is written back
//   character for character. `Source` is plain data: a spread or a structured clone keeps it, and an
//   element made in memory has none. What an edit changes is told in `writer.ts`.
//
// Time
//   Reading grows linearly with the text. So a line or a paragraph is never looked at again from its
//   start for each of its characters, items or lines: no pattern here may try a run of blanks from
//   each of its places, and what the containers of a block share is held once (`Path`).
import { isFrontMatter } from '../frontmatter.ts';
import { parseDivAttrs, type DivAttr } from '../notation/div.ts';
import { type QuoteHead, readQuoteHead } from '../notation/callout.ts';
import { commentClose, commentEnd, lookForComment, openComment, tableNotation, type CommentClose } from '../notation/scan.ts';

export type BlockKind =
  | 'para' | 'item' | 'table' | 'figure' | 'heading' | 'code' | 'rule' | 'math' | 'html' | 'comment' | 'embed' | 'footnote' | 'linkdef';

/** What the containers around a piece put before a line, innermost first: a quote (`> `), a list item (its width in blanks). */
export interface Path { text: string; up: Path | null }

/** What a piece of an article looked like in the file it was read from. */
export interface Source {
  /** The reading it comes from, and its place among the pieces of that reading. */
  doc: number;
  n: number;
  /** What stands between the end of the piece before and this one. */
  gap: string;
  /** Before its marker or first character: quote signs and indentation ('' after an item without text on the same line). */
  lead: string;
  /** The piece itself, without its last line end. */
  rest: string;
  /** Characters of `rest` before its content: marker and task box of an item, `[^1]: ` of a footnote. */
  head: number;
  /** End in `rest` of the text before the block id. */
  body: number;
  /** The fields as read (`stateOf`), to tell whether it was edited. */
  was: string;
  /** The quotes around it as read (`Quote.tag`): a block that left or entered one has other neighbours. */
  quotes: string;
  path: Path | null;
  /** Blanks between `path` and the piece. */
  extra: number;
  /** An item: the columns from `path` to its text. */
  width: number;
  /** 1-based line in the file of its first line, and of the first line of its text. */
  line: number;
  textLine: number;
}

/** A quote; with a `kind`, a callout. The kind is kept as written: compare it in lower case. */
export interface Quote {
  kind: string | null;
  fold: '+' | '-' | null;
  /** Markdown text on one line ('' = none). */
  title: string;
  /** Named by a `^id` line under the quote. */
  id: string | null;
  /** Which quote of which reading it is. */
  tag?: string;
  /** The title line (callouts), and the line of the id. */
  src?: Source;
  end?: Source;
}

/** A block as the reader makes it; the fields that do not apply to its kind are null. */
export interface RawBlock {
  id: string | null;
  kind: BlockKind;
  raw: string;
  /** Number of list items around it. */
  depth: number;
  /** Item: `-`, `*`, `+`, `3.`, `3)`. */
  marker: string | null;
  /** Ordered item: the number that prints; it follows from the list and is not written. */
  number: number | null;
  /** New item: `marker` is written as it is; else its number goes on in the list it joins. */
  exact?: true;
  /** Item: the character of its task box. */
  task: string | null;
  /** Heading. */
  level: number | null;
  /** Code: the words after the opening fence. */
  info: string | null;
  /** Footnote. */
  label: string | null;
  /** The quotes around it, outside in, each one object for all its blocks. */
  quote: Quote[];
  src?: Source;
}

/** A block of the flat view, with where it stands. */
export interface Block extends RawBlock {
  /** `rubricKey` of the heading above the block. */
  rubric: string;
  /** Id of the variant / optional part that holds the block, or null. */
  div: string | null;
  divKind: 'variant' | 'optional' | null;
  /** Its label, null without. */
  divLabel: string | null;
}

const labelIn = (d: RawDiv): string | null => {
  const label = d.attrs.find(([k]) => k === 'label')?.[1];
  return typeof label === 'string' ? label : null;
};

/** A new block: the fields that say something, the others as a plain paragraph has them. */
export const newBlock = (fields: Pick<RawBlock, 'id' | 'kind' | 'raw'> & Partial<RawBlock>): RawBlock => ({
  depth: 0, marker: null, number: null, task: null, level: null, info: null, label: null, quote: [], ...fields,
});

/** Quotes and items stand in each other this deep; a sign or marker beyond that is text. */
const MAX_DEPTH = 100;

/** The text of a block as its constructs are read: none in code, a comment or a definition, `\|` read as in a cell in a table. */
export const notationText = (b: Pick<RawBlock, 'kind' | 'raw'>): string =>
  (['code', 'comment', 'math', 'html', 'rule', 'linkdef', 'embed'].includes(b.kind) ? '' : b.kind === 'table' ? tableNotation(b.raw) : b.raw);

/** The innermost callout around a block. */
export const calloutOf = (b: Pick<RawBlock, 'quote'>): Quote | undefined => b.quote.findLast((q) => q.kind !== null);

/** The stand-in block of a callout without text. */
export const isEmptyCallout = (b: Pick<RawBlock, 'id' | 'kind' | 'raw' | 'quote'>): boolean =>
  b.kind === 'para' && b.id === null && !b.raw && b.quote.length > 0;

export interface Rubric {
  /** Null without a well-formed `{#key}`. */
  key: string | null;
  title: string;
  /** 0: the text before the first heading. */
  level: 0 | 2 | 3;
  classes: string[];
  id: string | null;
  src?: Source;
}

/**
 * What a rubric is called where rubrics are matched by key: its key, `~Title` when it has none (no
 * key starts with `~`), '' for the text before the first heading. Never written in a file.
 */
export const rubricKey = (r: Pick<Rubric, 'key' | 'title' | 'level'>): string => r.key ?? (r.level ? `~${r.title}` : '');
/** The key of the rubric above a sub-rubric (`materials.finish` -> `materials`), or null. */
export const parentKey = (key: string): string | null => (key.startsWith('~') || !key.includes('.') ? null : key.split('.')[0]!);

export interface RawDiv {
  kind: 'variant' | 'optional';
  id: string;
  added: boolean;
  attrs: DivAttr[];
  blocks: RawBlock[];
  src?: Source;
  end?: Source;
}
/** A rubric with its blocks and parts in order; a part without blocks is kept. */
export type RubricTree = Rubric & { items: (RawBlock | RawDiv)[] };
export const isRawDiv = (i: RawBlock | RawDiv): i is RawDiv => 'blocks' in i;

/** What a reading keeps beside its pieces. */
export interface DocSource {
  doc: number;
  /** Number of pieces. */
  count: number;
  /** The front matter with its fences, without its last line end; null when the file has none. */
  head: string | null;
  fm: string;
  /** What follows the last piece. */
  tail: string;
}

export interface ArticleTree {
  /** Front matter text without fences ('' when none). */
  fm: string;
  rubrics: RubricTree[];
  /** Line where a comment opens that nothing closes, or null. */
  openComment: number | null;
  src: DocSource;
}

export interface ParsedArticle {
  fm: string;
  rubrics: Rubric[];
  blocks: Block[];
}

export class ArticleError extends Error {
  constructor(message: string, readonly line: number) {
    super(`line ${line}: ${message}`);
  }
}

/** Kinds whose id ends their last line; those of `OWN_LINE_ID` have it on a line of its own. */
export const SAME_LINE_ID: ReadonlySet<BlockKind> = new Set<BlockKind>(['para', 'item', 'figure', 'heading']);
export const OWN_LINE_ID: ReadonlySet<BlockKind> = new Set<BlockKind>(['table', 'code', 'math', 'html', 'embed']);

/** The fields that the writer writes, as one text. */
export const stateOf = {
  block: (b: RawBlock): string => JSON.stringify([b.kind, b.raw, b.depth, b.marker, b.task, b.level, b.label]),
  rubric: (r: Rubric): string => JSON.stringify([r.key, r.title, r.level, r.classes, r.id]),
  div: (d: Pick<RawDiv, 'kind' | 'id' | 'added'> & { attrs: unknown }): string => JSON.stringify([d.kind, d.id, d.added, d.attrs]),
  quote: (q: Quote): string => JSON.stringify([q.kind, q.fold, q.title]),
  id: (id: string | null): string => JSON.stringify([id]),
};
/** The quotes of a block, as `Source.quotes` holds them. */
export const quoteTags = (quotes: readonly Quote[]): string => quotes.map((q) => q.tag ?? '').join(' ');
/** A block's state with its id, as `Source.was` holds it. */
export const blockWas = (b: RawBlock): string => `${stateOf.id(b.id)}${stateOf.block(b)}`;

// ------------------------------------------------------------------ line patterns

const ID_LINE = /^\^([A-Za-z0-9-]+)[ \t]*$/;
const ATX = /^(#{1,6})(?:[ \t]+|$)/;
const ATTRIBUTE = /^\{#([A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*)((?: \.[A-Za-z0-9_-]+)*)\}$/;
const SETEXT = /^(?:=+|-+)[ \t]*$/;
const ITEM = /^(?:[-*+]|[0-9]{1,9}[.)])(?=[ \t]|$)/;
const TASK = /^\[(.)\][ \t]+/u;
const FENCE = /^(`{3,}|~{3,})(.*)$/;
export const FIGURE = /^(?:!\[[^\]]*\]\([^)]*\)|!\[\[[^[\]|]+\.(?:avif|bmp|gif|jpe?g|png|svg|webp)(?:\|[^[\]]*)?\]\])$/i;
export const EMBED = /^!\[\[[^[\]]+\]\]$/;
export const FOOTNOTE = /^\[\^([^\]\s]+)\]:[ \t]*/;
const LABEL = /^\[(?!\^)((?:\\.|[^[\]\\])+)\]:[ \t]*/;
const ADDRESS = /^(?:<[^<>]*>|[^\s<]\S*)/;
const TITLE = /^(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\))$/;
const DELIMITER = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/;

const DIV_START = /^:::(?:variant|optional)#/;
const DIV_OPEN = /^:::(variant|optional)#([A-Za-z0-9_-]+)(\+?)(.*)$/;

const HTML_TAGS =
  'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|'
  + 'fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|'
  + 'menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul';
const HTML_ATTR = '[ \\t]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \\t]*=[ \\t]*(?:[^\\s"\'=<>`]+|\'[^\']*\'|"[^"]*"))?';
/** Opening of an HTML block, and what ends it (null: a blank line). Comments are read apart. */
export const HTML_BLOCKS: readonly (readonly [RegExp, RegExp | null])[] = [
  [/^<(?:script|pre|style|textarea)(?=[\s>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^<\?/, /\?>/],
  [/^<![A-Za-z]/, />/],
  [/^<!\[CDATA\[/, /\]\]>/],
  [new RegExp(`^</?(?:${HTML_TAGS})(?=[\\s>]|/>|$)`, 'i'), null],
];
/** A whole tag alone on its line; it does not interrupt a paragraph. */
const HTML_ANY = new RegExp(`^<(?:[A-Za-z][A-Za-z0-9-]*(?:${HTML_ATTR})*[ \\t]*/?|/[A-Za-z][A-Za-z0-9-]*[ \\t]*)>[ \\t]*$`);

// ------------------------------------------------------------------ columns and lines

/** Without the blanks at the end. A pattern would try each run of blanks within the text. */
function trimEnd(s: string): string {
  let n = s.length;
  while (n && (s[n - 1] === ' ' || s[n - 1] === '\t')) n -= 1;
  return s.slice(0, n);
}
const trimStart = (s: string): string => s.replace(/^[ \t]+/, '');
const trim = (s: string): string => trimStart(trimEnd(s));
/** A line of text without its trailing blanks, unless they are a hard break. */
const soft = (s: string): string => (s.endsWith('  ') ? s : trimEnd(s));

/** A place in a line; `part`: inside a tab, of which `4 - col % 4` columns are left. */
interface Place { i: number; col: number; part: boolean }

/** Columns of the blanks at `i`, which stands in column `col`, and the offset after them. */
function blanks(s: string, i: number, col: number): { w: number; j: number } {
  let c = col;
  let j = i;
  for (; s[j] === ' ' || s[j] === '\t'; j += 1) c += s[j] === ' ' ? 1 : 4 - (c % 4);
  return { w: c - col, j };
}

/** The place after up to `n` columns of blanks. */
function take(s: string, from: number, column: number, n: number): Place {
  let i = from;
  let col = column;
  for (let left = n; left > 0 && (s[i] === ' ' || s[i] === '\t'); i += 1) {
    const w = s[i] === ' ' ? 1 : 4 - (col % 4);
    if (w > left) return { i, col: col + left, part: true };
    col += w;
    left -= w;
  }
  return { i, col, part: false };
}

/** The line from a place on; the rest of a tab cut in two becomes blanks. */
const restOf = (s: string, p: Place): string => (p.part ? ' '.repeat(4 - (p.col % 4)) + s.slice(p.i + 1) : s.slice(p.i));

function cellCount(row: string): number {
  const r = trim(row);
  let n = r.split('|').slice(0, -1).filter((cell) => !cell.endsWith('\\')).length;
  if (r.startsWith('|')) n -= 1;
  if (r.length > 1 && r.endsWith('|') && !r.endsWith('\\|')) n -= 1;
  return n + 1;
}

/** Whether `row` is the delimiter row of a GFM table under `header`. */
function isDelimiter(row: string, header: string): boolean {
  const r = trim(row);
  return /[|:]/.test(r) && DELIMITER.test(r) && cellCount(r) === cellCount(header);
}

/** A text and the block id that ends it: ` ^b1`. */
function splitId(text: string): { text: string; id: string | null } {
  const at = text.lastIndexOf('^');
  if (at < 1 || (text[at - 1] !== ' ' && text[at - 1] !== '\t') || !/^[A-Za-z0-9-]+$/.test(text.slice(at + 1))) return { text, id: null };
  return { text: trimEnd(text.slice(0, at)), id: text.slice(at + 1) };
}

/** Text of a heading without its closing run of `#`, and its id. */
function headingText(source: string): { text: string; id: string | null } {
  let { text, id } = splitId(` ${trim(source)}`);
  text = trim(text);
  let n = text.length;
  while (n && text[n - 1] === '#') n -= 1;
  if (!n || text[n - 1] === ' ' || text[n - 1] === '\t') text = trimEnd(text.slice(0, n));
  if (id === null) ({ text, id } = splitId(` ${text}`));
  return { text: trim(text), id };
}

/** The key and classes that end a heading's text, or null. */
function attributes(text: string): { title: string; key: string; classes: string[] } | null {
  const at = text.lastIndexOf('{#');
  if (at < 0 || (at && text[at - 1] !== ' ' && text[at - 1] !== '\t')) return null;
  const m = ATTRIBUTE.exec(text.slice(at));
  return m && { title: trimEnd(text.slice(0, at)), key: m[1]!, classes: m[2]!.split(' ').filter(Boolean).map((c) => c.slice(1)) };
}

/**
 * What follows the comments that start `t`, and the number of characters from the end of the last of
 * them on; `close` when that one is not closed in `t`.
 */
function afterComments(t: string): { rest: string; left: number; close: CommentClose | null } {
  let left = t.length;
  let rest = trimStart(t);
  for (;;) {
    const close = commentClose(rest, 0);
    if (!close) return { rest, left, close: null };
    const end = commentEnd(rest, 0, close);
    if (end < 0) return { rest, left: 0, close };
    left = rest.length - end;
    rest = trimStart(rest.slice(end));
  }
}

/** Whether `t` is a link definition on one line: `[label]: address "title"`; `label`: only `[label]:`. */
function linkdef(t: string): 'whole' | 'untitled' | 'label' | null {
  const label = LABEL.exec(t);
  if (!label || !/\S/.test(label[1]!)) return null;
  const rest = t.slice(label[0].length);
  return rest ? addressOf(rest) : 'label';
}
/** Whether `t` is the address of a definition, with or without its title. */
function addressOf(t: string): 'whole' | 'untitled' | null {
  const address = ADDRESS.exec(t);
  if (!address) return null;
  const title = trimStart(t.slice(address[0].length));
  if (!title) return 'untitled';
  return title.length < t.length - address[0].length && TITLE.test(title) ? 'whole' : null;
}

// ------------------------------------------------------------------ reader

let readings = 0;

/** A piece while it is read, in offsets of the text; `finish` turns it into its `Source`. */
interface Piece {
  owner: { src?: Source; end?: Source };
  slot: 'src' | 'end';
  start: number;
  content: number;
  textAt: number;
  body: number;
  end: number;
  path: Path | null;
  quotes: readonly Quote[];
  extra: number;
  width: number;
  line: number;
  textLine: number;
  was: () => string;
}

/** An open container: the article or part itself, a quote, or a list item. */
interface Box {
  quote: Quote | null;
  /** An item: columns to its text, and its block and piece. */
  width: number;
  item: RawBlock | null;
  piece: Piece | null;
  up: Box | null;
  /** The nearest quote around it. */
  around: Box | null;
  /** Number of items around its blocks. */
  depth: number;
  path: Path | null;
  /** Its quotes, once a block asked for them (`quotesOf`). */
  quotes: readonly Quote[] | null;
  /** Last child. */
  last: RawBlock | Quote | null;
  /** The list that may go on: its sign and the next number. */
  list: { sign: string; next: number } | null;
  /** An item that holds nothing yet. */
  fresh: boolean;
  /** A quote that holds a block. */
  used: boolean;
}

/** The block being read. */
interface Leaf {
  block: RawBlock;
  piece: Piece;
  lines: string[];
  /** Index of its first line, and of its last line that is not blank. */
  first: number;
  last: number;
  /** Code: its fence and the indentation of it. */
  fence: string;
  indent: number;
  /** HTML: what ends it. */
  until: RegExp | null;
  /** The comment it is in. */
  close: CommentClose | null;
  /** Its text holds a comment sign that was not looked at yet, and from where to look: a line and an offset in it. */
  flagged: boolean;
  from: number;
  skip: number;
  /** A table with a delimiter row. */
  gfm: boolean;
  /** Text: the last line with the blanks before it, which may head a table. */
  header: string;
}

const rootBox = (): Box => ({
  quote: null, width: 0, item: null, piece: null, up: null, around: null, depth: 0, path: null, quotes: null, last: null, list: null, fresh: false, used: false,
});
const NO_QUOTES: readonly Quote[] = [];
/** The quotes around the blocks of a container, outside in. */
function quotesOf(box: Box): readonly Quote[] {
  if (!box.quotes) {
    const own: Quote[] = [];
    let b: Box | null = box;
    for (; b && !b.quotes; b = b.up) if (b.quote) own.push(b.quote);
    const above = b?.quotes ?? NO_QUOTES;
    box.quotes = own.length ? [...above, ...own.reverse()] : above;
  }
  return box.quotes;
}
const isQuote = (x: RawBlock | Quote): x is Quote => 'fold' in x;
const isText = (b: RawBlock): boolean => b.kind === 'para' || b.kind === 'item' || b.kind === 'footnote';

class Reader {
  readonly rubrics: RubricTree[] = [];
  openComment: number | null = null;
  private readonly lines: string[];
  /** Offset of each line. */
  private readonly at: number[] = [];
  private readonly pieces: Piece[] = [];
  private k = 0;
  private div: RawDiv | null = null;
  private divLine = 0;
  private boxes: Box[] = [rootBox()];
  private leaf: Leaf | null = null;
  private quotes = 0;
  /** The quotes that hold a block: one without any is blank space, and has no id. */
  private readonly held = new Set<Quote>();
  /** The line before is blank. */
  private blank = true;
  /** By sign: where it stands next, looked up once (`later`). */
  private readonly signs = new Map<string, number>();
  /** Where the characters begin that alone could make a rule, by the last line and character asked for. */
  private rule = { k: -1, c: '', from: 0 };

  /** `edge`: end of the front matter in `text` (0 when none); `first`: the line number of the first line after it. */
  constructor(private readonly text: string, private readonly edge: number, private readonly first: number, private readonly doc: number) {
    const start = edge ? Math.min(edge + 1, text.length) : 0;
    this.lines = text.slice(start).split('\n');
    if (this.lines[this.lines.length - 1] === '') this.lines.pop();
    let at = start;
    for (const ln of this.lines) {
      this.at.push(at);
      at += ln.length + 1;
    }
  }

  read(): { count: number; tail: string; error: ArticleError | null } {
    let error: ArticleError | null = null;
    try {
      for (this.k = 0; this.k < this.lines.length; this.k += 1) this.line(this.lines[this.k]!);
      const leaf = this.leaf;
      if (leaf?.flagged && !leaf.close) this.hide(leaf);
      this.enter(1);
      if (this.div) throw new ArticleError("div not closed by ':::'", this.divLine);
    } catch (e) {
      if (!(e instanceof ArticleError)) throw e;
      error = e;
      this.closeLeaf();
    }
    return { ...this.finish(), error };
  }

  /** The pieces' sources, once every piece has its limits. */
  private finish(): { count: number; tail: string } {
    let before = this.edge; // the line end after the front matter belongs to the first gap
    this.pieces.forEach((p, n) => {
      p.owner[p.slot] = {
        doc: this.doc, n, gap: this.text.slice(before, p.start), lead: this.text.slice(p.start, p.content), rest: this.text.slice(p.content, p.end),
        head: p.textAt - p.content, body: Math.max(p.body, p.textAt) - p.content, was: p.was(), quotes: quoteTags(p.quotes), path: p.path, extra: p.extra, width: p.width,
        line: p.line, textLine: p.textLine,
      };
      before = p.end;
    });
    return { count: this.pieces.length, tail: this.text.slice(before) };
  }

  private eol(k = this.k): number {
    return this.at[k]! + this.lines[k]!.length;
  }

  /** Whether a sign stands after the line being read. */
  private later(sign: string): boolean {
    let at = this.signs.get(sign);
    if (at === undefined || (at >= 0 && at < this.eol())) {
      at = this.text.indexOf(sign, this.eol());
      this.signs.set(sign, at);
    }
    return at >= 0;
  }

  /** Whether the line is a rule from `j` on: three or more of `-`, `*` or `_`, and blanks. */
  private isRule(ln: string, j: number): boolean {
    const c = ln[j]!;
    if (c !== '-' && c !== '*' && c !== '_') return false;
    if (this.rule.k !== this.k || this.rule.c !== c) {
      let from = ln.length;
      while (from && (ln[from - 1] === c || ln[from - 1] === ' ' || ln[from - 1] === '\t')) from -= 1;
      this.rule = { k: this.k, c, from };
    }
    let n = 0;
    if (j >= this.rule.from) for (let i = j; i < ln.length && n < 3; i += 1) if (ln[i] === c) n += 1;
    return n === 3;
  }

  private error(message: string, k = this.k): ArticleError {
    return new ArticleError(message, this.first + k);
  }

  private get top(): Box {
    return this.boxes[this.boxes.length - 1]!;
  }

  // ---------------------------------------------------------------- pieces and blocks

  private piece(owner: Piece['owner'], start: number, content: number, extra: number, was: () => string, slot: Piece['slot'] = 'src'): Piece {
    const p: Piece = {
      owner, slot, start, content, textAt: content, body: content, end: content, path: this.top.path, quotes: quotesOf(this.top), extra, width: 0,
      line: this.first + this.k, textLine: this.first + this.k, was,
    };
    this.pieces.push(p);
    return p;
  }

  private target(): (RawBlock | RawDiv)[] {
    if (this.div) return this.div.blocks;
    if (!this.rubrics.length) this.rubrics.push({ key: null, title: '', level: 0, classes: [], id: null, items: [] });
    return this.rubrics[this.rubrics.length - 1]!.items;
  }

  private add(kind: BlockKind, fields: Partial<RawBlock> = {}): RawBlock {
    const box = this.top;
    const b = newBlock({ id: null, kind, raw: '', depth: box.depth, quote: [...quotesOf(box)], ...fields });
    this.target().push(b);
    box.last = b;
    if (kind !== 'item') box.list = null;
    box.fresh = false;
    this.use();
    for (let x = box.quote ? box : box.around; x?.quote; x = x.around) {
      if (this.held.has(x.quote)) break;
      this.held.add(x.quote);
    }
    return b;
  }

  /** Every open quote holds something now. Those around one that did, did too. */
  private use(): void {
    for (let x: Box | null = this.top; x && !x.used; x = x.up) x.used = true;
  }

  /** Takes back the last block, which turns out to be something else. */
  private drop(): void {
    this.target().pop();
    this.pieces.pop();
    this.top.last = null;
    if (!this.div && this.rubrics.length === 1 && this.rubrics[0]!.level === 0 && !this.rubrics[0]!.items.length) this.rubrics.pop();
  }

  private open(kind: BlockKind, start: number, content: number, extra: number, fields: Partial<RawBlock> = {}): Leaf {
    const block = this.add(kind, fields);
    const piece = this.piece(block, start, content, extra, () => blockWas(block));
    return this.leafOf(block, piece);
  }

  private leafOf(block: RawBlock, piece: Piece): Leaf {
    this.leaf = {
      block, piece, lines: [], first: this.k, last: this.k, fence: '', indent: 0, until: null, close: null, flagged: false, from: 0, skip: 0, gfm: false, header: '',
    };
    return this.leaf;
  }

  /** A block of the one line being read. */
  private single(kind: BlockKind, start: number, content: number, extra: number, raw: string, fields: Partial<RawBlock> = {}): RawBlock {
    const block = this.add(kind, { raw, ...fields });
    const piece = this.piece(block, start, content, extra, () => blockWas(block));
    this.limit(piece, block, this.k);
    return block;
  }

  /** Ends a piece with line `k`, and notes where its text ends without the block id. */
  private limit(piece: Piece, b: RawBlock, k: number): void {
    piece.end = this.eol(k);
    let text = trimEnd(this.lines[k]!);
    if (b.id !== null && SAME_LINE_ID.has(b.kind)) text = trimEnd(text.slice(0, -b.id.length - 1));
    piece.body = Math.max(piece.content, this.at[k]! + text.length);
  }

  /** `end`: where it ends, when more text follows on its last line. */
  private closeLeaf(end?: number): void {
    const leaf = this.leaf;
    this.leaf = null;
    if (!leaf) return;
    if (leaf.last < leaf.first) { // only blank lines were left for it
      this.drop();
      return;
    }
    const b = leaf.block;
    const lines = leaf.lines.slice(0, leaf.last - leaf.first + 1);
    if (isText(b)) {
      const n = lines.length - 1;
      lines[n] = trimEnd(lines[n] ?? '');
      if (b.kind !== 'footnote' && !leaf.close) {
        const only = b.kind === 'item' && n === 0 ? ID_LINE.exec(lines[0]!) : null;
        const cut = only ? { text: '', id: only[1]! } : splitId(lines[n]!);
        lines[n] = cut.text;
        b.id = cut.id;
      }
    }
    b.raw = lines.join('\n');
    this.limit(leaf.piece, b, leaf.last);
    if (end !== undefined) leaf.piece.end = leaf.piece.body = end;
  }

  // ---------------------------------------------------------------- containers

  /** Ends the block being read, and the containers beyond the first `n`. */
  private enter(n?: number): void {
    this.closeLeaf();
    while (n !== undefined && this.boxes.length > n) {
      const box = this.top;
      if (box.quote?.kind && !box.used) this.add('para');
      this.boxes.pop();
    }
  }

  /** Before a block other than text opens: an item that holds nothing yet stays without text, and ends where the block starts. */
  private settle(start: number): void {
    const box = this.top;
    if (!box.fresh || !box.piece) return;
    if (box.piece.line === this.first + this.k) box.piece.end = box.piece.textAt = box.piece.body = start;
    box.fresh = false;
  }

  /** How many open containers the line goes on in, and where its own text starts. */
  private match(ln: string): { n: number; p: Place } {
    let p: Place = { i: 0, col: 0, part: false };
    let n = 1;
    for (const box of this.boxes.slice(1)) {
      const { w, j } = blanks(ln, p.i, p.col);
      if (box.quote) {
        if (w > 3 || ln[j] !== '>') break;
        p = take(ln, j + 1, p.col + w + 1, 1);
      } else if (j >= ln.length) {
        if (box.fresh) break; // an item without text ends at a blank line
        p = take(ln, p.i, p.col, box.width);
      } else if (w >= box.width) p = take(ln, p.i, p.col, box.width);
      else break;
      n += 1;
    }
    return { n, p };
  }

  // ---------------------------------------------------------------- comments

  /** Whether the paragraph being read is within a comment that it opened. */
  private hide(leaf: Leaf): boolean {
    const text = leaf.lines.slice(leaf.from).join('\n').slice(leaf.skip);
    const { open, settled } = lookForComment(text);
    leaf.flagged = false;
    if (open) {
      leaf.close = open.close;
      this.openComment = this.first + leaf.first + leaf.from + lineEnds(text, open.at);
    } else if (settled < text.length) {
      const n = lineEnds(text, settled);
      leaf.from += n;
      leaf.skip = settled - (n ? text.lastIndexOf('\n', settled - 1) + 1 : -leaf.skip);
    } else Object.assign(leaf, { from: leaf.lines.length, skip: 0 });
    return !!open;
  }

  /** A line within a comment, whatever it holds. */
  private hidden(leaf: Leaf, ln: string): void {
    const rest = restOf(ln, this.match(ln).p);
    leaf.lines.push(leaf.block.kind === 'comment' ? rest : soft(trimStart(rest)));
    if (trim(rest)) leaf.last = this.k;
    const at = rest.indexOf(leaf.close!);
    if (at < 0) return;
    if (leaf.block.kind === 'comment') {
      const after = afterComments(rest.slice(at + leaf.close!.length));
      leaf.close = after.close;
      if (after.close) this.openComment = this.first + this.k;
      else this.endComment(leaf, ln, after);
      return;
    }
    leaf.close = null;
    leaf.flagged = true;
    this.openComment = null;
  }

  /** Ends a comment block on this line; what follows on the line starts a paragraph. */
  private endComment(leaf: Leaf, ln: string, { rest, left }: { rest: string; left: number }): void {
    const end = this.eol() - left;
    this.openComment = null;
    if (!trim(rest)) {
      this.closeLeaf();
      return;
    }
    const last = leaf.lines.length - 1;
    leaf.lines[last] = leaf.lines[last]!.slice(0, leaf.lines[last]!.length - left);
    this.closeLeaf(end);
    const j = ln.length - rest.length;
    this.append(this.open('para', this.at[this.k]! + j, this.at[this.k]! + j, 0), ln, { i: j, col: 0, part: false }, j);
  }

  /** After a heading, a table row or a callout title: a comment that it opens and nothing closes takes the lines that follow. */
  private commentFrom(text: string): void {
    const op = /%%|<!--/.test(text) ? openComment(text) : null;
    if (!op || this.later(op.close)) return;
    this.openComment = this.first + this.k;
    if (this.k + 1 >= this.lines.length) return;
    this.enter();
    const at = this.at[this.k + 1]!;
    const leaf = this.open('comment', at, at, 0);
    leaf.close = op.close;
    leaf.first = this.k + 1;
    leaf.last = this.k;
  }

  // ---------------------------------------------------------------- lines

  private line(ln: string): void {
    const open = this.leaf;
    if (open && (open.close || (open.flagged && this.hide(open)))) {
      this.hidden(open, ln);
      return;
    }
    const { n, p } = this.match(ln);
    const whole = n === this.boxes.length;
    const { w, j } = blanks(ln, p.i, p.col);
    if (open && whole && (open.block.kind === 'code' || open.block.kind === 'math' || open.block.kind === 'html') && this.verbatim(open, ln, p, w, j)) {
      this.blank = false;
      return;
    }
    if (j >= ln.length) {
      const leaf = this.leaf;
      if (leaf?.block.kind === 'footnote' && whole) leaf.lines.push('');
      else this.closeLeaf();
      if (!whole) this.enter(n);
      this.blank = true;
      return;
    }
    const { blank } = this;
    this.blank = false;
    this.textLine(ln, n, p, w, j, blank);
  }

  /** A line of code, a formula or HTML; false when the block ended before it. */
  private verbatim(leaf: Leaf, ln: string, p: Place, w: number, j: number): boolean {
    const { kind } = leaf.block;
    const blank = j >= ln.length;
    if ((kind === 'code' && !leaf.fence && !blank && w < 4)
      || (kind === 'html' && !leaf.until && (blank || (w < 4 && ID_LINE.test(ln.slice(j)))))) {
      this.closeLeaf();
      return false;
    }
    const rest = restOf(ln, leaf.indent ? take(ln, p.i, p.col, leaf.indent) : p);
    leaf.lines.push(rest);
    if (!blank) leaf.last = this.k;
    let done = !!leaf.until?.test(rest);
    if (leaf.fence) {
      const m = w < 4 ? FENCE.exec(ln.slice(j)) : null;
      done = !!m && m[1]![0] === leaf.fence[0] && m[1]!.length >= leaf.fence.length && !trim(m[2]!);
    }
    if (done) this.closeLeaf();
    return true;
  }

  /** A line `^id`: whether it names the table, code, quote… before it. */
  private idLine(id: string, n: number, start: number, content: number, extra: number): boolean {
    const whole = n === this.boxes.length;
    if (!whole && this.boxes[n]!.quote) this.enter(n);
    else if (whole && this.leaf?.block.kind === 'table') this.closeLeaf();
    else if (this.leaf) return false;
    const named = this.boxes[n - 1]!.last;
    if (!named || named.id !== null || (isQuote(named) ? named.kind === null && !this.held.has(named) : !OWN_LINE_ID.has(named.kind))) return false;
    this.enter(n);
    named.id = id;
    if (isQuote(named)) {
      const piece = this.piece(named, start, content, extra, () => stateOf.id(named.id), 'end');
      piece.end = this.eol();
      piece.body = piece.end;
    } else this.pieces.findLast((p) => p.owner === named)!.end = this.eol();
    return true;
  }

  /** A line that is not blank, outside code, formulas, HTML and comments. */
  private textLine(ln: string, n: number, from: Place, w0: number, j0: number, blank: boolean): void {
    const whole = n === this.boxes.length;
    const at = this.at[this.k]!;
    let p = from;
    let w = w0;
    let j = j0;
    if (this.leaf?.block.kind === 'footnote' && this.leaf.lines.length > 1 && this.leaf.lines[this.leaf.lines.length - 1] === '') {
      if (whole && w >= 4) {
        this.append(this.leaf, ln, p, j);
        return;
      }
      this.closeLeaf();
    }
    if (n === 1 && !w && ln.startsWith(':::') && this.divLineAt(ln)) return;
    const idm = w < 4 && ln[j] === '^' ? ID_LINE.exec(ln.slice(j)) : null;
    if (idm && this.idLine(idm[1]!, n, at, at + j, w)) return;

    const leaf = this.leaf;
    let para = leaf && isText(leaf.block) ? leaf : null;
    let table = leaf && whole && leaf.block.kind === 'table' ? leaf : null;
    let start = at; // of the next piece of this line
    let entered = false; // this line opened a container
    /** Ends what is open, so that a new block can start at `start`. */
    const begin = (): void => {
      this.enter(entered ? undefined : n);
      this.settle(start);
    };
    for (;;) {
      const fresh = entered && this.top.fresh; // right behind the marker of an item
      if (w >= 4) {
        const inList = (entered ? this.top : this.boxes[n - 1]!).depth > 0;
        if (para || table || inList || !(blank || entered)) break;
        begin();
        this.open('code', start, at + p.i, 0).lines.push(restOf(ln, p));
        return;
      }
      const s = ln.slice(j);
      const t = trimEnd(s);
      const c = s[0]!;
      const deep = (entered ? this.boxes.length : n) > MAX_DEPTH;
      if (c === '>' && !deep) {
        begin();
        const parent = this.top;
        this.use();
        this.quotes += 1;
        const q: Quote = { kind: null, fold: null, title: '', id: null, tag: `${this.doc}:${this.quotes}` };
        parent.last = q;
        parent.list = null;
        this.boxes.push({ ...rootBox(), quote: q, up: parent, around: parent.quote ? parent : parent.around, depth: parent.depth, path: { text: `${' '.repeat(w)}> `, up: parent.path } });
        const sign = at + j;
        const extra = w;
        p = take(ln, j + 1, p.col + w + 1, 1);
        ({ w, j } = blanks(ln, p.i, p.col));
        para = table = null;
        entered = true;
        const head = w < 4 ? readQuoteHead(trimEnd(ln.slice(j))) : null;
        if (head) {
          this.callout(q, head, start, sign, extra, parent.path);
          return;
        }
        if (j >= ln.length) {
          this.blank = true;
          return;
        }
        continue;
      }
      const atx = c === '#' ? ATX.exec(s) : null;
      if (atx) {
        begin();
        this.heading(atx[1]!.length, headingText(s.slice(atx[0].length)), start, at + j, w);
        this.commentFrom(s);
        return;
      }
      const fence = c === '`' || c === '~' ? FENCE.exec(s) : null;
      if (fence && !(c === '`' && fence[2]!.includes('`'))) {
        begin();
        const code = this.open('code', start, at + j, w, { info: trim(fence[2]!) || null });
        code.fence = fence[1]!;
        code.indent = w;
        code.lines.push(s);
        return;
      }
      if ((c === '=' || c === '-') && para && whole && para.block.kind !== 'footnote' && para.lines.some(Boolean) && SETEXT.test(s)) {
        this.setext(para, c === '=' ? 1 : 2);
        return;
      }
      if (this.isRule(ln, j)) {
        begin();
        this.single('rule', start, at + j, w, t);
        return;
      }
      const marker = deep ? undefined : ITEM.exec(s)?.[0];
      if (marker) {
        const col = p.col + w + marker.length;
        const sp = blanks(ln, j + marker.length, col);
        const empty = sp.j >= ln.length;
        // what cannot interrupt a paragraph is text of it
        if (!(para && whole && (empty || (marker.length > 1 && Number(marker.slice(0, -1)) !== 1)))) {
          begin();
          const pad = sp.w >= 5 || empty ? 1 : sp.w;
          p = take(ln, j + marker.length, col, pad);
          this.item(marker, start, at + j, w, w + marker.length + pad, Math.min(at + p.i, this.eol()));
          para = table = null;
          entered = true;
          const box = this.top;
          const task = TASK.exec(ln.slice(p.i));
          if (task) {
            box.item!.task = task[1]!;
            const i = p.i + task[0].length;
            this.itemText(box, ln, { i, col: 0, part: false }, i);
            return;
          }
          ({ w, j } = blanks(ln, p.i, p.col));
          if (j >= ln.length) return; // its text may stand on the next line
          start = at + p.i;
          continue;
        }
      }
      if (commentClose(s, 0)) {
        const after = afterComments(t);
        if (fresh && !after.close && after.rest) break; // text of the item
        begin();
        const comment = this.open('comment', start, at + j, w);
        comment.lines.push(after.close ? s : t);
        comment.close = after.close;
        if (after.close) this.openComment = this.first + this.k;
        else this.endComment(comment, ln.slice(0, j + t.length), after);
        return;
      }
      if (c === '<') {
        const html = HTML_BLOCKS.find(([opens]) => opens.test(s)) ?? (!para && HTML_ANY.test(s) ? ([HTML_ANY, null] as const) : null);
        if (!html) break;
        begin();
        const block = this.open('html', start, at + p.i, 0);
        block.lines.push(restOf(ln, p));
        block.until = html[1];
        if (html[1]?.test(s.slice(1))) this.closeLeaf();
        return;
      }
      if (t.startsWith('$$')) {
        const close = t.indexOf('$$', 2);
        if (close >= 0 ? close !== t.length - 2 : !this.later('$$')) break;
        begin();
        const math = this.open('math', start, at + j, w);
        math.lines.push(t);
        math.indent = w;
        math.until = /\$\$/;
        if (close >= 0) this.closeLeaf();
        return;
      }
      if (c === '|' && !fresh) {
        if (table || (para && whole && para.block.kind !== 'footnote' && isDelimiter(t, para.header))) break;
        begin();
        this.open('table', start, at + p.i, 0).lines.push(trimEnd(restOf(ln, p)));
        this.commentFrom(t);
        return;
      }
      if (c === '!' && !fresh) {
        const cut = splitId(t);
        const kind = FIGURE.test(cut.text) ? 'figure' : EMBED.test(t) ? 'embed' : null;
        if (!kind) break;
        begin();
        this.single(kind, start, at + j, w, cut.text, { id: cut.id });
        return;
      }
      const note = FOOTNOTE.exec(s);
      if (note) {
        begin();
        const foot = this.open('footnote', start, at + j, w, { label: note[1]! });
        const i = j + note[0].length;
        foot.piece.textAt = at + i;
        this.append(foot, ln, { i, col: 0, part: false }, i);
        return;
      }
      const definition = c === '[' && !para ? linkdef(t) : null;
      if (definition === 'whole' || definition === 'untitled') {
        begin();
        const def = this.open('linkdef', start, at + j, w);
        def.lines.push(t);
        if (definition === 'whole') this.closeLeaf();
        return;
      }
      if (DIV_START.test(s) && (entered ? this.boxes.length : n) > 1) {
        const inner = entered ? this.top : this.boxes[n - 1]!;
        throw this.error(`div inside ${inner.quote ? 'a quote or callout' : 'a list item'}`);
      }
      break;
    }

    // text
    if (para) {
      if (whole && para.block.kind !== 'footnote' && !para.flagged && /[|:-]/.test(ln[j]!) && isDelimiter(ln.slice(j), para.header)) {
        this.tableUnder(para, trimEnd(restOf(ln, p)));
        return;
      }
      if (whole && para.block.kind === 'para' && para.lines.length === 1 && this.definition(para, trimEnd(ln.slice(j)))) return;
      this.append(para, ln, p, j);
      return;
    }
    if (leaf?.block.kind === 'linkdef' && whole && TITLE.test(trimEnd(ln.slice(j)))) {
      this.extend(leaf, trimEnd(ln.slice(j)));
      this.closeLeaf();
      return;
    }
    if (table) {
      const row = trimEnd(restOf(ln, p));
      if (table.lines.length === 1 && isDelimiter(row, table.lines[0]!)) table.gfm = true;
      if (table.gfm || (ln[j] === '|' && w < 4)) {
        table.lines.push(row);
        table.last = this.k;
        this.commentFrom(row);
        return;
      }
    }
    if (!entered) this.enter(n);
    if (this.top.fresh) this.itemText(this.top, ln, p, j);
    else this.append(this.open('para', start, at + j, w), ln, p, j);
  }

  /** The text that an item starts with, on the line of its marker or the next. */
  private itemText(box: Box, ln: string, p: Place, j: number): void {
    const piece = box.piece!;
    box.fresh = false;
    const leaf = this.leafOf(box.item!, piece);
    piece.textAt = this.at[this.k]! + j;
    piece.textLine = this.first + this.k;
    this.append(leaf, ln, p, j);
  }

  /** A line under `[label]:` that gives its address: the paragraph is a link definition. */
  private definition(para: Leaf, line: string): boolean {
    const whole = linkdef(trimEnd(para.lines[0]!)) === 'label' ? addressOf(line) : null;
    if (!whole) return false;
    para.block.kind = 'linkdef';
    para.lines[0] = trimEnd(para.lines[0]!);
    this.extend(para, line);
    if (whole === 'whole') this.closeLeaf();
    return true;
  }

  private extend(leaf: Leaf, line: string): void {
    leaf.lines.push(line);
    leaf.last = this.k;
  }

  private append(leaf: Leaf, ln: string, p: Place, j: number): void {
    const text = soft(ln.slice(j));
    if (leaf.block.kind === 'item' && leaf.lines.length === 1 && !leaf.lines[0]) { // `- [ ] ` and its text on the next line
      leaf.lines = [];
      leaf.first = this.k;
      leaf.piece.textAt = this.at[this.k]! + j;
      leaf.piece.textLine = this.first + this.k;
    }
    leaf.lines.push(text);
    leaf.last = this.k;
    leaf.header = trimEnd(restOf(ln, p));
    if (/%%|<!--/.test(text)) leaf.flagged = true;
  }

  private callout(q: Quote, head: QuoteHead, start: number, sign: number, extra: number, path: Path | null): void {
    Object.assign(q, head);
    const piece = this.piece(q, start, sign, extra, () => stateOf.quote(q));
    piece.path = path;
    piece.end = this.eol();
    piece.body = piece.end;
    this.top.used = false;
    this.commentFrom(head.title);
  }

  private item(marker: string, start: number, content: number, extra: number, width: number, end: number): void {
    const parent = this.top;
    const sign = marker[marker.length - 1]!;
    const first = marker.length > 1 ? Number(marker.slice(0, -1)) : null;
    const number = first !== null && parent.list?.sign === sign ? parent.list.next : first;
    const block = this.add('item', { marker, number });
    const piece = this.piece(block, start, content, extra, () => blockWas(block));
    piece.width = width;
    piece.end = end;
    piece.textAt = end;
    piece.body = end;
    parent.list = { sign, next: (number ?? 0) + 1 };
    this.boxes.push({
      ...rootBox(), width, item: block, piece, up: parent, around: parent.quote ? parent : parent.around, depth: parent.depth + 1, path: { text: ' '.repeat(width), up: parent.path }, fresh: true,
    });
  }

  /** A heading with its text and id: a rubric at the top of the article, else a block. */
  private heading(level: number, { text, id }: { text: string; id: string | null }, start: number, content: number, extra: number): void {
    const attrs = attributes(text);
    if (this.boxes.length > 1 || (level !== 2 && level !== 3) || (this.div && !attrs)) {
      this.single('heading', start, content, extra, text, { id, level });
      return;
    }
    if (this.div) throw this.error('heading inside a div (div not closed)');
    const rubric: RubricTree = { key: attrs?.key ?? null, title: attrs?.title ?? text, level, classes: attrs?.classes ?? [], id, items: [] };
    this.rubrics.push(rubric);
    this.boxes = [rootBox()];
    const piece = this.piece(rubric, start, content, extra, () => stateOf.rubric(rubric));
    piece.end = this.eol();
    piece.body = piece.end;
  }

  /** The line of `=` or `-` under a paragraph makes a heading of it. */
  private setext(para: Leaf, level: 1 | 2): void {
    const text = headingTextOfLines(para.lines);
    this.leaf = null;
    const { piece } = para;
    const { textAt, extra } = piece;
    const line = piece.textLine;
    let start = piece.start;
    if (para.block.kind === 'item') {
      piece.end = piece.body = textAt;
      start = textAt;
    } else this.drop();
    if (this.div && attributes(text.text) && level === 2 && this.boxes.length === 1) throw new ArticleError('heading inside a div (div not closed)', line);
    this.heading(level, text, start, textAt, para.block.kind === 'item' ? 0 : extra);
    const made = this.pieces[this.pieces.length - 1]!;
    made.line = made.textLine = line;
  }

  /** A delimiter row under a paragraph: its last line heads a table. */
  private tableUnder(para: Leaf, row: string): void {
    const { piece, header } = para;
    this.leaf = null;
    let start = this.at[this.k - 1]!;
    let content = this.eol(this.k - 1) - trimEndLength(this.lines[this.k - 1]!) - header.length;
    if (para.lines.length > 1) {
      const lines = para.lines.slice(0, -1);
      this.leaf = { ...para, lines, last: this.k - 2 };
      this.closeLeaf();
    } else if (para.block.kind === 'item') {
      content = piece.textAt;
      start = content;
      piece.end = piece.body = content;
    } else {
      start = piece.start;
      this.drop();
    }
    const table = this.open('table', start, Math.max(start, content), 0);
    table.piece.line -= 1;
    table.piece.textLine -= 1;
    table.first = this.k - 1;
    table.lines = [header, row];
    table.gfm = true;
  }

  /** A line that opens or closes a variant or an optional part; false for other text. */
  private divLineAt(ln: string): boolean {
    const t = ln.trimEnd();
    if (t === ':::' && this.div) {
      this.enter(1);
      const { div } = this;
      this.div = null;
      const piece = this.piece(div, this.at[this.k]!, this.at[this.k]!, 0, () => '', 'end');
      piece.end = this.eol();
      this.boxes = [rootBox()];
      return true;
    }
    if (!DIV_START.test(t)) return false;
    if (this.div) throw this.error(`nested div (div opened at line ${this.divLine} not closed)`);
    const m = DIV_OPEN.exec(t);
    const attrs = m && parseDivAttrs(m[4]!);
    if (!m || !attrs) throw this.error(`malformed div line '${t}'`);
    this.enter(1);
    const div: RawDiv = { kind: m[1] as RawDiv['kind'], id: m[2]!, added: m[3] === '+', attrs, blocks: [] };
    this.target().push(div);
    this.div = div;
    this.divLine = this.first + this.k;
    this.boxes = [rootBox()];
    const piece = this.piece(div, this.at[this.k]!, this.at[this.k]!, 0, () => stateOf.div(div));
    piece.end = this.eol();
    return true;
  }
}

const trimEndLength = (s: string): number => s.length - trimEnd(s).length;
/** Line ends before the offset `to`. */
function lineEnds(s: string, to: number): number {
  let n = 0;
  for (let i = s.indexOf('\n'); i >= 0 && i < to; i = s.indexOf('\n', i + 1)) n += 1;
  return n;
}
/** The lines of a paragraph that became a heading, on one line. */
const headingTextOfLines = (lines: string[]): { text: string; id: string | null } => {
  const { text, id } = splitId(trimEnd(lines.at(-1)!));
  return { text: [...lines.slice(0, -1), text].map(trimEnd).join(' '), id };
};

/** The lines of the front matter: from the first line `---` to the next one, with a mapping between them; null when the file has none. */
function frontMatterEnd(text: string): { fm: string; end: number; lines: number } | null {
  const lines = text.split('\n');
  if (trimEnd(lines[0]!) !== '---') return null;
  const close = lines.findIndex((l, i) => i > 0 && trimEnd(l) === '---');
  if (close < 0) return null;
  const fm = lines.slice(1, close).join('\n');
  if (!isFrontMatter(fm)) return null;
  return { fm, end: lines.slice(0, close + 1).join('\n').length, lines: close + 1 };
}

/**
 * The article as openspecs-import `parse_article` holds it: rubrics with their items. CRLF is read as LF. With
 * `error`, a malformed part, it holds what was read before that.
 */
export function readTree(md: string): ArticleTree & { error: ArticleError | null } {
  const text = md.replace(/\r\n?/g, '\n');
  const front = frontMatterEnd(text);
  readings += 1;
  const doc = readings;
  const reader = new Reader(text, front?.end ?? 0, (front?.lines ?? 0) + 1, doc);
  const { count, tail, error } = reader.read();
  const fm = front?.fm ?? '';
  return { fm, rubrics: reader.rubrics, openComment: reader.openComment, src: { doc, count, head: front ? text.slice(0, front.end) : null, fm, tail }, error };
}

/** The same; throws the `ArticleError` of a malformed part. */
export function parseTree(md: string): ArticleTree {
  const { error, ...tree } = readTree(md);
  if (error) throw error;
  return tree;
}

/** The flat view: every block with its rubric and part, without where it came from. */
export function parseBlocks(md: string): ParsedArticle {
  const { fm, rubrics } = parseTree(md);
  const blocks: Block[] = [];
  const quotes = new Map<Quote, Quote>();
  const plain = ({ src: _src, end: _end, tag: _tag, ...q }: Quote): Quote => q;
  const flat = ({ src: _src, ...b }: RawBlock, rubric: string, div: RawDiv | null): Block => {
    for (const q of b.quote) if (!quotes.has(q)) quotes.set(q, plain(q));
    return { ...b, quote: b.quote.map((q) => quotes.get(q)!), rubric, div: div?.id ?? null, divKind: div?.kind ?? null, divLabel: div ? labelIn(div) : null };
  };
  for (const r of rubrics) {
    const key = rubricKey(r);
    for (const it of r.items) {
      if (isRawDiv(it)) for (const b of it.blocks) blocks.push(flat(b, key, it));
      else blocks.push(flat(it, key, null));
    }
  }
  return { fm, rubrics: rubrics.map(({ items: _items, src: _src, ...r }) => r), blocks };
}

