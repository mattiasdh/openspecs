// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What an article answers, and how that compares with the model (design of ElementSpecs, section 5).
import { resolveCritic } from 'openspecs-core/critic';
import { printedBlocks } from 'openspecs-core/measure';
import { notationText } from 'openspecs-core/model/blocks';
import { allBlocks, parseDoc, type Doc, type DocBlock } from 'openspecs-core/model/doc';
import { parseConstruct, type Construct } from 'openspecs-core/notation/constructs';
import { NotationError } from 'openspecs-core/notation/notation';
import { constructSpans } from 'openspecs-core/notation/scan';
import type { Property } from './file.ts';
import { fold, meansEmpty, numberIn, spelled, type PropertyValue } from './values.ts';

export type Answer =
  /** The labels, as the article writes them. */
  | { kind: 'options'; selected: string[]; offered: string[] }
  | { kind: 'value'; text: string; unit: string | null; op: '=' | '<=' | '>=' }
  /** Nothing is selected or filled in, or the part does not print. */
  | { kind: 'open'; offered: string[] };

export type Verdict =
  /** Each side holds only what the other one lacks. */
  | { agrees: true } | { agrees: false; inArticle: string[]; inModel: string[] }
  /** The values of the model, as a proposal. */
  | { open: string[] }
  | { notComparable: string };

/** An article as it is compared: a proposal that waits for a decision does not count. */
export const articleDoc = (text: string): Doc => parseDoc(resolveCritic(text, 'reject'));

type Definition = Extract<Construct, { type: 'choice' | 'fill' | 'prop' }>;

function definitionIn(blocks: readonly DocBlock[], id: string): Definition | null {
  for (const b of blocks) {
    const text = notationText(b);
    for (const { kind, start, end } of constructSpans(text)) {
      if (kind !== 'choice' && kind !== 'fill' && kind !== 'prop') continue;
      try {
        const c = parseConstruct(text.slice(start, end));
        if ((c.type === 'choice' || c.type === 'fill' || c.type === 'prop') && c.model.id === id) return c;
      } catch (e) {
        if (!(e instanceof NotationError)) throw e;
      }
    }
  }
  return null;
}

const OPS = new Map<string, '<=' | '>='>([['<=', '<='], ['&lt;=', '<='], ['>=', '>='], ['&gt;=', '>=']]);

/** Null: the article has no such choice, fill or property. */
export function answerOf(d: Doc, construct: string): Answer | null {
  const printed = definitionIn(printedBlocks(d), construct);
  const found = printed ?? definitionIn(allBlocks(d), construct);
  if (!found) return null;
  const options = found.type === 'fill' ? [] : found.model.options;
  const offered = options.map((o) => o.label);
  const open: Answer = { kind: 'open', offered };
  if (!printed) return open;
  if (found.type === 'choice' || (found.type === 'prop' && options.length)) {
    const selected = options.filter((o) => found.model.sel?.includes(o.key)).map((o) => o.label);
    return selected.length ? { kind: 'options', selected, offered } : open;
  }
  const at = new Map(found.model.attrs);
  const text = found.model.value ?? (found.type === 'prop' ? at.get('value') : null);
  return text ? { kind: 'value', text, unit: at.get('unit') || null, op: OPS.get(at.get('op') ?? '') ?? '=' } : open;
}

/** A value of one side: as it is compared (`text`, `number`) and as it is reported (`shown`). */
interface Term { text: string; number: number | null; shown: string }

const withUnit = (number: number, unit: string | null): string => (unit ? `${number} ${unit}` : String(number));

/** A text of the article, in the spelling of the list of the property. */
function labelTerm(p: Property | null, unit: string | null, label: string): Term {
  const text = spelled(p ?? undefined, label).text.normalize('NFC');
  return { text, number: numberIn(text, unit), shown: text };
}

/** What the model has to say. Where the article offers an option for "no value", an element without one stands for it. */
function modelTerms(a: Answer, p: Property | null, unit: string | null, values: readonly PropertyValue[]): Term[] {
  const none = a.kind === 'value' ? undefined : a.offered.find((label) => meansEmpty(p ?? undefined, label));
  return values.flatMap((v) => {
    if (v.state === 'empty') return none === undefined ? [] : [labelTerm(p, unit, none)];
    // a value that the list lacks has its own report
    if (v.state !== 'value' || !v.known) return [];
    const text = v.text.normalize('NFC');
    return [{ text, number: v.number ?? numberIn(text, unit), shown: v.number === null ? text : withUnit(v.number, unit) }];
  });
}

const ascending = (a: Term, b: Term): number => {
  if (a.number !== null && b.number !== null) return a.number - b.number;
  if (a.number !== null || b.number !== null) return a.number !== null ? -1 : 1;
  return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
};

/** Each value once, in the order of the list of the property, else ascending. */
function inOrder(p: Property | null, terms: readonly Term[]): string[] {
  const list = [...(p?.values?.keys() ?? [])].map((v) => v.normalize('NFC'));
  const place = (t: Term): number => (list.includes(t.text) ? list.indexOf(t.text) : list.length);
  const once = new Map<string, string>();
  for (const t of [...terms].sort((a, b) => place(a) - place(b) || ascending(a, b))) once.set(fold(t.shown), t.shown);
  return [...once.values()];
}

/** Numbers agree within the noise of a conversion. */
const near = (x: number, y: number): boolean => Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y));

const sameText = (a: Term, b: Term): boolean => fold(a.text) === fold(b.text);
const sameValue = (a: Term, b: Term): boolean => sameText(a, b) || (a.number !== null && b.number !== null && near(a.number, b.number));

const verdict = (inArticle: string[], inModel: string[]): Verdict =>
  (inArticle.length || inModel.length ? { agrees: false, inArticle, inModel } : { agrees: true });

const LENGTHS = new Map([['mm', 1], ['cm', 10], ['m', 1000]]);

/** What to multiply a number of the article and one of the model by; null where their units cannot be compared. */
function factors(article: string | null, model: string | null): [number, number] | null {
  const [a, m] = [fold(article ?? ''), fold(model ?? '')];
  const [x, y] = [LENGTHS.get(a), LENGTHS.get(m)];
  if (x && y) return [x, y];
  return a === m ? [1, 1] : null;
}

/** A number of the article is written with a decimal point (format 1.0, section 6.6): '1.125' is no thousand there. */
const articleNumber = (text: string, unit: string | null): number | null => (/^-?\d+\.\d+$/.test(text) ? Number(text) : numberIn(text, unit));

const SIGNS = { '<=': '≤ ', '>=': '≥ ', '=': '' };

function compareValue(a: Extract<Answer, { kind: 'value' }>, p: Property | null, unit: string | null, model: readonly Term[], unreadable: boolean): Verdict {
  const label = labelTerm(p, a.unit, a.text);
  const number = articleNumber(label.text, a.unit);
  const shown = SIGNS[a.op] + (number === null ? label.text : withUnit(number, a.unit));
  const other = model.find((t) => (t.number === null) !== (number === null));
  if (other) return { notComparable: `the article says '${a.text}' and the model '${other.text}': one is a number, the other is not` };
  const scale = number === null ? null : factors(a.unit, unit);
  if (number !== null && !scale) return { notComparable: `the article is in ${a.unit ?? 'no unit'} and the model in ${unit ?? 'no unit'}` };
  const holds = (t: Term): boolean => {
    if (!scale) return sameText(label, t);
    const [wanted, found] = [number! * scale[0], t.number! * scale[1]];
    return near(wanted, found) || (a.op === '<=' && found < wanted) || (a.op === '>=' && found > wanted);
  };
  const wrong = inOrder(p, model.filter((t) => !holds(t)));
  if (!wrong.length) return { agrees: true };
  if (a.op !== '=') return number === null ? { notComparable: `the article says '${shown}', and '${wrong[0]}' is not a number` } : verdict([shown], wrong);
  // the value of the article may stand on an element that could not be read
  return verdict(unreadable || model.some(holds) ? [] : [shown], wrong);
}

/** `unit` is that of the values of the model: the one of the property, or mm for a built-in size. */
export function compareAnswer(a: Answer, p: Property | null, unit: string | null, values: readonly PropertyValue[]): Verdict {
  const model = modelTerms(a, p, unit, values);
  if (a.kind === 'open') return { open: inOrder(p, model) };
  if (!model.length) return { notComparable: 'the model gives no value to compare' };
  const unreadable = values.some((v) => v.state === 'unreadable');
  if (a.kind === 'value') return compareValue(a, p, unit, model, unreadable);
  const selected = a.selected.map((label) => labelTerm(p, unit, label));
  const lacking = (from: readonly Term[], other: readonly Term[]): string[] => inOrder(p, from.filter((t) => !other.some((o) => sameValue(t, o))));
  return verdict(unreadable ? [] : lacking(selected, model), lacking(model, selected));
}
