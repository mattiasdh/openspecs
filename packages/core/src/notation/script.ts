// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Subscript `<sub>…</sub>` and superscript `<sup>…</sup>` in clause text and in the values of
// constructs (format 1.0, section 5.2; shared cases: conformance/notation). Tag names
// in any case. A pair holds blanks, emphasis, escapes and links, no construct and no part of a mark. A tag
// without a partner, or crossed with another pair, stays as typed (`E-SCRIPT` in openspecs-import).
import { criticScanner, type CriticScan } from '../critic.ts';
import { linkScanner } from './notation.ts';
import { codeSpanEnd, commentClose, commentEnd, constructAt, constructEnd, isEscape, tableCells, ticksAt } from './scan.ts';

export type ScriptKind = 'sub' | 'sup';

interface ScriptSpan {
  kind: ScriptKind;
  start: number;
  /** Text between the tags. */
  textStart: number;
  textEnd: number;
  end: number; // after the closing tag
}
export interface Scripts {
  /** Pairs, by their start; one within another comes after it. */
  spans: ScriptSpan[];
  /** Offsets of the tags without a partner. */
  open: number[];
}

/** A tag; `at` and `end` are offsets, or any two numbers its reader knows it by. */
export interface ScriptTag { kind: ScriptKind; closes: boolean; at: number; end: number }
type Tag = ScriptTag;
const TAG = /<(\/?)(sub|sup)[ \t]*>/iy;

/** The tag that stands at `i`, or null. */
export function tagAt(s: string, i: number): Tag | null {
  TAG.lastIndex = i;
  const m = s[i] === '<' ? TAG.exec(s) : null;
  return m && { kind: m[2]!.toLowerCase() as ScriptKind, closes: !!m[1], at: i, end: TAG.lastIndex };
}

/** Pairs the tags of one stretch of text. */
export function pairTags(tags: Tag[], out: Scripts): void {
  const stack: Tag[] = [];
  for (const t of tags) {
    if (!t.closes) {
      // a tag within the same tag has no partner: the closing one is that of the outer
      if (stack.some((x) => x.kind === t.kind)) out.open.push(t.at);
      else stack.push(t);
      continue;
    }
    const at = stack.findLastIndex((x) => x.kind === t.kind);
    if (at === stack.length - 1 && at >= 0) {
      const o = stack.pop()!;
      out.spans.push({ kind: t.kind, start: o.at, textStart: o.end, textEnd: t.at, end: t.end });
      continue;
    }
    out.open.push(t.at); // alone, or crossed: the pairs it crosses are none either
    if (at >= 0) out.open.push(...stack.splice(at).map((x) => x.at));
  }
  out.open.push(...stack.map((x) => x.at));
}

/** The marks and links of one text, looked for once. */
interface Scanners { mark: (i: number) => CriticScan | null; link: (i: number) => number }
const scanners = (s: string): Scanners => ({ mark: criticScanner(s), link: linkScanner(s) });

function scan(s: string, from: number, to: number, out: Scripts, find: Scanners): void {
  let tags: Tag[] = [];
  const cut = (): void => {
    pairTags(tags, out);
    tags = [];
  };
  let i = from;
  while (i < to) {
    if (isEscape(s, i)) { i += 2; continue; }
    if (s[i] === '`') { i = Math.max(codeSpanEnd(s, i, to), i + ticksAt(s, i)); continue; }
    const close = commentClose(s, i);
    if (close) {
      const end = commentEnd(s, i, close);
      i = end < 0 ? to : end;
      continue;
    }
    if (constructAt(s, i)) {
      cut();
      i = Math.max(constructEnd(s, i), i + 1);
      continue;
    }
    const mark = s[i] === '{' ? find.mark(i) : null;
    if (mark && mark.end <= to) {
      cut();
      scan(s, mark.openEnd, mark.partEnd, out, find);
      if (mark.kind === 'sub') scan(s, mark.midEnd, mark.closeStart, out, find);
      i = mark.end;
      continue;
    }
    const link = find.link(i);
    if (link > 0) {
      i = link; // tags around it apply to its text
      continue;
    }
    const tag = tagAt(s, i);
    if (tag) tags.push(tag);
    i = tag ? tag.end : i + 1;
  }
  cut();
}

const sorted = (x: Scripts): Scripts => ({ spans: x.spans.sort((a, b) => a.start - b.start), open: x.open.sort((a, b) => a - b) });

/** The sub- and superscripts of a block's text outside its constructs; the cells of a table are apart. */
export function findScripts(s: string, table = false): Scripts {
  const out: Scripts = { spans: [], open: [] };
  const find = scanners(s);
  if (!table) scan(s, 0, s.length, out, find);
  else {
    let at = 0;
    for (const row of s.split('\n')) {
      for (const c of tableCells(row)) scan(s, at + c.at, at + c.at + c.text.length, out, find);
      at += row.length + 1;
    }
  }
  return sorted(out);
}

// The values of constructs (option labels, fill values and prompts, property names and values, the
// method of a measurement) are not Markdown: only the two tags and the escape `\<` count in them.

/** The sub- and superscripts of a value (unescaped, as the models hold it). */
export function findValueScripts(v: string): Scripts {
  const out: Scripts = { spans: [], open: [] };
  const tags: Tag[] = [];
  for (let i = 0; i < v.length;) {
    const tag = tagAt(v, i);
    if (tag) tags.push(tag);
    i = tag ? tag.end : i + (isEscape(v, i) ? 2 : 1);
  }
  pairTags(tags, out);
  return sorted(out);
}

export interface ValueRun { text: string; kind: ScriptKind | '' }

/** Text and sub- / superscript runs of a value; within two pairs the inner one counts. */
export function valueRuns(v: string): ValueRun[] {
  const { spans } = findValueScripts(v);
  const edges = [...new Set([0, v.length, ...spans.flatMap((x) => [x.start, x.textStart, x.textEnd, x.end])])].sort((a, b) => a - b);
  const out: ValueRun[] = [];
  edges.slice(1).forEach((end, i) => {
    const start = edges[i]!;
    if (spans.some((x) => (x.start <= start && end <= x.textStart) || (x.textEnd <= start && end <= x.end))) return; // a tag
    const kind = spans.findLast((x) => x.textStart <= start && end <= x.textEnd)?.kind ?? '';
    const text = v.slice(start, end).replaceAll('\\<', '<');
    if (out.at(-1)?.kind === kind) out.at(-1)!.text += text;
    else out.push({ text, kind });
  });
  return out;
}

/** A value for a plain-text target (placeholder, IFC or bSDD value): `B<sub>fl</sub>-s1` gives `Bfl-s1`. */
export const plainValue = (v: string): string => valueRuns(v).map((r) => r.text).join('');

/** A value as typed in a field, for the model: a tag left open (`<sub>` alone) is text, so it gets its backslash. */
export function typedValue(typed: string): string {
  let out = typed;
  for (let { open } = findValueScripts(out); open.length; { open } = findValueScripts(out)) {
    for (const i of open.toReversed()) out = `${out.slice(0, i)}\\${out.slice(i)}`;
  }
  return out;
}

/** A value of the model as its field shows it: without the backslashes that `typedValue` puts back. */
export function fieldValue(value: string): string {
  let out = value;
  for (let i = value.length - 1; i >= 0; i -= 1) {
    if (value[i] !== '\\' || value[i + 1] !== '<') continue;
    const without = out.slice(0, i) + out.slice(i + 1);
    if (typedValue(without) === value) out = without;
  }
  return out;
}
