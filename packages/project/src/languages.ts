// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The answers that an article gives in two languages: comparing them and carrying those of the main file
// over to a translation. An answer is the selection of a choice, property or variant, what is kept or
// dropped of an optional part, and the value of a fill or property. Both go by id. Pending marks are
// read as rejected. Measurements are E-MEASURE-LANG's.
import { findCritic } from 'openspecs-core/critic';
import { notationText } from 'openspecs-core/model/blocks';
import { isDiv, parseDoc, type Doc, type DocBlock, type DocDiv } from 'openspecs-core/model/doc';
import { BETWEEN_VARIANTS, variantGroups } from 'openspecs-core/model/variants';
import { parseConstruct, type Construct } from 'openspecs-core/notation/constructs';
import { escHead, NotationError, splitHead, writeSel } from 'openspecs-core/notation/notation';
import { cellSource, cellText, constructSpans, tableCells } from 'openspecs-core/notation/scan';
import { plainValue } from 'openspecs-core/notation/script';
import { readRejected } from './compare.ts';

export interface AnswerDiff { kind: 'choice' | 'prop' | 'fill' | 'variant' | 'optional'; id: string }

// ------------------------------------------------------------------ numbers

/** A number in its one form: no zeros before the whole part, nor after the decimals. */
function oneForm(sign: string, whole: string, part = ''): string {
  const decimals = part.replace(/0+$/, '');
  return `${sign}${whole.replace(/^0+(?=\d)/, '')}${decimals && `.${decimals}`}`;
}

/** The numbers in a text, each in one form: `1 000` and `1.000` give `1000`, `2,5` gives `2.5`. */
export function numbersIn(text: string): string[] {
  const parted = text
    .replaceAll('&nbsp;', '\u00a0')
    // a hyphen or dash that starts the text is a minus, also with a blank behind it: `– 20 °C`
    .replace(/^\s*[-–−][ \u00a0\u2009\u202f]?(?=\d)/, '-')
    // digits in super- or subscript are a number of their own: a sign parts them from what is around them
    .replace(/<\/?su[bp][ \t]*>/gi, '|')
    .replace(/[⁰¹²³⁴-⁹]+|[₀-₉]+/g, (digits) => `|${digits.normalize('NFKC')}|`);
  // a blank parts thousands behind a group of at most three digits, which a letter does not lead (`EI1 120`)
  const joined = parted.replace(/(?<=(?<![\p{L}\d])\d{1,3}(?:[ \u00a0\u2009\u202f]\d{3})*)[ \u00a0\u2009\u202f](?=\d{3}(?!\d))/gu, '');
  // a minus sign counts where it does not join two words or numbers, as in `13501-1`, and is not that of `+/-`
  return (joined.match(/(?:(?<![\p{L}\p{N}]|\+\/)[-−])?\d+(?:[.,]\d+)*/gu) ?? []).flatMap((token) => {
    const sign = /^\D/.test(token) ? '-' : '';
    const parts = token.slice(sign.length)
      .replace(/\.(?=\d{3}(?!\d))/g, (dot, at: number, all: string) => (all.slice(0, at) === '0' ? dot : ''))
      .replaceAll(',', '.')
      .split('.');
    // two separators or more make no number, such as a date or a version: its parts are numbers
    if (parts.length > 2) return parts.map((part, i) => oneForm(i ? '' : sign, part));
    return [oneForm(sign, parts[0]!, parts[1])];
  });
}

/**
 * The numbers of a value. In a fill or property with a unit or `type=number`, a value that is wholly a number is
 * read as the format writes it there (section 6.6): the dot is the decimal sign.
 */
function numbersOf({ value, exact }: Answer): string[] {
  const m = exact ? /^(-?)(\d+)(?:\.(\d+))?$/.exec(value!) : null;
  return m ? [oneForm(m[1]!, m[2]!, m[3])] : numbersIn(value!);
}

const sameNumbers = (a: Answer, b: Answer): boolean =>
  (a.value === null || b.value === null ? a.value === b.value : numbersOf(a).join(' ') === numbersOf(b).join(' '));

// ------------------------------------------------------------------ reading

interface Answer extends AnswerDiff {
  /** The selected options; `sel` of a variant, `keep` or `drop` of an optional part. Null: not answered. */
  sel: string[] | null;
  value: string | null;
  /** The value is that of a number: its fill or property has a unit or `type=number`. */
  exact: boolean;
}

const keyOf = (a: AnswerDiff): string => `${a.kind}:${a.id}`;

/** A value without its line breaks: written into a table, a list or a quote, one would break it. */
const oneLine = (v: string | null): string | null => v && v.replace(/\s*[\r\n]\s*/g, ' ').trim();

/** An empty selection or value is no answer. */
const given = (sel: string[] | null): string[] | null => (sel?.length ? sel : null);

/** As the printers tell a number (format, section 6.6). */
const isNumber = (attrs: [string, string][]): boolean => {
  const at = new Map(attrs);
  return !!at.get('unit') || at.get('type') === 'number';
};

function answerOf(c: Construct): Answer | null {
  switch (c.type) {
    case 'choice': return { kind: 'choice', id: c.model.id, sel: given(c.model.sel), value: null, exact: false };
    case 'prop': return { kind: 'prop', id: c.model.id, sel: given(c.model.sel), value: oneLine(c.model.value) || null, exact: isNumber(c.model.attrs) };
    case 'fill': return { kind: 'fill', id: c.model.id, sel: null, value: oneLine(c.model.value) || null, exact: isNumber(c.model.attrs) };
    default: return null;
  }
}

/** The flags that carry the answer of a part. */
const FLAGS = { variant: ['sel'], optional: ['keep', 'drop'] } as const;
const partAnswer = (d: DocDiv): Answer => {
  const flag = d.attrs.find((a) => a.value === true && (FLAGS[d.kind] as readonly string[]).includes(a.key));
  return { kind: d.kind, id: d.id, sel: flag ? [flag.key] : null, value: null, exact: false };
};

/** A construct; null for a malformed one, which is text. */
function constructOf(source: string): Construct | null {
  try {
    return parseConstruct(source);
  } catch (e) {
    if (e instanceof NotationError) return null;
    throw e;
  }
}

/** The answers of an article, in the order of the text. Of two with one id the first counts. */
function answersOf(d: Doc): Map<string, Answer> {
  const out = new Map<string, Answer>();
  const put = (a: Answer | null): void => {
    if (a && !out.has(keyOf(a))) out.set(keyOf(a), a);
  };
  for (const it of d.rubrics.flatMap((r) => r.items)) {
    if (isDiv(it)) put(partAnswer(it));
    for (const b of isDiv(it) ? it.blocks : [it]) {
      const text = notationText(b);
      for (const { start, end } of constructSpans(text)) {
        const c = constructOf(text.slice(start, end));
        put(c && answerOf(c));
      }
    }
  }
  return out;
}

const sameSel = (a: string[] | null, b: string[] | null): boolean =>
  (a === null || b === null ? a === b : [...a].sort().join() === [...b].sort().join());

/** Answers that differ. What only one file has is E-TRANSL-IDS's, a measurement E-MEASURE-LANG's. */
export function compareAnswers(main: string, translation: string): AnswerDiff[] {
  const other = answersOf(readRejected(translation));
  return [...answersOf(readRejected(main))].flatMap(([key, a]) => {
    const b = other.get(key);
    return b && !(sameSel(a.sel, b.sel) && sameNumbers(a, b)) ? [{ kind: a.kind, id: a.id }] : [];
  });
}

// ------------------------------------------------------------------ carrying over

/**
 * The flag, or none, for each variant of the groups that take over a selection: those with a difference, of
 * which the original selects a variant, and every one that it selects can be written. The groups are those of
 * the translation as it is read, so that a pending mark parts none.
 */
function groupFlags(
  translation: Doc, main: ReadonlyMap<string, Answer>, wanted: ReadonlySet<string>, canWrite: (id: string) => boolean,
): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  for (const r of translation.rubrics) {
    const groups = variantGroups(r.items, (it) => isDiv(it) && it.kind === 'variant', (it) => !isDiv(it) && BETWEEN_VARIANTS.has(it.kind));
    for (const ids of groups.map((g) => (g as DocDiv[]).map((v) => v.id))) {
      const selected = ids.filter((id) => main.get(`variant:${id}`)?.sel);
      if (!selected.length || !selected.every(canWrite) || !ids.some((id) => wanted.has(`variant:${id}`))) continue;
      for (const id of ids) out.set(id, selected.includes(id) ? 'sel' : undefined);
    }
  }
  return out;
}

interface Edit { start: number; end: number; text: string }

/** The opening line of a part with `flag` for its answer, or without one; the rest as it is written. */
function withFlag(line: string, kind: DocDiv['kind'], flag: string | undefined): string {
  let next = flag;
  // a quoted value is matched first, so that a flag is not looked for in it
  const out = line.replace(new RegExp(`("(?:[^"\\\\]|\\\\.)*")|(\\s+)(?:${FLAGS[kind].join('|')})(?=\\s|$)`, 'g'), (_all, quoted?: string, blank?: string) => {
    if (quoted) return quoted;
    const put = next ? `${blank}${next}` : '';
    next = undefined;
    return put;
  });
  return next ? out.replace(/\s*$/, (end) => ` ${next}${end}`) : out;
}

/** A value that is the same in every language: given, and without a letter. */
const isWordless = (v: string | null): boolean => !!v && !/\p{L}/u.test(plainValue(v));

/**
 * A construct of the translation with the answer of the original: only its head is written anew. Null when
 * there is nothing to copy. An answer is never removed: where the original gives none, the translation keeps
 * its own. So does a value where one of the two is in words, and a selection of which the translation does not
 * have every option.
 */
function withAnswer(source: string, from: Answer, c: Construct): string | null {
  if (c.type !== 'choice' && c.type !== 'prop' && c.type !== 'fill') return null;
  const own = answerOf(c)!;
  const keys = c.type === 'fill' ? [] : c.model.options.map((o) => o.key);
  const takesSel = !!from.sel && !sameSel(own.sel, from.sel) && from.sel.every((k) => keys.includes(k));
  const takesValue = !sameNumbers(own, from) && isWordless(from.value) && (!own.value || isWordless(own.value));
  if (!takesSel && !takesValue) return null;
  // what is not taken over is written as it is, an empty answer too
  const sel = takesSel ? from.sel : c.type === 'fill' ? null : c.model.sel;
  const value = takesValue ? from.value : c.type === 'choice' ? null : oneLine(c.model.value);
  const head = c.type === 'choice'
    ? `${c.model.id}${c.model.multi ? ' multi' : ''}${writeSel(sel)}`
    : `${c.model.id}${value === null ? '' : `=${escHead(value)}`}${writeSel(sel)}`;
  const open = `{${c.type}#`.length;
  return source.slice(0, open) + head + source.slice(open + splitHead(source.slice(open, -1))[0].length);
}

/** The edits of the constructs of one block, whose source starts at `at`. */
function blockEdits(b: DocBlock, at: number, answers: ReadonlyMap<string, Answer>): Edit[] {
  if (!notationText(b)) return [];
  const table = b.kind === 'table';
  const source = b.src!.rest;
  // the cells of a table are read one by one
  let row = at;
  const pieces = !table ? [{ text: source, at }] : source.split('\n').flatMap((line) => {
    const cells = tableCells(line).map((c) => ({ text: c.text, at: row + c.at }));
    row += line.length + 1;
    return cells;
  });
  return pieces.flatMap((piece) => constructSpans(piece.text).flatMap(({ start, end }) => {
    const written = piece.text.slice(start, end);
    const read = table ? cellText(written) : written;
    const c = constructOf(read);
    const own = c && answerOf(c);
    const from = own && answers.get(keyOf(own));
    const next = from ? withAnswer(read, from, c!) : null;
    return next === null ? [] : [{ start: piece.at + start, end: piece.at + end, text: table ? cellSource(next) : next }];
  }));
}

/**
 * The translation with the answers of the original, changed in place: every other character stays. Answers are
 * copied, never removed, and a group of variants changes only when the original selects one of it. What stands
 * in a pending mark is left alone. `left`: every difference that was not copied.
 */
export function copyAnswers(main: string, translation: string): { text: string; left: AnswerDiff[] } {
  const wanted = new Set(compareAnswers(main, translation).map(keyOf));
  const given = answersOf(readRejected(main));
  const answers = new Map([...given].filter(([key]) => wanted.has(key)));

  // the reader takes line ends as `\n`: offsets are those of that text, and are led back to the file
  const bom = translation.startsWith('\uFEFF') ? 1 : 0;
  const file = translation.slice(bom);
  const lf = file.replace(/\r\n?/g, '\n');
  const crlf = [...file.matchAll(/\r\n/g)].map((m, n) => m.index - n);
  const inFile = (i: number): number => bom + i + crlf.filter((x) => x < i).length;
  const lines = [0, ...[...lf.matchAll(/\n/g)].map((m) => m.index + 1)];

  const doc = parseDoc(lf);
  const marks = findCritic(lf);
  const isFree = (e: Edit): boolean => !marks.some((m) => e.start < m.end && e.end > m.start);
  const items = doc.rubrics.flatMap((r) => r.items);

  /** The opening line of each part. */
  const openings = new Map(items.filter(isDiv).map((d) => {
    const { line, rest } = d.src!;
    const start = lf.indexOf(rest, lines[line - 1]);
    return [keyOf(partAnswer(d)), { start, end: start + rest.length, text: rest }] as const;
  }));
  const flags = groupFlags(readRejected(translation.slice(bom)), given, wanted, (id) => {
    const opening = openings.get(`variant:${id}`);
    return !!opening && isFree(opening);
  });

  const edits: Edit[] = [];
  for (const it of items) {
    if (isDiv(it)) {
      const flag = it.kind === 'variant' ? flags.get(it.id) : answers.get(`optional:${it.id}`)?.sel?.[0];
      if (it.kind === 'variant' ? flags.has(it.id) : flag) {
        const opening = openings.get(keyOf(partAnswer(it)))!;
        edits.push({ ...opening, text: withFlag(opening.text, it.kind, flag) });
      }
    }
    for (const b of isDiv(it) ? it.blocks : [it]) edits.push(...blockEdits(b, lf.indexOf(b.src!.rest, lines[b.src!.line - 1]), answers));
  }

  let text = translation;
  for (const e of edits.filter(isFree).reverse()) text = text.slice(0, inFile(e.start)) + e.text + text.slice(inFile(e.end));
  return { text, left: compareAnswers(main, text) };
}
