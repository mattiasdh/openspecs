// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The text of a block to runs, in one pass: what an article prints for it (format 1.0,
// section 5). Read order: escapes, code spans, comments, the notation of clauses, then links, tags,
// formulas and emphasis as CommonMark, GFM and Obsidian read them. What a construct prints is told
// by the caller; emphasis, a link or a script around it applies to it.
//
// Written by hand, like the Python reader: both must cut any text the same way. Time grows linearly
// with the text: brackets are paired once, and a sign that is looked for in vain is not looked for again.
import { characterEntities } from 'character-entities';
import { NotationError, findClose, findLinkEnd } from '../notation/notation.ts';
import { parseConstruct, parseLink, type Construct } from '../notation/constructs.ts';
import { codeSpanEnd, commentClose, commentEnd, constructAt, constructEnd, isEscape, ticksAt } from '../notation/scan.ts';
import { pairTags, tagAt, valueRuns, type ScriptKind, type Scripts, type ScriptTag } from '../notation/script.ts';
import type { Run } from './types.ts';

/**
 * What Python holds for a space (`str.isspace`, `\s`), as the inside of a character class.
 * JavaScript's `\s` differs: it has U+FEFF, and lacks U+0085 and U+001C to U+001F.
 */
const SPACE = '\\t-\\r\\x1c- \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const IS_SPACE = new RegExp(`[${SPACE}]`);
const LEADING = new RegExp(`^[${SPACE}]+`);
/** Python `rstrip`. A loop: a `[…]+$` expression takes quadratic time on a long run of spaces. */
function pyTrimEnd(s: string): string {
  let end = s.length;
  while (end > 0 && IS_SPACE.test(s[end - 1]!)) end -= 1;
  return s.slice(0, end);
}
/** Python `strip`. */
export const pyTrim = (s: string): string => pyTrimEnd(s.replace(LEADING, ''));

/** What cannot be printed within text and stands there as typed. */
export type InlineGap = 'embed' | 'image' | 'math' | 'html';

export interface InlineOptions {
  /** What a construct prints; null: braces are text, as in a title. */
  construct: ((c: Construct) => Run[]) | null;
  /** The address of the link definition `[label]:`, undefined when there is none. */
  definition?: (label: string) => string | undefined;
  hasFootnote?: (label: string) => boolean;
  /** `source`: as typed. */
  gap?: (kind: InlineGap, source: string) => void;
}

/** What a `[[note#heading|text]]` shows: its text, else the note, then its heading, as Obsidian does. */
export function linkText(target: string): string {
  const [name, ...text] = target.split('|');
  return (text.join('|') || name!.replace(LINK_BLOCK, '').split('#').filter(Boolean).join(' > ') || name!).replaceAll('\n', ' ');
}

/** One name for the spellings of a link label. */
export const linkLabel = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();

export const plainRun = (text: string, style: Partial<Run> = {}): Run => ({ text, bold: false, italic: false, script: '', address: '', ...style });
/** A value of the notation: literal text, its sub- and superscripts kept. */
export const valueText = (s: string): Run[] => valueRuns(s).map((r) => plainRun(r.text, { script: r.kind }));

// ------------------------------------------------------------------ links

const WEB = new RegExp(`^(?:https?://|mailto:)[^${SPACE}<>|]`, 'i');
const isWeb = (a: string): boolean => WEB.test(a) && !IS_SPACE.test(a);
const BARE = /https?:\/\//iy;
/** What an address goes on with, up to a construct, a comment or an entity. */
const IN_BARE = new RegExp(`(?:\\\\[^${SPACE}]|(?!%%|\\{(?:choice|fill|prop|ref|measure)#)[^${SPACE}<>|\\\\*&])*`, 'y');
const LAST_ENTITY = /(?:^|[^\\])(&#?[A-Za-z0-9]{1,32};)$/;
export const AUTOLINK = /<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/y;
export const MAIL = /<([\w.!#$%&'*+/=?^`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)>/y;
const LINK_TITLE = /[ \t]*\n?[ \t]*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\))/sy;
/** The id of a block at the end of the target of a link, in the form of today and of before. */
const LINK_BLOCK = /#\^[A-Za-z0-9-]+$|\^b\d+$/;
export const IMAGE_FILE = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i;

/** What `re`, a sticky expression, finds at `i`. */
export function at(re: RegExp, s: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(s);
}

/** The bare address at `i` as typed, or '': up to a blank, also one written as an entity, without what `trimAddress` takes off. */
export function bareAddress(s: string, i: number): string {
  if (/[\p{L}\p{N}]$/u.test(s.slice(Math.max(0, i - 2), i))) return '';
  const start = at(BARE, s, i);
  if (!start) return '';
  let k = i + start[0].length;
  k += at(IN_BARE, s, k)![0].length;
  while (s[k] === '&') {
    const entity = entityAt(s, k);
    if (entity && IS_SPACE.test(entity.text)) break;
    k += 1 + at(IN_BARE, s, k + 1)![0].length;
  }
  return trimAddress(s.slice(i, k));
}

/** A bare address without the punctuation, entities and signs that end the sentence or the emphasis; a bracket opened in it stays. */
function trimAddress(raw: string): string {
  const left = { ')': 0, ']': 0 };
  for (const c of raw) {
    if (c === ')' || c === ']') left[c] += 1;
    else if (c === '(') left[')'] -= 1;
    else if (c === '[') left[']'] -= 1;
  }
  let end = raw.length;
  for (; end > 0; end -= 1) {
    const entity = raw[end - 1] === ';' ? LAST_ENTITY.exec(raw.slice(Math.max(0, end - 35), end)) : null;
    if (entity) {
      end -= entity[1]!.length - 1;
      continue;
    }
    const c = raw[end - 1]!;
    if (c === ')' || c === ']') {
      if (left[c] <= 0) break;
      left[c] -= 1;
    } else if (raw.startsWith('==', end - 2) || raw.startsWith('~~', end - 2)) end -= 1;
    else if (!'.,;:!?\'"»”’}\\'.includes(c)) break;
  }
  return raw.slice(0, end);
}

/** The address between the brackets that open at `i`, and the offset after them; null when it is none. */
export function destination(s: string, i: number): { address: string; end: number } | null {
  let k = i + 1;
  const blanks = (): void => { while (/[ \t\n]/.test(s[k] ?? '')) k += 1; };
  blanks();
  const from = k;
  let address: string;
  if (s[k] === '<') {
    while (k < s.length && s[k] !== '>' && s[k] !== '\n') k += s[k] === '\\' ? 2 : 1;
    if (s[k] !== '>') return null;
    k += 1;
    address = s.slice(from + 1, k - 1);
  } else {
    let depth = 0;
    for (; k < s.length && !IS_SPACE.test(s[k]!); k += 1) {
      if (s[k] === '\\') k += 1;
      else if (s[k] === '(' && (depth += 1) > 32) return null;
      else if (s[k] === ')' && (depth -= 1) < 0) break;
    }
    address = s.slice(from, k);
  }
  const title = /[ \t\n]/.test(s[k] ?? '') ? at(LINK_TITLE, s, k) : null;
  if (title) k += title[0].length;
  blanks();
  return s[k] === ')' ? { address: plainAddress(address), end: k + 1 } : null;
}

/** The offset of the bracket that closes each `[`; what is escaped, code, a comment or a construct holds none. */
export function brackets(s: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < s.length;) {
    if (s[i] === '\\') i += 2;
    else if (s[i] === '`') i = Math.max(codeSpanEnd(s, i), i + ticksAt(s, i));
    else if (s[i] === '{' && constructAt(s, i)) i = Math.max(constructEnd(s, i), i + 1);
    else if (commentClose(s, i)) {
      const end = commentEnd(s, i, commentClose(s, i)!);
      i = end < 0 ? s.length : end;
    } else {
      if (s[i] === '[') open.push(i);
      if (s[i] === ']' && open.length) pairs.set(open.pop()!, i);
      i += 1;
    }
  }
  return pairs;
}

// ------------------------------------------------------------------ tags, entities

export const HTML_TAG = /<(?:([A-Za-z][A-Za-z0-9-]*)(?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?|\/([A-Za-z][A-Za-z0-9-]*)\s*)>/y;
/** Tags that leave no trace; those with a style give it to their text. */
const DROPPED: Record<string, 'bold' | 'italic' | ''> = {
  b: 'bold', strong: 'bold', i: 'italic', em: 'italic', u: '', mark: '', s: '', del: '', kbd: '', span: '',
};
const ENTITY = /&(?:#[xX]([0-9a-fA-F]{1,6})|#(\d{1,7})|([A-Za-z][A-Za-z0-9]{1,31}));/y;

/** The characters of the entity at `i`, or null. */
export function entityAt(s: string, i: number): { text: string; end: number } | null {
  const m = at(ENTITY, s, i);
  if (!m) return null;
  const [all, hex, dec, name] = m;
  const end = i + all.length;
  if (name) return Object.hasOwn(characterEntities, name) ? { text: characterEntities[name]!, end } : null;
  const n = hex ? parseInt(hex, 16) : Number(dec);
  return { text: !n || n > 0x10ffff || (n >= 0xd800 && n < 0xe000) ? '\ufffd' : String.fromCodePoint(n), end };
}

/** An address as written: its escapes and entities resolved. */
export const plainAddress = (s: string): string =>
  s.replace(/\\([!-/:-@[-`{-~])|&#?\w{1,32};/g, (all, c: string | undefined) => c ?? entityAt(all, 0)?.text ?? all);

// ------------------------------------------------------------------ emphasis

/** A row of `*` or `_`, or a pair `~~` or `==`: what is left of it, and how many each match took. */
export interface Delimiter { char: string; count: number; size: number; canOpen: boolean; canClose: boolean; opens: number[]; closes: number[] }
/** `on`: a tag that has its partner. */
interface StyleTag { style: 'bold' | 'italic'; closes: boolean; on: boolean }
interface Script { script: ScriptKind; closes: boolean; on: boolean; source: string }
type Item = Run[] | Delimiter | StyleTag | Script;
export const isDelimiter = (i: object): i is Delimiter => 'char' in i;

const before = (s: string, i: number): string => {
  const c = s[i - 1] ?? ' ';
  return /[\uDC00-\uDFFF]/.test(c) ? s.slice(i - 2, i) : c;
};
const after = (s: string, i: number): string => (i < s.length ? String.fromCodePoint(s.codePointAt(i)!) : ' ');
/** U+FEFF is a character, though `\s` has it. */
const BLANK = /[^\S\uFEFF]/;
const PUNCTUATION = /[\p{P}\p{S}]/u;

/** The row of `char` from `i` to `end`, by the flanking rules of CommonMark. */
export function delimiter(s: string, i: number, end: number): Delimiter {
  const [a, b] = [before(s, i), after(s, end)];
  const [blankA, blankB] = [BLANK.test(a), BLANK.test(b)];
  const [pointA, pointB] = [PUNCTUATION.test(a), PUNCTUATION.test(b)];
  const left = !blankB && (!pointB || blankA || pointA);
  const right = !blankA && (!pointA || blankB || pointB);
  const char = s[i]!;
  return {
    char, count: end - i, size: end - i, opens: [], closes: [],
    canOpen: left && (char !== '_' || !right || pointA), canClose: right && (char !== '_' || !left || pointB),
  };
}

/** Pairs the rows, each closing one with the nearest that can open it. */
export function matchDelimiters(items: readonly object[]): void {
  const open: Delimiter[] = [];
  /** Below this place in `open` nothing opens for a closing row of this sort: it was looked for. */
  const bottom = new Map<string, number>();
  for (const d of items) {
    if (!isDelimiter(d)) continue;
    const sort = `${d.char}${d.canOpen}${d.size % 3}`;
    while (d.canClose && d.count > 0) {
      let o = open.length - 1;
      const floor = Math.min(bottom.get(sort) ?? 0, open.length);
      for (; o >= floor; o -= 1) {
        const x = open[o]!;
        if (x.char === d.char && !((x.canClose || d.canOpen) && (x.size + d.size) % 3 === 0 && (x.size % 3 || d.size % 3) && '*_'.includes(d.char))) break;
      }
      if (o < floor) {
        bottom.set(sort, open.length);
        break;
      }
      const x = open[o]!;
      const use = x.count >= 2 && d.count >= 2 ? 2 : 1;
      x.count -= use;
      x.opens.push(use);
      d.count -= use;
      d.closes.push(use);
      open.length = x.count ? o + 1 : o; // rows inside the pair can no longer match
      for (const [k, n] of bottom) if (n > open.length) bottom.set(k, open.length);
    }
    if (d.canOpen && d.count > 0) open.push(d);
  }
}

/** The end of the formula that opens at `i`, `$…$` without blanks inside its signs or `$$…$$`, or -1; a construct is never part of one. */
export function formulaEnd(s: string, i: number): number {
  const sign = s[i + 1] === '$' ? '$$' : '$';
  const from = i + sign.length;
  if (sign === '$' && /^\s?$/.test(s[from] ?? '')) return -1;
  for (let k = from; k < s.length; k += 1) {
    if (s[k] === '\\') k += 1;
    else if (s[k] === '{' && constructAt(s, k)) return -1;
    else if (s.startsWith(sign, k)) return k > from && (sign === '$$' || (!/\s/.test(s[k - 1]!) && !/\d/.test(s[k + 1] ?? ''))) ? k + sign.length : -1;
  }
  return -1;
}

// ------------------------------------------------------------------ reading

function read(s: string, o: InlineOptions, links: boolean): Run[] {
  const items: Item[] = [];
  const flat = s.replaceAll('\n', ' '); // same offsets: some scanners stop at a line end
  const pairs = s.includes('[') ? brackets(s) : new Map<number, number>();
  /** The text read since the last item: the lines that are ended, and this one. */
  let lines = '';
  let buf = '';
  const push = (item: Item): void => {
    if (lines || buf) items.push([plainRun(lines + buf)]);
    lines = '';
    buf = '';
    items.push(item);
  };
  /** The offset of `sign` from `i` on, or -1; a sign that is not there is looked for once. */
  const absent = new Set<string>();
  const next = (sign: string, i: number): number => {
    const k = absent.has(sign) ? -1 : s.indexOf(sign, i);
    if (k < 0) absent.add(sign);
    return k;
  };
  const scripts: Scripts = { spans: [], open: [] };
  let tags: ScriptTag[] = [];
  const cut = (): void => {
    pairTags(tags, scripts);
    tags = [];
  };
  const styled: { tag: StyleTag; name: string }[] = [];
  let i = 0;
  /** As typed, up to `end`, and said to be missing. */
  const typed = (kind: InlineGap, end: number): void => {
    o.gap?.(kind, s.slice(i, end));
    buf += s.slice(i, end);
    i = end;
  };
  const link = (runs: Run[], address: string | undefined): void =>
    push(address !== undefined && isWeb(address) ? runs.map((r) => ({ ...r, address })) : runs);

  /** `[[note]]`, `[text](address)`, `[text][label]`, `[^1]`, `![…]…`: true when one was read. */
  const bracket = (): boolean => {
    const image = s[i] === '!';
    const from = image ? i + 1 : i;
    if (s.startsWith('[[', from)) {
      const end = flat.startsWith('[[]]', from) ? -1 : next(']]', from) < 0 ? -1 : findLinkEnd(flat, from);
      if (end >= 0) {
        const { target } = parseLink(s.slice(from, end));
        if (image) typed(IMAGE_FILE.test(target.split('|')[0]!.trim()) ? 'image' : 'embed', end);
        else {
          push([plainRun(linkText(target))]);
          i = end;
        }
        return true;
      }
    }
    const close = pairs.get(from);
    if (close === undefined) return false;
    const label = s.slice(from + 1, close);
    if (!image && label[0] === '^' && o.hasFootnote?.(label.slice(1))) {
      push([plainRun(label.slice(1), { script: 'sup' })]);
      i = close + 1;
      return true;
    }
    if (!label) return false;
    let found = s[close + 1] === '(' ? destination(s, close + 1) : null;
    if (!found && o.definition) {
      const second = s[close + 1] === '[' ? pairs.get(close + 1) : undefined;
      const named = second === undefined ? undefined : o.definition(linkLabel(s.slice(close + 2, second) || label));
      const address = named ?? o.definition(linkLabel(label));
      if (address !== undefined) found = { address, end: named === undefined ? close + 1 : second! + 1 };
    }
    if (!found || (!image && !links)) return false;
    if (image) typed('image', found.end);
    else {
      link(read(label, o, false), found.address);
      i = found.end;
    }
    return true;
  };

  /** `<address>`, a tag or another form of HTML: true when one was read. */
  const angle = (): boolean => {
    const auto = at(AUTOLINK, s, i) ?? at(MAIL, s, i);
    if (auto) {
      const address = plainAddress(auto[1]!);
      link([plainRun(address)], address.includes(':') ? address : `mailto:${address}`);
      i += auto[0].length;
      return true;
    }
    const script = tagAt(s, i);
    if (script) {
      push({ script: script.kind, closes: script.closes, on: false, source: s.slice(i, script.end) });
      tags.push({ ...script, at: items.length - 1 });
      i = script.end;
      return true;
    }
    const m = at(HTML_TAG, s, i);
    if (!m) {
      const sign = s.startsWith('<?', i) ? '?>' : s.startsWith('<![CDATA[', i) ? ']]>' : /^<![A-Za-z]/.test(s.slice(i, i + 3)) ? '>' : '';
      const end = sign ? next(sign, i + 2) : -1;
      if (end >= 0) typed('html', end + sign.length);
      return end >= 0;
    }
    const name = (m[1] ?? m[2]!).toLowerCase();
    const style = Object.hasOwn(DROPPED, name) ? DROPPED[name]! : null;
    if (name === 'br') buf += '\n';
    else if (style === null) {
      typed('html', i + m[0].length);
      return true;
    } else if (style) {
      const tag: StyleTag = { style, closes: !!m[2], on: false };
      push(tag);
      if (!tag.closes) styled.push({ tag, name });
      else {
        const k = styled.findLastIndex((x) => x.name === name);
        if (k >= 0) tag.on = styled.splice(k)[0]!.tag.on = true;
      }
    }
    i += m[0].length;
    return true;
  };

  let noFormula = -1;
  while (i < s.length) {
    const c = s[i]!;
    const comment = c === '%' || c === '<' ? commentClose(s, i) : null;
    if (isEscape(s, i)) {
      buf += s[i + 1];
      i += 2;
    } else if (c === '\\' && s[i + 1] === '\n') i += 1; // a hard break
    else if (c === '\n') {
      let n = buf.length;
      while (buf[n - 1] === ' ' || buf[n - 1] === '\t') n -= 1;
      lines += `${buf.slice(0, n)}\n`;
      buf = '';
      i += 1;
    } else if (c === '`') {
      const n = ticksAt(s, i);
      const end = codeSpanEnd(s, i);
      if (end < 0) buf += s.slice(i, i + n);
      else {
        const text = flat.slice(i + n, end - n);
        push([plainRun(text.startsWith(' ') && text.endsWith(' ') && text.trim() ? text.slice(1, -1) : text, { code: true })]);
      }
      i = end < 0 ? i + n : end;
    } else if (comment) {
      const end = commentEnd(s, i, comment);
      i = end < 0 ? s.length : end;
    } else if (o.construct && constructAt(s, i)) {
      const end = findClose(flat, i);
      if (end < 0) throw new NotationError(`'{' not closed: ${JSON.stringify(s.slice(i, i + 40))}`);
      cut();
      push(o.construct(parseConstruct(s.slice(i, end + 1))));
      i = end + 1;
    } else if ((c === '[' || (c === '!' && s[i + 1] === '[')) && bracket()) continue;
    else if (c === '<' && angle()) continue;
    else if (c === '$' && i > noFormula) {
      const end = formulaEnd(s, i);
      if (end >= 0) typed('math', end);
      else {
        noFormula = s[i + 1] === '$' ? i + 1 : i; // both signs of an open `$$` are text
        buf += c;
        i += 1;
      }
    } else if (c === '&') {
      const entity = entityAt(s, i);
      buf += entity?.text ?? c;
      i = entity?.end ?? i + 1;
    } else if (links && (c === 'h' || c === 'H') && bareAddress(s, i)) {
      const raw = bareAddress(s, i);
      const address = plainAddress(raw);
      if (isWeb(address)) link([plainRun(address)], address);
      else buf += raw;
      i += raw.length;
    } else if (c === '*' || c === '_' || c === '~' || c === '=') {
      let end = i;
      while (s[end] === c) end += 1;
      if (c === '*' || c === '_' || end - i === 2) push(delimiter(s, i, end));
      else buf += s.slice(i, end);
      i = end;
    } else {
      buf += c;
      i += 1;
    }
  }
  if (lines || buf) items.push([plainRun(lines + buf)]);
  cut();
  for (const x of scripts.spans) for (const k of [x.start, x.textEnd]) (items[k] as Script).on = true;
  matchDelimiters(items);
  return styledRuns(items);
}

/** The runs with neighbours of one style joined, and without empty ones. */
export function mergeRuns(runs: readonly Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = out.at(-1);
    if (last && (['bold', 'italic', 'script', 'address', 'strike', 'highlight', 'code'] as const).every((k) => last[k] === run[k])) last.text += run.text;
    else out.push({ ...run });
  }
  return out;
}

const STYLE = { 1: 'italic', 2: 'bold' } as const;

/** The runs of the items read. */
function styledRuns(items: Item[]): Run[] {
  const out: Run[] = [];
  const on = { bold: 0, italic: 0, strike: 0, highlight: 0 };
  const script: ScriptKind[] = [];
  const emit = (r: Run): void => {
    out.push({
      text: r.text, bold: on.bold > 0 || r.bold, italic: on.italic > 0 || r.italic, script: r.script || (script.at(-1) ?? ''), address: r.address,
      ...((on.strike || r.strike) && { strike: true }), ...((on.highlight || r.highlight) && { highlight: true }), ...(r.code && { code: true }),
    });
  };
  const turn = (d: Delimiter, uses: number[], by: 1 | -1): void => {
    for (const use of uses) on[d.char === '~' ? 'strike' : d.char === '=' ? 'highlight' : STYLE[use as 1 | 2]] += by;
  };
  for (const it of items) {
    if (Array.isArray(it)) it.forEach(emit);
    else if (isDelimiter(it)) {
      turn(it, it.closes, -1);
      emit(plainRun(it.char.repeat(it.count)));
      turn(it, it.opens, 1);
    } else if ('script' in it) {
      if (!it.on) emit(plainRun(it.source));
      else if (it.closes) script.pop();
      else script.push(it.script);
    } else if (it.on) on[it.style] += it.closes ? -1 : 1;
  }
  return mergeRuns(out);
}

export const inlineRuns = (md: string, o: InlineOptions): Run[] => read(md, o, true);

/** The runs of a title: braces are text. */
export const titleRuns = (md: string, o: Omit<InlineOptions, 'construct'> = {}): Run[] => read(md, { ...o, construct: null }, true);

/** The text of Markdown without its signs. */
export const mdPlain = (md: string): string => titleRuns(md).map((r) => r.text).join('');
