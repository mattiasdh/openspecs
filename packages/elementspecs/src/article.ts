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
import { allBlocks, constructIds, parseDoc, type Doc, type DocBlock } from 'openspecs-core/model/doc';
import { parseConstruct, type Construct } from 'openspecs-core/notation/constructs';
import { NotationError } from 'openspecs-core/notation/notation';
import { joinThousands, NUMBER, readNumber } from 'openspecs-core/number';
import { plainValue } from 'openspecs-core/notation/script';
import type { Property } from './file.ts';
import { fold, meansEmpty, spelled, type PropertyValue } from './values.ts';

export type Answer =
  /** The labels, as the article writes them; `unit`: that of a property with options. */
  | { kind: 'options'; selected: string[]; offered: string[]; unit: string | null }
  | { kind: 'value'; text: string; unit: string | null; op: '=' | '<=' | '>=' }
  /** Nothing is selected or filled in, or the part does not print. */
  | { kind: 'open'; offered: string[] }
  /** The article says something that cannot be read as one answer. */
  | { kind: 'unclear'; reason: string };

export type Verdict =
  /** Each side holds only what the other one lacks. */
  | { agrees: true } | { agrees: false; inArticle: string[]; inModel: string[] }
  /** The values of the model, as a proposal. */
  | { open: string[] }
  | { notComparable: string };

/** An article as it is compared: a proposal that waits for a decision does not count. */
export const articleDoc = (text: string): Doc => parseDoc(resolveCritic(text, 'reject'));

type Definition = Extract<Construct, { type: 'choice' | 'fill' | 'prop' }>;

/** Every definition with this id, in order; null for one that cannot be read. A construct without its closing brace is none: core tells no id of it. */
function definitionsIn(blocks: readonly DocBlock[], id: string): (Definition | null)[] {
  return blocks.flatMap((b) => {
    const text = notationText(b);
    return constructIds(text).filter((c) => c.kind !== 'measure' && c.id === id).map((c) => {
      try {
        // `at` is where the id stands, behind `{kind#`
        return parseConstruct(text.slice(c.at - c.kind.length - 2, c.end + 1)) as Definition;
      } catch (e) {
        if (!(e instanceof NotationError)) throw e;
        return null;
      }
    });
  });
}

const OPS = new Map<string, '=' | '<=' | '>='>([
  ['', '='], ['=', '='], ['<=', '<='], ['&lt;=', '<='], ['≤', '<='], ['>=', '>='], ['&gt;=', '>='], ['≥', '>='],
]);

const optionsOf = (c: Definition) => (c.type === 'fill' ? [] : c.model.options);

function answerIn(c: Definition | null): Answer {
  if (!c) return { kind: 'unclear', reason: 'the definition in the article cannot be read' };
  const options = optionsOf(c);
  const offered = options.map((o) => o.label);
  const open: Answer = { kind: 'open', offered };
  const at = new Map(c.type === 'choice' ? [] : c.model.attrs);
  const unit = at.get('unit') || null;
  // an `op` beside options is not printed, and does not count
  if (c.type === 'choice' || options.length) {
    const sel = c.type === 'fill' ? null : c.model.sel;
    const selected = options.filter((o) => sel?.includes(o.key)).map((o) => o.label);
    return selected.length ? { kind: 'options', selected, offered, unit } : open;
  }
  const text = c.model.value ?? (c.type === 'prop' ? at.get('value') : null);
  if (!text || !plainValue(text).trim()) return open;
  const op = OPS.get(at.get('op') ?? '');
  return op ? { kind: 'value', text, unit, op } : { kind: 'unclear', reason: `has the op '${at.get('op')}', which is not read` };
}

/** What two definitions of one id have to share: what is offered is not what is answered. */
const answered = (a: Answer): string => JSON.stringify(a.kind === 'options' ? [a.selected, a.unit] : a.kind === 'open' ? a.kind : a);

/** Null: the article has no choice, fill or property with this id. */
export function answerOf(d: Doc, construct: string): Answer | null {
  const [first, ...rest] = definitionsIn(printedBlocks(d), construct).map(answerIn);
  if (!first) {
    const elsewhere = definitionsIn(allBlocks(d), construct);
    const read = elsewhere.find((c) => c !== null);
    return elsewhere.length ? { kind: 'open', offered: read ? optionsOf(read).map((o) => o.label) : [] } : null;
  }
  if (rest.every((a) => answered(a) === answered(first))) return first;
  return { kind: 'unclear', reason: 'stands more than once in the article, with different answers' };
}

/** A value of one side: as it is compared (`text`, or `number` in `unit`) and as it is reported (`shown`). */
interface Term { text: string; number: number | null; unit: string | null; shown: string; empty?: boolean }

const withUnit = (number: number, unit: string | null): string => (unit ? `${number} ${unit}` : String(number));

const LENGTHS = new Map([['mm', 1], ['cm', 10], ['m', 1000]]);

/** A number, and what may be its unit behind it: `93 cm`, `35dB`. */
const QUANTITY = new RegExp(`^(-?${NUMBER})(\\s*)([\\p{L}%°€]\\S*)?$`, 'u');
/** A text of the model that may be a number, as '1.000' is one or a thousand there. */
const MAY_BE_NUMBER = new RegExp(`^-?${NUMBER}$`);

/**
 * A text of the article, in the spelling of the list of the property. `unit`: what a number without one of its own is
 * in; `model`: that of the property. `bare`: a number without any unit is one too.
 */
function articleTerm(p: Property | null, raw: string, unit: string | null, model: string | null, bare = false): Term {
  const plain = plainValue(raw).normalize('NFC').trim();
  const text = plainValue(spelled(p ?? undefined, plain).text).normalize('NFC');
  // codes are texts: the values of a list, and what has a superscript, which the plain text loses
  const code = p?.values || /<sup[ \t]*>/i.test(raw) || meansEmpty(p ?? undefined, plain);
  const [, digits, blank, own] = (!code && QUANTITY.exec(joinThousands(plain))) || [];
  // against the digits, only a length or the unit that is asked for is a unit: '930x2115' and '3M' are texts. A length is written exactly
  const asked = (u: string | null): boolean => own === u || (u !== null && !LENGTHS.has(fold(u)) && fold(own!) === fold(u));
  const isUnit = own === undefined || !!blank || LENGTHS.has(own) || asked(unit) || asked(model);
  const beside = own ?? unit;
  // a number of the article is read as the format says (section 6.6): '1.125' is a thousand and more
  const read = digits !== undefined && isUnit && (beside !== null || bare) ? readNumber(digits) : null;
  const number = read && Number(`${read.sign}${read.whole}.${read.decimals}`);
  return { text, number, unit: beside, shown: number === null ? text : withUnit(number, beside) };
}

/** Whether the article gives a value that is no number. */
export const saysNoNumber = (a: Answer, p: Property | null, unit: string | null): boolean =>
  a.kind === 'value' && articleTerm(p, a.text, a.unit, unit, true).number === null;

/** What the model has to say. Where the article offers an option for "no value", an element without one stands for it. */
function modelTerms(a: Answer | null, p: Property | null, unit: string | null, values: readonly PropertyValue[]): Term[] {
  const none = a?.kind === 'options' || a?.kind === 'open' ? a.offered.find((label) => meansEmpty(p ?? undefined, plainValue(label))) : undefined;
  return values.flatMap((v) => {
    if (v.state === 'empty') return none === undefined ? [] : [{ ...articleTerm(p, none, null, unit), empty: true }];
    // a value that the list lacks has its own report
    if (v.state !== 'value' || !v.known) return [];
    const text = plainValue(v.text).normalize('NFC');
    // without a unit a number is shown as the model writes it: '01' stays
    return [{ text, number: v.number, unit, shown: v.number !== null && unit ? withUnit(v.number, unit) : text }];
  });
}

/** Lengths stand in order whatever their unit. */
const size = (t: Term): number | null => (t.number === null ? null : t.number * (LENGTHS.get(fold(t.unit ?? '')) ?? 1));

const ascending = (a: Term, b: Term): number => {
  const [x, y] = [size(a), size(b)];
  if (x !== null && y !== null && x !== y) return x - y;
  if ((x === null) !== (y === null)) return x !== null ? -1 : 1;
  return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
};

/** Each value once, in the order of the list of the property, else ascending. */
function inOrder(p: Property | null, terms: readonly Term[]): string[] {
  const list = [...(p?.values?.keys() ?? [])].map((v) => plainValue(v).normalize('NFC'));
  const place = (t: Term): number => (list.includes(t.text) ? list.indexOf(t.text) : list.length);
  const once = new Map<string, string>();
  for (const t of [...terms].sort((a, b) => place(a) - place(b) || ascending(a, b))) once.set(fold(t.shown), t.shown);
  return [...once.values()];
}

/** The different values of the model, written and ordered as a comparison does; '' last for none. A value that the list lacks is one too. */
export function differentValues(p: Property | null, unit: string | null, values: readonly PropertyValue[]): string[] {
  const listed = values.map((v) => (v.state === 'value' ? { ...v, known: true } : v));
  const shown = inOrder(p, modelTerms(null, p, unit, listed));
  return values.some((v) => v.state === 'empty') ? [...shown, ''] : shown;
}

/** Numbers agree within the noise of a conversion. */
const near = (x: number, y: number): boolean => Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y));

const sameText = (a: Term, b: Term): boolean => fold(a.text) === fold(b.text);

const verdict = (inArticle: string[], inModel: string[]): Verdict =>
  (inArticle.length || inModel.length ? { agrees: false, inArticle, inModel } : { agrees: true });

/** What to multiply a number of the article and one of the model by; null where their units cannot be compared. */
function factors(article: string | null, model: string | null): [number, number] | null {
  const [a, m] = [fold(article ?? ''), fold(model ?? '')];
  const [x, y] = [LENGTHS.get(a), LENGTHS.get(m)];
  if (x && y) return [x, y];
  return a === m ? [1, 1] : null;
}

const notNumber = (article: string, model: Term): string => `the article says '${article}' and the model '${model.text}': one is a number, the other is not`;
const otherUnit = (article: Term, model: Term): string => `the article is in ${article.unit ?? 'no unit'} and the model in ${model.unit ?? 'no unit'}`;

/** Equal texts agree before anything is read as a number; not a number that has a unit on one side: it is more than its digits. */
const equal = (article: Term, found: Term): boolean =>
  sameText(article, found) && (found.number === null || (found.unit === null && (article.number === null || article.unit === null)));

/** Whether a selected label and a value of the model are one; a text where that cannot be told, with why. */
function matches(label: Term, found: Term): boolean | string {
  // every label for "no value" stands for an element without one
  if (found.empty) return label.empty ?? false;
  if (equal(label, found)) return true;
  if (label.number === null) return sameText(label, found);
  if (found.number === null) {
    if (MAY_BE_NUMBER.test(found.text)) return notNumber(label.shown, found);
    // '93 cm' of a property without unit may well be the '930 mm' of the article
    if (found.unit !== null || label.unit === null || !/^-?\d/.test(found.text)) return false;
    return `the article says '${label.shown}' and the model '${found.text}', which is not read as a number without a unit of the property`;
  }
  const scale = factors(label.unit, found.unit);
  return scale ? near(label.number * scale[0], found.number * scale[1]) : otherUnit(label, found);
}

type Options = Extract<Answer, { kind: 'options' }>;

function compareOptions(a: Options, p: Property | null, unit: string | null, model: readonly Term[], unreadable: boolean): Verdict {
  const selected = a.selected.map((raw) => {
    // a bare label is a number in the unit of the property
    const term = articleTerm(p, raw, a.unit ?? unit, unit);
    return { ...term, empty: meansEmpty(p ?? undefined, term.text) };
  });
  const lacked = model.filter((t) => !selected.some((s) => matches(s, t) === true));
  // a value that might be a selected one is no difference
  const why = lacked.flatMap((t) => selected.map((s) => matches(s, t))).find((m) => typeof m === 'string');
  if (why !== undefined) return { notComparable: why };
  const missing = unreadable ? [] : selected.filter((s) => !model.some((t) => matches(s, t) === true));
  return verdict(inOrder(p, missing), inOrder(p, lacked));
}

const SIGNS = { '<=': '≤ ', '>=': '≥ ', '=': '' };

function compareValue(a: Extract<Answer, { kind: 'value' }>, p: Property | null, unit: string | null, model: readonly Term[], unreadable: boolean): Verdict {
  const limit = a.op !== '=';
  const wanted = articleTerm(p, a.text, a.unit, unit, unit !== null || limit);
  const shown = SIGNS[a.op] + wanted.shown;
  const rest = model.filter((t) => !equal(wanted, t));
  if (!rest.length) return { agrees: true };
  // without a unit on either side, what is no limit is a code
  const counted = !p?.values && (limit || unit !== null || wanted.unit !== null);
  const other = counted ? rest.find((t) => (t.number === null) !== (wanted.number === null)) : undefined;
  if (other) return { notComparable: notNumber(a.text, other) };
  const number = counted ? wanted.number : null;
  const scale = number === null ? null : factors(wanted.unit, unit);
  if (number !== null && !scale) return { notComparable: otherUnit(wanted, rest[0]!) };
  const holds = (t: Term): boolean => {
    if (!scale) return sameText(wanted, t);
    const [limited, found] = [number! * scale[0], t.number! * scale[1]];
    return near(limited, found) || (a.op === '<=' && found < limited) || (a.op === '>=' && found > limited);
  };
  const wrong = inOrder(p, rest.filter((t) => !holds(t)));
  if (!wrong.length) return { agrees: true };
  if (limit) return number === null ? { notComparable: `the article says '${shown}', and '${wrong[0]}' is not a number` } : verdict([shown], wrong);
  // the value of the article may stand on an element that could not be read
  return verdict(unreadable || model.some((t) => equal(wanted, t) || holds(t)) ? [] : [shown], wrong);
}

/** `unit` is that of the values of the model: the one of the property, or mm for a built-in size. */
export function compareAnswer(a: Answer, p: Property | null, unit: string | null, values: readonly PropertyValue[]): Verdict {
  if (a.kind === 'unclear') return { notComparable: a.reason };
  const model = modelTerms(a, p, unit, values);
  if (a.kind === 'open') return { open: inOrder(p, model) };
  if (!model.length) return { notComparable: 'the model gives no value to compare' };
  const unreadable = values.some((v) => v.state === 'unreadable');
  return a.kind === 'value' ? compareValue(a, p, unit, model, unreadable) : compareOptions(a, p, unit, model, unreadable);
}
