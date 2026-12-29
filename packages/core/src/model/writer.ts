// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Writes a `Doc` back to text, the counterpart of openspecs-import `writer.py` (format 1.0,
// sections 2 and 4.8). It walks the model and compares each element with
// what was read (`Source`):
//   - unchanged: its characters as they were;
//   - changed in place: written anew behind its own indentation, quote signs and marker. The elements
//     around it keep their characters, and so do the gaps on both sides. The canonical marker and
//     indentation are for new blocks only: `- ` in the place of `1)`, or four blanks in the place of
//     two, would move or renumber the items around the one that was edited. A heading underlined with
//     `===` is written with `#`;
//   - new: canonical form, `- ` for a bullet, `N. ` for a number (that of the list it joins, with its
//     sign), four blanks per level of a list; beside another item, the indentation of that item;
//   - removed or moved: where two neighbours were not neighbours in the source, the gap between them
//     is canonical: a blank line, none between two items of a list. A moved element keeps its
//     characters as long as they mean the same in its new place (`place`).
// So an edit of one block changes the characters of that block only, and reading what is written
// gives the blocks of the model. For that the writer steps in where a text would be read as
// something else in its place:
//   - text that opens another block (`---`, `- b`, `^b1` alone…): a backslash before its first
//     character, or before the point of a number (`literal.ts`);
//   - a block whose own indentation would put it in the item before it: written without it, and code
//     by indentation with a fence;
//   - what comes after a block that was never closed (a code fence, a comment): closes that first.
// What Markdown cannot say: a blank line within a paragraph is refused (`RangeError`), an item deeper
// than the one before it allows comes as deep as it can, and an item without text takes the block
// that follows in it as its content.
import { splitFrontMatter } from '../frontmatter.ts';
import { writeQuoteHead } from '../notation/callout.ts';
import { writeDivAttrs, type DivAttr } from '../notation/div.ts';
import { openComment } from '../notation/scan.ts';
import {
  blockWas, HTML_BLOCKS, isEmptyCallout, OWN_LINE_ID, readTree, quoteTags, SAME_LINE_ID, stateOf,
  type DocSource, type Path, type Quote, type RawBlock, type Rubric, type Source,
} from './blocks.ts';
import { escaped, literalText, literalTitle, misread, type TextPlace } from './literal.ts';

/** What the writer needs of a part: its attributes in order. */
export interface WritableDiv { kind: 'variant' | 'optional'; id: string; added: boolean; attrs: DivAttr[]; blocks: RawBlock[]; src?: Source; end?: Source }
export interface WritableArticle {
  fm: string;
  rubrics: (Rubric & { items: ({ div: WritableDiv } | { block: RawBlock })[] })[];
  src?: DocSource;
}

/** An open quote or list item of the text being written. */
interface Frame {
  /** What it puts before a line. */
  text: string;
  /** Blanks before its own sign or marker. */
  extra: number;
  quote: Quote | null;
  /** An item: its depth in the model, which may be more than Markdown can say here. */
  depth: number;
  /** An item with the width it had, and with or without text as it had: what stood outside it still does. */
  same: boolean;
}

const blanks = (n: number): string => ' '.repeat(Math.max(0, n));
const trimEnd = (s: string): string => s.replace(/[ \t]+$/, '');
const pathOf = (frames: readonly Frame[]): string => frames.map((f) => f.text).join('');
const listOf = (path: Path | null): string[] => {
  const out: string[] = [];
  for (let p = path; p; p = p.up) out.push(p.text);
  return out.reverse();
};
/** The piece does not start its line: it stands behind the marker of an item, or behind a comment. */
const isInline = (src: Source): boolean => src.gap !== '' ? !src.gap.endsWith('\n') : src.n > 0;

function openingLine(d: Pick<WritableDiv, 'kind' | 'id' | 'added' | 'attrs'>): string {
  return `:::${d.kind}#${d.id}${d.added ? '+' : ''}${writeDivAttrs(d.attrs)}`;
}

/** What closes a block that is not closed: a fence, the sign of a comment; '' when nothing has to. */
function closing(b: RawBlock): string {
  if (b.kind === 'code') {
    const fence = /^(`{3,}|~{3,})/.exec(b.raw)?.[1];
    if (!fence) return '';
    const last = b.raw.split('\n').slice(1).at(-1) ?? '';
    const end = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(last)?.[1];
    return end && end[0] === fence[0] && end.length >= fence.length ? '' : fence;
  }
  if (b.kind === 'math') return b.raw.includes('$$', 2) ? '' : '$$';
  if (b.kind === 'html') {
    const raw = b.raw.trimStart();
    const type = HTML_BLOCKS.findIndex(([opens]) => opens.test(raw));
    const until = HTML_BLOCKS[type]?.[1];
    return !until || until.test(raw.slice(1)) ? '' : [`</${/^<(\w+)/.exec(raw)?.[1] ?? ''}>`, '?>', '>', ']]>'][type]!;
  }
  if (b.kind === 'comment') {
    const raw = b.raw.trimStart();
    return raw.startsWith('%%') || raw.startsWith('<!--') ? openComment(raw)?.close ?? '' : '%%';
  }
  return b.kind === 'para' || b.kind === 'item' || b.kind === 'footnote' ? openComment(b.raw)?.close ?? '' : '';
}

/** What stands before the text of a block on its line; `marker`: that of an item, with the blanks after it. */
const headOf = (b: RawBlock, marker: string): string => {
  if (b.kind === 'item') return `${marker}${b.task === null ? '' : `[${b.task}] `}`;
  return b.kind === 'footnote' ? `[^${b.label}]: ` : b.kind === 'heading' ? `${'#'.repeat(b.level ?? 1)} ` : '';
};

/** Code by indentation as fenced code: beside a list, its indentation would put it in the last item. */
function fenced(raw: string): string {
  const fence = '`'.repeat(Math.max(3, ...[...raw.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return [fence, ...raw.split('\n').map((l) => l.replace(/^(?: {4}| {0,3}\t| {0,3}$)/, '')), fence].join('\n');
}

/** Code that stays code where it is put: fenced code whose own lines would close it early gets a longer fence. */
function closedLast(raw: string): string {
  const lines = raw.split('\n');
  const fence = /^(`{3,}|~{3,})/.exec(lines[0]!)?.[1];
  if (!fence) return lines.map((l) => l.replace(/^ {0,3}\t/, '    ')).join('\n'); // behind a quote sign or an item, a tab is narrower
  const ends = (l: string): string => new RegExp(`^ {0,3}(${fence[0]}{${fence.length},})[ \\t]*$`).exec(l)?.[1] ?? '';
  const longest = Math.max(0, ...lines.slice(1, -1).map((l) => ends(l).length));
  if (!longest) return raw;
  const long = fence[0]!.repeat(longest + 1);
  return [long + lines[0]!.slice(fence.length), ...lines.slice(1, -1), ends(lines.at(-1)!) ? long : lines.at(-1)!].join('\n');
}

/** Whether a table is read as one with nothing above it: its first row may look like an item. */
const isTable = (raw: string): boolean => {
  const first = readTree(raw).rubrics[0]?.items[0];
  return !!first && 'raw' in first && first.kind === 'table';
};
const NOWHERE: TextPlace = { head: '', behind: false, nameless: false, div: false, formula: false };

const isText = (b: RawBlock): boolean => b.kind === 'para' || b.kind === 'item' || b.kind === 'footnote';
const blockAt = (it: { div: WritableDiv } | { block: RawBlock } | undefined): RawBlock | undefined => (it && 'block' in it ? it.block : undefined);

class Writer {
  private out = '';
  /** The piece written last, when what followed it in its source may still follow. */
  private last: { doc: number; n: number } | null = null;
  /** What was written last: an item, an item or callout that what follows goes on in ("open"), text that what is indented goes on in, or another thing. */
  private after: 'item' | 'open' | 'code' | '' = '';
  /** Closes the last block, if it was never closed; `reopened`: an edit took its closing sign, and what followed it is not of it. */
  private closer = '';
  private reopened = false;
  /** An edit made a text of what stood right under or above another one: a blank line keeps them two. */
  private merged = false;
  /** An item got its first text, or an id on its line: what stands on its line, or right under it, would now go on with it. */
  private apart = false;
  /** The block being written is of another kind now, or in an item with another marker, on the line of the marker or comment before it. */
  private joined = false;
  /** The block written last; null after another line. */
  private block: RawBlock | null = null;
  /** A plain quote opens at the block being written. */
  private opened = false;
  private frames: Frame[] = [];
  /** By number of frames around it: the last block or quote there takes an id and has none, so that a line `^b1` would name it; `lost`: only now. */
  private nameless: ('' | 'was' | 'lost')[] = [];
  /** By number of frames around it: the list that a new item there joins. */
  private lists: ({ sign: string; next: number } | undefined)[] = [];
  private inDiv = false;
  private dollars: Map<RawBlock | Rubric, number> | null = null;

  constructor(private readonly a: WritableArticle) {}

  write(): string {
    const text = this.article();
    // rules at the top could now enclose what reads as front matter: a blank line before them
    return !this.a.fm && !this.a.src?.head && splitFrontMatter(text).fm ? `\n${text}` : text;
  }

  private article(): string {
    const { a } = this;
    const { src } = a;
    const head = src && a.fm === src.fm ? src.head : a.fm ? `---\n${a.fm}\n---` : null;
    this.out = head ?? '';
    if (src && (src.head !== null) === (head !== null)) this.last = { doc: src.doc, n: -1 };
    for (const r of a.rubrics) {
      if (r.level) this.edge(r.src, stateOf.rubric(r), () => rubricLine(r), r);
      for (const [k, it] of r.items.entries()) {
        if ('block' in it) this.writeBlock(it.block, blockAt(r.items[k + 1]));
        else {
          this.edge(it.div.src, stateOf.div(it.div), () => openingLine(it.div));
          this.inDiv = true;
          for (const [i, b] of it.div.blocks.entries()) this.writeBlock(b, it.div.blocks[i + 1]);
          this.edge(it.div.end, '', () => ':::');
          this.inDiv = false;
        }
      }
    }
    this.close(0);
    if (src && this.last?.doc === src.doc && this.last.n === src.count - 1) return this.out + src.tail;
    return this.out ? `${this.out}\n` : '';
  }

  // ---------------------------------------------------------------- pieces

  /** Whether the piece comes right after the last one, as in its source. */
  private follows(src: Source | undefined): src is Source {
    return !!src && this.last?.doc === src.doc && this.last.n + 1 === src.n
      && !(isInline(src) && (this.apart || (!!this.block && this.block.kind !== 'comment' && this.block.kind !== 'item')));
  }

  /** What closes the last block: a comment behind its text, another one on a line of its own. */
  private sign(): string {
    const comment = /(?:%%|-->)$/.exec(this.closer)?.[0];
    return comment ? (comment === '%%' && this.out.endsWith('%') ? ' ' : '') + comment : this.closer && `\n${this.closer}`;
  }

  /** `gap`: what a blank line before the piece starts with, or null for none, when it has a new neighbour. */
  private emit(text: string, src: Source | undefined, gap: string | null, after: Writer['after'] = '', closer = '', reopened = false): void {
    const blank = gap === null ? '\n' : `\n${trimEnd(gap)}\n`;
    if (this.follows(src)) {
      if (this.reopened && this.closer) this.out += this.sign();
      const tight = this.merged ? !/\n[ \t>]*\n/.test(src.gap) : this.apart ? src.gap === '\n' && gap !== null : this.after === 'open' && this.frames.at(-1)?.quote === null && this.block?.task == null && /\n[ \t>]*\n/.test(src.gap);
      this.out += tight ? blank : this.joined ? (/[ \t]$/.test(this.out) ? '' : ' ') : src.gap;
    } else if (this.out) this.out += this.sign() + blank;
    else if (text.startsWith('---')) this.out += '\n'; // on the first line it could open the front matter
    this.out += text;
    this.last = src ?? null;
    this.after = after;
    this.closer = closer;
    this.reopened = reopened;
    this.merged = false;
    this.joined = false;
    this.apart = false;
    this.block = null;
  }

  /**
   * The blanks before a piece beyond its containers when its own indentation still holds here, else
   * null. `beside`: the list item before it at the same depth.
   */
  private place(src: Source | undefined, beside: Frame | null, own = 0): number | null {
    if (!src || (isInline(src) && !this.follows(src))) return null;
    const path = this.frames.map((f) => f.text);
    const was = listOf(src.path);
    let extra = src.extra + own;
    if (was.length !== path.length) return null;
    let k = path.length;
    while (k && !path[k - 1]!.trim() && !was[k - 1]!.trim()) k -= 1;
    const width = (list: string[]): number => list.slice(k).join('').length;
    if (width(was) !== width(path) || was.slice(k).some((t, i) => t !== path[k + i])) extra += width(was) - width(path);
    if (was.slice(0, k).some((t, i) => t !== path[i])) return null;
    if (extra !== src.extra + own && (extra < 0 || extra > 3)) return null;
    // it would be read as a part of that item
    if (beside && extra >= beside.text.length && !(beside.same && this.follows(src))) return null;
    return extra - own;
  }

  /** The same for a piece in canonical form. */
  private indent(beside: Frame | null): number {
    if (beside) return Math.min(beside.extra, 3);
    if (this.after === 'open') return 0;
    const items = this.frames.slice(this.frames.findLastIndex((f) => f.quote) + 1);
    const missing = 4 * items.length - pathOf(items).length;
    return missing > 0 && missing <= 3 ? missing : 0;
  }

  // ---------------------------------------------------------------- quotes and items

  /** Leaves the containers beyond the first `n`; the id of a quote stands under it. */
  private close(n: number): void {
    while (this.frames.length > n) {
      const { quote } = this.frames.pop()!;
      if (!quote) {
        if (this.after === 'open') this.after = 'item';
        continue;
      }
      if (quote.id !== null) {
        const path = pathOf(this.frames);
        const kept = quote.end?.was === stateOf.id(quote.id) && this.place(quote.end, null) !== null;
        this.emit(kept ? quote.end!.lead + quote.end!.rest : `${path}^${quote.id}`, quote.end, path);
      }
      this.after = '';
    }
    this.lists.length = Math.min(this.lists.length, n + 1);
    this.nameless.length = Math.min(this.nameless.length, n + 1);
  }

  /** Closes and opens containers up to those of the block: the item beside it (`outer`: beside its quotes), and what a blank line before it starts with. */
  private enter(b: RawBlock): { beside: Frame | null; outer: Frame | null; gap: string } {
    let quotes = 0;
    let n = 0;
    for (const f of this.frames) {
      if (f.quote ? b.quote[quotes] !== f.quote : f.depth >= b.depth) break;
      if (f.quote) quotes += 1;
      n += 1;
    }
    let beside = this.frames[n]?.quote === null ? this.frames[n]! : null;
    const outer = beside;
    this.close(n);
    const gap = pathOf(this.frames);
    if (b.quote.length > quotes) this.lists.length = Math.min(this.lists.length, n);
    this.opened = b.quote.length > quotes && b.quote.at(-1)!.kind === null;
    for (const q of b.quote.slice(quotes)) {
      const { src } = q;
      const extra = src ? this.place(src, beside) : null;
      const path = pathOf(this.frames);
      if (q.kind !== null) {
        if (extra === null) this.last = null;
        const text = extra === null ? `${path}> ${writeQuoteHead(q)}` : src!.lead + (src!.was === stateOf.quote(q) ? src!.rest : `> ${writeQuoteHead(q)}`);
        this.emit(text, src, this.after === 'open' ? null : gap, 'open');
      }
      const was = q.kind === null ? listOf(b.src?.path ?? null)[this.frames.length] : undefined;
      const text = was?.endsWith('> ') && !(beside && was.length - 2 >= beside.text.length && !(beside.same && this.follows(b.src))) ? was : `${blanks(extra ?? 0)}> `;
      this.nameless[this.frames.length] = q.id !== null ? '' : q.tag && !q.end ? 'was' : 'lost';
      this.frames.push({ text, extra: text.length - 2, quote: q, depth: 0, same: false });
      beside = null;
    }
    return { beside, outer, gap };
  }

  // ---------------------------------------------------------------- elements

  /** A line at the top of the article: a rubric heading, the opening or closing line of a part. */
  private edge(src: Source | undefined, was: string, text: () => string, r?: Rubric): void {
    const beside = this.frames[0]?.quote === null ? this.frames[0] : null;
    this.close(0);
    // the first line of an underlined heading is read as text first
    const bare = !!r && !!src?.rest.includes('\n') && (!this.follows(src)
      || misread({ kind: 'para', raw: src.rest, id: null, task: null }, { ...NOWHERE, nameless: this.nameless[0] === 'lost', formula: this.formulaAfter(r) }));
    const extra = src?.was === was && !bare ? this.place(src, beside) : null;
    this.emit(extra !== null && (extra <= 3 || this.follows(src)) ? src!.lead + src!.rest : text(), src, '');
    this.lists = [];
    this.nameless = [];
  }

  private writeBlock(b: RawBlock, next?: RawBlock): void {
    const { src } = b;
    const was = src && readWas(src);
    const here = !was || (was.depth === b.depth && src!.quotes === quoteTags(b.quote));
    // among other quotes or items: a new neighbour on both sides; `#` needs a line of its own
    const sharp = b.kind === 'heading' && !!src && isInline(src) && this.block?.kind === 'comment' && src.was !== blockWas(b);
    if (!here || sharp || this.hollow(b, next) || this.heads(b)) this.last = null;
    const { beside, outer, gap } = this.enter(b);
    if (isEmptyCallout(b)) return;
    // these start on a line of their own, not behind a marker
    if (src && isInline(src) && readWas(src).kind !== b.kind && ['table', 'comment', 'embed', 'figure', 'footnote', 'linkdef'].includes(b.kind)) this.last = null;
    const follows = this.follows(src);
    const indented = b.kind === 'code' && /^[ \t]/.test(b.raw);
    const raw = indented && (beside || this.after === 'code' || this.frames.some((f) => !f.quote)) && (this.apart || !follows) ? fenced(b.raw) : b.raw;
    const inline = !!src && isInline(src);
    /** On the line of a marker that is another one now: its text starts elsewhere. */
    const marked = inline && follows && this.frames.findLast((f) => !f.quote)?.same === false;
    for (const f of this.frames) f.same = f.quote === null && (inline || (follows && f.same));

    const own = src ? /^[ \t]*/.exec(src.rest)![0].replace(/\t/g, '    ').length : 0;
    let extra = this.place(src, beside, own);
    // on a line of its own now, at the same place
    const down = inline && extra === null && !beside && listOf(src!.path).join() === this.frames.map((f) => f.text).join();
    if (down) extra = src!.extra;
    if (extra !== null && !follows && src!.extra + own > 3 && b.kind !== 'code') extra = null; // code, after a blank line
    if (b.src && this.opened && !follows && outer && /^[ \t]*/.exec(b.src.lead.slice(gap.length))![0].length >= outer.text.length) extra = null; // the quote, in the item
    const kept = extra !== null && !marked && was!.kind === b.kind && was!.marker === b.marker;
    const same = kept && !down && raw === b.raw && src!.was === blockWas(b) && here && !(b.kind === 'heading' && !follows && src!.rest.includes('\n'));

    const place: TextPlace = {
      head: '', nameless: !!this.nameless[this.frames.length], div: this.inDiv && !this.frames.length, formula: this.formulaAfter(b),
      behind: follows && inline && this.block?.kind === 'comment',
    };
    const marker = b.kind !== 'item' ? '' : kept ? b.marker! : this.marker(b);
    const indent = kept ? extra! : this.indent(beside);
    let text: string;
    let width = 0;
    if (same && ((follows && !misread(b.kind === 'heading' ? { ...b, raw: src!.rest } : b, { ...place, nameless: this.nameless[this.frames.length] === 'lost' })) || this.asRead(b, marker, place))) {
      text = src!.lead + src!.rest;
      width = src!.width - src!.extra + extra!;
    } else {
      this.joined = !kept && inline && follows;
      ({ text, width } = this.text(b, raw, src, kept && !down ? was! : null, indent, marker, !!beside, place));
    }
    if (this.opened && b.kind === 'para' && /^\[![A-Za-z][A-Za-z0-9_-]*\][+-]?(?:[ \t\n]|$)/.test(b.raw) && !(same && follows)) {
      text = `${trimEnd(pathOf(this.frames))}\n${text}`; // on the first line of a quote it would be a callout
    }
    this.merged = !!this.block && isText(this.block) && !!this.block.raw && (becameText(this.block) || (!!b.src && readWas(b.src).kind !== b.kind) || (b.kind === 'para' && b.quote.every((q, k) => this.block!.quote[k] === q)));
    const starts = beside !== null || (!!b.raw && /^(?:[-*+]|0*1[.)])/.test(b.marker ?? '-'));
    const filled = this.after === 'open' && this.frames.at(-1)?.quote === null; // it is the first in an item
    // under a title or a marker nothing comes between, but for code by indentation, and what is no text under a task box
    const apart = (indented && raw === b.raw) || (filled && b.kind !== 'para' && this.block?.task != null);
    const tight = (this.after === 'open' && !apart) || (this.after === 'item' && b.kind === 'item' && starts);
    // an own line with the id closes it already
    const close = isText(b) ? openComment(b.kind === 'footnote' ? text.slice(text.indexOf(']:') + 2) : text)?.close : b.id === null || !OWN_LINE_ID.has(b.kind) ? closing({ ...b, raw }) : '';
    const after = b.kind === 'footnote' || (raw === b.raw && indented) ? 'code'
      : b.kind !== 'item' ? (b.kind === 'para' && filled ? 'item' : '') : !b.raw && b.id === null ? 'open' : 'item';
    this.emit(text, src, tight ? null : this.after === 'open' ? pathOf(this.frames) : gap, after, close && pathOf(this.frames) + close, !same);
    this.block = b;
    // elsewhere now, or without the id that ended it: what followed has a new neighbour too
    if (down || !here || (src && extra === null) || (was && was.id !== null && b.id === null && OWN_LINE_ID.has(b.kind))) this.last = null;
    this.nameless.length = Math.min(this.nameless.length, this.frames.length + 1);
    this.nameless[this.frames.length] = b.id !== null || !OWN_LINE_ID.has(b.kind) ? '' : was && was.id === null && was.kind === b.kind ? 'was' : 'lost';
    if (b.kind !== 'item') {
      this.lists.length = Math.min(this.lists.length, this.frames.length);
      return;
    }
    if (src && !was!.raw && (b.raw || (b.id !== null && was!.id === null))) this.apart = true;
    const sign = marker.at(-1)!;
    const list = this.lists[this.frames.length];
    this.lists.length = Math.min(this.lists.length, this.frames.length + 1);
    this.lists[this.frames.length] = { sign, next: (list?.sign === sign ? list.next : Number.parseInt(marker, 10) || 0) + 1 };
    this.frames.push({
      text: blanks(width), quote: null, depth: b.depth, extra: indent,
      same: kept && width === src!.width && !b.raw === !was!.raw,
    });
  }

  /** Whether an item lost what stood on its line: right under a paragraph it would be text of that, or underline it. */
  private hollow(b: RawBlock, next: RawBlock | undefined): boolean {
    const above = this.block;
    return b.kind === 'item' && !b.raw && b.id === null && b.task === null && !!b.src && !/\n[ \t>]*\n/.test(b.src.gap)
      && !!above && (above.kind === 'para' || above.kind === 'footnote' ? above.depth === b.depth : above.kind === 'item' && (!!above.raw || above.task !== null) && above.depth + 1 === b.depth) && quoteTags(above.quote) === quoteTags(b.quote)
      && !(next?.src && next.src.doc === b.src.doc && next.src.n === b.src.n + 1 && isInline(next.src));
  }

  /** Whether the text above, once edited, would head the table right under it. */
  private heads(b: RawBlock): boolean {
    const above = this.block;
    if (b.kind !== 'table' || !b.src || !above || !isText(above) || /\n[ \t>]*\n/.test(b.src.gap) || above.src?.was === blockWas(above)) return false;
    const line = this.out.slice(this.out.lastIndexOf('\n') + 1).replace(/^[ \t>]+/, '');
    return !readTree(`${line}\n${b.raw}`).rubrics[0]?.items.some((it) => 'raw' in it && it.raw === b.raw);
  }

  /** Whether the text of a block needs no backslash where it stands. */
  private asRead(b: RawBlock, marker: string, place: TextPlace): boolean {
    if (isText(b) && b.src && this.inDiv && /\n {0,3}:::[ \t]*(?:\n|$)/.test(b.src.rest)) return false; // it would close the part
    if (b.kind === 'heading') return !b.src?.rest.includes('\n') && literalTitle(b.raw) === b.raw;
    if (b.kind === 'table') return !misread({ ...b, raw: b.raw.split('\n')[0]!, id: null }, place) && isTable(b.raw);
    if (b.kind === 'comment') return /^\s*(?:%%|<!--)/.test(b.raw); // else it opens in the block before
    if (!isText(b)) return true;
    return !!openComment(b.raw) && b.id === null ? true : literalText(b, { ...place, head: headOf(b, `${marker} `) }) === b.raw;
  }

  /** The text of an edited, moved or new block with its indentation, and for an item the columns up to its text. */
  private text(
    b: RawBlock, raw: string, src: Source | undefined, was: Was | null, extra: number, marker: string, beside: boolean, place: TextPlace,
  ): { text: string; width: number } {
    const path = pathOf(this.frames);
    const own = ['table', 'html', 'comment'].includes(b.kind); // its text holds the blanks before it
    const lead = was && !(b.kind === 'heading' && src!.extra > 3) ? src!.lead : this.joined ? pathOf(this.frames.slice(this.frames.findLastIndex((f) => !f.quote) + 1)) : path + blanks(own || /^[ \t]/.test(raw) || extra > 3 ? 0 : extra);
    const formed = !!was && was.task === b.task && was.label === b.label && was.level === b.level && was.raw === raw
      && !(b.kind === 'heading' && src!.rest.includes('\n')) && this.asRead(b, marker, place);
    const width = b.kind !== 'item' ? 0 : was ? src!.width : extra + marker.length + 1;
    let body: string;
    if (formed) body = src!.rest.slice(0, src!.body); // only the id differs
    else {
      const head = headOf(b, marker + blanks(was ? width - src!.extra - marker.length : 1));
      let lines = b.kind === 'code' ? closedLast(raw) : raw;
      if (isText(b)) lines = literalText(b, { ...place, head });
      else if (b.kind === 'heading') lines = literalTitle(raw);
      else if (!this.asRead(b, marker, place)) lines = b.kind === 'table' ? escaped(raw.trimStart()) : `%%\n${raw}`;
      else if (own && !was && (beside || /^(?: {4}| {0,3}\t)/.test(raw))) { // its own blanks would put it in the item, or make it code
        lines = raw.replace(/^[ \t]+/, '');
        if (b.kind === 'table' && !isTable(lines)) lines = escaped(lines);
      }
      const under = path + blanks(b.kind === 'item' ? width : b.kind === 'footnote' ? extra + 4 : own ? 0 : lead.length - path.length);
      body = (head + lines).split('\n').map((l, i) => (i ? (l ? under + l : trimEnd(under)) : l)).join('\n');
      if (b.kind === 'item' && !b.raw && b.task === null) body = trimEnd(body);
    }
    let text = lead + body;
    if (b.id !== null && SAME_LINE_ID.has(b.kind)) text = `${trimEnd(text)}${openComment(body)?.close ?? ''} ^${b.id}`;
    else if (b.id !== null && OWN_LINE_ID.has(b.kind)) {
      const close = closing({ ...b, raw });
      const under = path + blanks(lead.length - path.length);
      text += `${close && `\n${under}${close}`}\n${trimEnd(path)}\n${under}^${b.id}`;
    }
    return { text, width };
  }

  /** Whether a later text holds a `$$`: it would close a formula that this block opens. */
  private formulaAfter(b: RawBlock | Rubric): boolean {
    if (!('title' in b ? b.title : b.raw).includes('$$')) return false;
    this.dollars ??= new Map(this.a.rubrics.flatMap((r) => [r, ...r.items.flatMap((it) => ('block' in it ? [it.block] : it.div.blocks))])
      .filter((x) => ('title' in x ? x.title : x.raw).includes('$$')).map((x, i) => [x, i]));
    return this.dollars.get(b)! < this.dollars.size - 1;
  }

  /** The marker of a new item: a number goes on in the list it joins, with the sign of that list. */
  private marker(b: RawBlock): string {
    if (b.marker === null || !/\d/.test(b.marker)) return '-';
    if (b.exact) return b.marker;
    const list = this.lists[this.frames.length];
    if (list && /[.)]/.test(list.sign)) return `${list.next}${list.sign}`;
    return `${b.number ?? Number.parseInt(b.marker, 10)}.`;
  }
}

interface Was { id: string | null; kind: string; raw: string; depth: number; marker: string | null; task: string | null; level: number | null; label: string | null }
/** Whether an edit made a text of another block (a figure, code). */
const becameText = (b: RawBlock): boolean => !!b.src && !isText({ ...b, kind: readWas(b.src).kind as RawBlock['kind'] });
/** The fields of a block as read. */
function readWas(src: Source): Was {
  const [kind, raw, depth, marker, task, level, label] = JSON.parse(src.was.slice(src.was.indexOf(']') + 1)) as [string, string, number, string | null, string | null, number | null, string | null];
  const [id] = JSON.parse(src.was.slice(0, src.was.indexOf(']') + 1)) as [string | null];
  return { id, kind, raw, depth, marker, task, level, label };
}

function rubricLine(r: Rubric): string {
  const attrs = r.key === null ? '' : `{#${r.key}${r.classes.map((c) => ` .${c}`).join('')}}`;
  return ['#'.repeat(r.level), r.key === null ? literalTitle(r.title, true) : r.title.replaceAll('\n', ' '), attrs, r.id === null ? '' : `^${r.id}`].filter(Boolean).join(' ');
}

export const writeArticle = (a: WritableArticle): string => new Writer(a).write();
