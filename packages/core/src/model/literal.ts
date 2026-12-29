// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Text that must be read back as text (format 1.0, section 4.8): a paragraph that is only
// `---`, or one that starts with `- `, would come back as another block. The writer escapes the
// character that makes it so, and no other. What opens a block is the reader's to say, so the text is
// read, not matched with patterns of its own.
import { codeSpanEnd, commentClose, commentEnd, constructSpans, openComment } from '../notation/scan.ts';
import { isRawDiv, readTree, type RawBlock } from './blocks.ts';

type Text = Pick<RawBlock, 'kind' | 'raw' | 'id' | 'task'>;

/** Where a text comes to stand, as far as it matters to how it is read. */
export interface TextPlace {
  /** What stands before it on its line: a marker, a task box, `[^1]: `. */
  head: string;
  /** Behind a comment, on the line of that: its first line opens no block. */
  behind: boolean;
  /** Under a block or quote that a first line `^b1` would name. */
  nameless: boolean;
  /** At the top of a part, which a line `:::` closes. */
  div: boolean;
  /** A later block holds a `$$`, which would close a formula that opens here. */
  formula: boolean;
}

/** `line` with its first character escaped; of a number, the sign after it (`1\. a`): a backslash before a figure is text. */
export const escaped = (line: string): string => line.replace(/^(?:([0-9]{1,9})(?=[.)])|)/, '$1\\');
/** A line that takes a backslash, and has none: before a letter it would be text. */
const ESCAPABLE = /^(?:[!-/:-@[\]-`{-~]|\d{1,9}[.)])/;
/** A text without its last block id. */
const LAST_ID = /(^|[ \t])\^([A-Za-z0-9-]+)$/;

const opensFormula = (line: string, { formula }: TextPlace): boolean => formula && line.startsWith('$$') && !line.includes('$$', 2);
/** A first line `^b1` is the id of the block above, when that has none; with an id behind it, it is text. */
const names = (line: string, last: boolean, { nameless }: TextPlace): boolean => nameless && !last && LAST_ID.exec(line)?.index === 0;
/** Whether what now stands around a text that was not edited gives one of its lines another meaning. */
export const misread = (b: Text, place: TextPlace): boolean => b.raw.split('\n')
  .some((l, k, all) => opensFormula(l.trimStart(), place) || (!k && names(l, all.length === 1 && b.id !== null, place)));

const onlyComment = (text: string): boolean => {
  const close = commentClose(text, 0);
  return !!close && commentEnd(text, 0, close) === text.length;
};

/** Whether a text is comments only, the last of them perhaps without its closing sign. */
function wholeComment(text: string): boolean {
  let at = 0;
  for (;;) {
    while (text[at] === ' ' || text[at] === '\t') at += 1;
    if (at === text.length) return at > 0;
    const close = commentClose(text, at);
    if (!close) return false;
    at = commentEnd(text, at, close);
    if (at < 0) return true;
  }
}

/** The id that is read at the end of `lines`; undefined when they are not read as the one block `b`. */
function idRead(b: Text, { head, behind }: TextPlace, lines: readonly string[]): string | null | undefined {
  const indent = ' '.repeat(b.kind === 'item' ? head.replace(/\[.\] $/u, '').length : b.kind === 'footnote' ? 4 : 0);
  const { rubrics, error } = readTree(`${behind ? '%%%% ' : ''}${head}${lines.join(`\n${indent}`)}`);
  const items = (rubrics[0]?.items ?? []).slice(behind ? 1 : 0);
  const [it] = items;
  if (error || rubrics.length !== 1 || rubrics[0]!.level || items.length !== 1 || !it || isRawDiv(it)) return undefined;
  const back = it.id === null ? it.raw : `${it.raw}${it.raw && ' '}^${it.id}`;
  const given = lines.join('\n').replace(/([^ \t]|^)[ \t]\n/g, '$1\n').replace(/[ \t]+$/, '');
  return it.kind === b.kind && it.task === b.task && back === (it.id === null ? given : given.replace(/[ \t]+(\^[A-Za-z0-9-]+)$/, ' $1')) ? it.id : undefined;
}

/**
 * The text of a paragraph, item or footnote with the backslashes that keep it one. Refuses a blank
 * line, which Markdown cannot hold in a paragraph but for one in a comment.
 */
export function literalText(b: Text, place: TextPlace): string {
  if (!/[^ \t\n]/.test(b.raw)) return '';
  if (b.kind === 'footnote' && /\n[ \t]*\n/.test(b.raw)) return b.raw;
  const hidden = openComment(b.raw);
  if (hidden && /\n[ \t]*\n/.test(b.raw.slice(hidden.at))) return b.raw; // a comment never closed holds blank lines
  const lines = b.raw.replace(/^[ \t]+/gm, '').replace(/^\n+|[ \t\n]+$/g, '').split('\n');
  if (b.kind === 'item' && wholeComment(b.raw)) { // it never prints: with its closing sign, and without an id nothing is escaped
    const close = openComment(lines.join('\n'))?.close;
    if (close) lines[lines.length - 1] += close === '%%' && lines.at(-1)!.endsWith('%') ? ` ${close}` : close;
    if (b.id === null) return lines.join('\n');
  }
  /** Within a comment a line opens nothing, and may be blank. */
  const inComment = (k: number): boolean => k > 0 && !!openComment(lines.slice(0, k).join('\n'));
  if (lines.some((l, k) => !l && !inComment(k))) throw new RangeError(`a blank line within a block of text: ${JSON.stringify(b.raw.slice(0, 40))}`);
  /** Escapes the first character of line `k`; within a construct, where no backslash may come, the line joins the one before. */
  const escape = (k: number): void => {
    while (k && !ESCAPABLE.test(lines[k]!)) k -= 1; // what opens it is above
    if (!k && lines.length > 1 && lines[0]!.startsWith('```') && codeSpanEnd(lines.join('\n'), 0) > 0) { // code over some lines: on one it is no fence
      lines.splice(0, 2, `${lines[0]} ${lines[1]}`);
      return;
    }
    const at = lines.slice(0, k).join('\n').length + 1;
    if (k && constructSpans(lines.join('\n')).some((c) => c.start < at && at < c.end)) lines.splice(k - 1, 2, `${lines[k - 1]} ${lines[k]}`);
    else if (!lines[k]!.startsWith('\\\\')) lines[k] = escaped(lines[k]!); // once: a second one would be text
  };
  for (let k = lines.length - 1; k > 0; k -= 1) { // behind the line before it, it opens none
    if (opensFormula(lines[k]!, place) && !inComment(k) && !/(?:\\|  )$/.test(lines[k - 1]!)) lines.splice(k - 1, 2, `${lines[k - 1]} ${lines[k]}`);
  }
  lines.forEach((l, k) => {
    if (inComment(k)) return;
    if ((opensFormula(l, place) && (k || b.kind !== 'footnote')) || (place.div && l === ':::') || (!k && names(l, lines.length === 1 && b.id !== null, place))) escape(k);
  });
  for (let left = b.raw.length + lines.length; left > 0; left -= 1) {
    const text = lines.join('\n');
    const open = openComment(text);
    if (open) { // it would take the rest of the article
      lines.splice(0, lines.length, ...`${text.slice(0, open.at)}\\${text.slice(open.at)}`.split('\n'));
      continue;
    }
    // its lines alone, then with its id: `--- ^b1` is no rule, but it would be one without the id
    const named = b.id === null || b.kind === 'footnote' ? null : idRead(b, place, lines.with(lines.length - 1, `${lines.at(-1)} ^${b.id}`));
    // a comment alone in an item would be a block of it, but with the id of the item it is its text
    const own = named !== null && named === b.id && onlyComment(text) ? null : idRead(b, place, lines);
    const last = lines.length - 1;
    if (own === undefined || (b.id !== null && b.kind !== 'footnote' && named !== b.id)) {
      const k = lines.findIndex((_, i) => idRead(b, place, lines.slice(0, i + 1)) === undefined);
      escape(k < 0 ? last : k);
      continue;
    }
    if (own !== null && b.id === null && b.kind !== 'footnote' && LAST_ID.test(lines[last]!) && !(b.kind === 'para' && last === 0 && lines[0]!.startsWith('^'))) {
      lines[last] = lines[last]!.replace(LAST_ID, '$1\\^$2');
      continue;
    }
    return text;
  }
  return lines.join('\n');
}

/** The text of a heading on its one line; `keyed`: a `{#key}` at its end would be read as one. */
export function literalTitle(raw: string, keyed = true): string {
  let text = raw.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/^[ \t]+|[ \t]+$/g, '');
  if (keyed) text = text.replace(/(^|[ \t])(\{#[^{}]*\})$/, '$1\\$2');
  text = text.replace(/(^|[ \t])(#+)$/, '$1\\$2').replace(LAST_ID, '$1\\^$2');
  for (let open = openComment(text); open; open = openComment(text)) text = `${text.slice(0, open.at)}\\${text.slice(open.at)}`;
  return text;
}
