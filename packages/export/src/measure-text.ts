// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether the rubric `measure` prints another unit or nature than the measurement in use (`E-MEASURE-TEXT`; format 1.0,
// section 7; shared cases: `conformance/measure-text`), and whether it tells them in text alone (`isUnsettled`).
// A measurement prints its unit, method and nature itself. Where somebody typed or kept them as text beside it
// (« Unité de mesure : m² »), what prints after the choices made is compared with these. Only a text that leaves no
// doubt counts: one unit, or one nature, in words that are known. An open choice, a second unit, a unit for a part of
// the work (« m³ pour le béton ») or an unknown word: nothing is said. The words are French and Dutch.
import { eachMeasure, keysOf, listMeasures, measureUse, MEASURE_RUBRIC, type MeasureUse } from 'openspecs-core/measure';
import { ArticleError } from 'openspecs-core/model/blocks';
import { allBlocks, parseDoc, writeDoc, type Doc } from 'openspecs-core/model/doc';
import { NATURE_ALIASES, NATURES, OFFICE_CODES, UNITS, type Codes, type TableEntry } from 'openspecs-core/office';
import { OpenMarkError, renderArticle } from './render/article.ts';

type What = 'unit' | 'nature';
type Lang = 'fr' | 'nl';
/** By unit and nature the word that prints and the key in the data, where they are not the same. */
export type TextDiffers = Partial<Record<What, [text: string, key: string]>>;

const label = (words: string): RegExp => new RegExp(`^\\s*(?:${words})\\s*:\\s*(.*)`, 'isu');
const LABELS: readonly [What | null, Lang, RegExp][] = [
  ['unit', 'fr', label('unité de mesure')], ['unit', 'nl', label('meeteenheid')],
  ['nature', 'fr', label('nature du marché')], ['nature', 'nl', label('aard van (?:de )?overeenkomst')],
  [null, 'fr', label('code de mesurage|meetcode')],
];

const LABEL_WORDS = String.raw`(?:unité de mesure|meeteenheid|nature du marché|aard van (?:de )?overeenkomst|code de mesurage|meetcode)(?![\p{L}\p{N}_])`;
const LABELLED = new RegExp(LABEL_WORDS, 'iu');
const STARTS_LABELLED = new RegExp(String.raw`^[^\p{L}\p{N}_]*${LABEL_WORDS}`, 'iu');

/** How clauses write a unit beside its code and name in the table; a lump sum (fft) is counted in euro. */
const UNIT_WORDS: Record<Lang, Record<string, string>> = {
  fr: { m2: 'm2', m3: 'm3', dm2: 'dm2', dm3: 'dm3', pc: 'st', pce: 'st', pièces: 'st', ml: 'lm', heures: 'u', jours: 'd', '€': 'EUR', fft: 'EUR' },
  nl: { m2: 'm2', m3: 'm3', dm2: 'dm2', dm3: 'dm3', stuks: 'st', m1: 'm', 'lopende m': 'lm', '€': 'EUR' },
};
const NATURE_WORDS = { 'som over geheel': 'PG', 'som over het geheel': 'PG' };

const NUMBERS = /^(?:\d+\s*[.,]\s*(?:et(?![\p{L}\d])\s*|en(?![\p{L}\d])\s*)?)*/iu;
const REST = String.raw`(?=\s*(?:$|[.,(])|\s+(?:compris|inclus|inbegrepen)(?![\p{L}\d]))`; // not « m³ pour le béton »
const BLANK = /^[\s.,(]*…/;
const ALTERNATIVE = /^(?:\d+\s*[.,]|\[|…|[-–—](?:\s|$)|(?:option|optie|choix|keuze|soit|ou|of|ofwel)(?![\p{L}\d]))/iu;

const names = (table: readonly TableEntry[], lang: Lang): [string, string][] => table.flatMap((e) => [e[lang], e[`${lang}_label`]].map((x): [string, string] => [x.toLowerCase(), e.key]));
const pattern = (words: Iterable<string>): string => `(?:${[...words].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')})`;

/** The words for a unit or a nature, and what a text says with them. */
class Words {
  private readonly value: RegExp;
  private readonly any: RegExp;
  constructor(private readonly words: ReadonlyMap<string, string>, before = '', after = '') {
    const one = pattern(words.keys());
    this.value = new RegExp(`^${before}(${one})${after}${REST}`, 'iu');
    this.any = new RegExp(String.raw`(?<![\p{L}\p{N}_/])${one}(?![\p{L}\p{N}_/'’])`, 'giu');
  }

  starts(text: string): boolean {
    const bare = text.replace(/^(?:par|per)\s+/i, '');
    return [...bare.matchAll(this.any)][0]?.index === 0;
  }

  /** The word and its key of a text that says one of them, and nothing else that could count. */
  key(text: string): [string, string] | null {
    const m = this.value.exec(text);
    if (!m || BLANK.test(text.slice(m[0].length))) return null;
    const key = this.words.get(m[1]!.toLowerCase())!;
    return [...text.matchAll(this.any)].every(([x]) => this.words.get(x.toLowerCase()) === key) ? [m[1]!, key] : null;
  }
}

const unitWords = (lang: Lang): Words => new Words(new Map([...names(UNITS, lang), ...Object.entries(UNIT_WORDS[lang])]), String.raw`(?:par\s+|per\s+)?`);
const NATURE_CODES: [string, string][] = [...NATURES.flatMap((e): [string, string][] => [[e.fr, e.key], [e.nl, e.key]]), ...Object.entries(NATURE_ALIASES)];
const natureWords = new Words(
  new Map([...NATURE_CODES.map(([w, k]): [string, string] => [w.toLowerCase(), k]), ...names(NATURES, 'fr'), ...names(NATURES, 'nl'), ...Object.entries(NATURE_WORDS)]),
  '', String.raw`(?:\s*\(${pattern(NATURE_CODES.map(([w]) => w))}\))?`,
);
const WORDS = { unit: { fr: unitWords('fr'), nl: unitWords('nl') }, nature: { fr: natureWords, nl: natureWords } };

/** The unit and the nature that the lines print, where they leave no doubt. */
function said(lines: readonly string[]): TextDiffers {
  const found: Record<What, ([string, string] | null)[]> = { unit: [], nature: [] };
  let what: What | null = null;
  let words: Words | null = null;
  let isOpen = false;
  for (const printed of lines) {
    let line = printed.replace(/\s+/g, ' ').trim();
    for (const [w, lang, re] of LABELS) {
      const m = re.exec(line);
      if (!m) continue;
      [what, words, isOpen, line] = [w, w && WORDS[w][lang], true, m[1]!];
      break;
    }
    if (!what || !words) continue;
    const text = line.replace(NUMBERS, '');
    if (!text) continue; // the value stands below
    // behind a value, a line that is neither another nor an alternative explains it
    if (!isOpen && !ALTERNATIVE.test(line) && !words.starts(text)) continue;
    found[what].push(words.key(text));
    isOpen = false;
  }
  const out: TextDiffers = {};
  for (const k of ['unit', 'nature'] as const) {
    const [first] = found[k];
    if (first && found[k].every((x) => x?.[1] === first[1])) out[k] = first;
  }
  return out;
}

/** What the rubric `measure` of a project article prints, without its measurements: a line for each paragraph and item, with its number. */
function printedLines(md: string): string[] {
  const doc = parseDoc(md);
  doc.rubrics = doc.rubrics.filter((r) => r.key === MEASURE_RUBRIC);
  for (const b of allBlocks(doc)) eachMeasure(b, (m) => ({ ...m, method: '', unit: null, nature: null }));
  const { blocks } = renderArticle(writeDoc(doc), { lang: 'fr', refs: new Map(), articleId: '' });
  return blocks.flatMap((b) => (b.kind === 'para' || b.kind === 'item' ? [`${b.kind === 'item' ? b.label : ''} ${b.runs.map((r) => r.text).join('')}`] : []));
}

/** A running metre is a metre: which of the two a clause writes is no contradiction. */
const isSame = (what: What, a: string, b: string): boolean => a === b || (what === 'unit' && [a, b].every((x) => x === 'm' || x === 'lm'));

/** Where the text of a project article and its measurement in use (`use`) are certainly not the same; empty when nothing is certain. */
export function textDiffers(md: string, use: Pick<MeasureUse, 'used' | 'open'> = measureUse(parseDoc(md)), codes: Codes = OFFICE_CODES): TextDiffers {
  if (!use.used || use.open) return {};
  let text: TextDiffers;
  try {
    text = said(printedLines(md));
  } catch (e) {
    if (e instanceof OpenMarkError || e instanceof ArticleError) return {}; // a mark to review: the text is not settled
    throw e;
  }
  const data = keysOf(use.used, codes);
  const out: TextDiffers = {};
  for (const [k, table] of [['unit', UNITS], ['nature', NATURES]] as const) {
    const key = data[k];
    if (text[k] && key && table.some((e) => e.key === key) && !isSame(k, text[k][1], key)) out[k] = [text[k][0], key];
  }
  return out;
}

/** Does the rubric of an article tell how to measure in published text alone? The conversion leaves the text where it does not say for certain which unit, method and nature go together. */
export function isUnsettled(md: string): boolean {
  if (!LABELLED.test(md)) return false; // most articles: nothing to read
  let doc: Doc;
  try {
    doc = parseDoc(md);
  } catch (e) {
    if (e instanceof ArticleError) return false;
    throw e;
  }
  const blocks = doc.rubrics.filter((r) => r.key === MEASURE_RUBRIC).flatMap((r) => allBlocks({ ...doc, rubrics: [r] }));
  return blocks.some((b) => STARTS_LABELLED.test(b.raw)) && !listMeasures(doc).length;
}
