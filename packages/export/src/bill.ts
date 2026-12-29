// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The bill of quantities of a project as data: a row for each lot, section and article of the outline, and
// what is wrong or missing. What is not certain stays empty and has an issue. It knows nothing of a file format:
// a layout, such as that of e-Procurement, prints the rows.
import { hasCriticOpener } from 'openspecs-core/critic';
import { splitFrontMatter } from 'openspecs-core/frontmatter';
import { eachMeasure, isLumpSum, keysOf, measureUse } from 'openspecs-core/measure';
import { ArticleError, notationText } from 'openspecs-core/model/blocks';
import { allBlocks, hasFlag, isDiv, parseDoc, type Doc, type DocDiv } from 'openspecs-core/model/doc';
import { BETWEEN_VARIANTS, shownOf, variantGroups } from 'openspecs-core/model/variants';
import { parseConstruct } from 'openspecs-core/notation/constructs';
import { constructSpans } from 'openspecs-core/notation/scan';
import { NATURES, OFFICE_CODES, UNITS, type Codes } from 'openspecs-core/office';
import { readError } from 'openspecs-core/readable';
import { mdPlain, plainRun } from 'openspecs-core/render/runs';
import type { Run } from 'openspecs-core/render/types';
import { computeNumbers, flatNodes, issue, manualNumbers, projectChecks, whyExcluded, type ArticleEntry, type ArticleIndex, type Issue, type IssueCode, type Outline, type QtyLine } from 'openspecs-project';
import { OpenMarkError, type TitleOwner } from './render/article.ts';
import { constructPrinter, ELLIPSIS } from './render/constructs.ts';
import { settled } from './render/document.ts';

export interface BillRow {
  /** As printed: the number of an article, by position or set by hand; the own code of a lot or section, else its position. */
  number: string;
  /** 1 for a lot. */
  level: number;
  /** The code of the article in the library it comes from; '' for another row. */
  code: string;
  /** By language, one line without signs of Markdown. A language that is missing has no key. */
  title: Record<string, string>;
  /** Of an article, by language: its title, its properties, its choices. */
  description: Record<string, string>;
  /** Key of the measurement in use (`QF`, `PM`); null for an unknown one. */
  nature: string | null;
  /** Key, or the unit as written when it is not known. */
  unit: string | null;
  /** The sum of the quantity lines for the measurement in use, to 4 decimals; 1 for a lump sum without lines. */
  quantity: number | null;
  /** 1 for a sum to justify, whose quantity is its amount; the tenderer gives the others. */
  unitPrice: number | null;
}

export interface Bill { rows: BillRow[]; issues: Issue[] }

const PROJECT = '_project.yaml';
/** Every blank, and the control characters that part lines; U+FEFF is a character, though `\s` has it. */
const oneLine = (s: string): string => s.replace(/(?:[^\S\uFEFF]|[\x1c-\x1f\x85])+/g, ' ').replace(/^ | $/g, '');
const textOf = (runs: readonly Run[]): string => runs.map((r) => r.text).join('');
const titleText = (md: string, of: string | TitleOwner): string => oneLine(mdPlain(settled(md, of)));

/** The groups of variants of which nothing prints: none is selected and none is the default. */
function unselected(d: Doc): string[][] {
  return d.rubrics
    .flatMap((r) => variantGroups(r.items, (it) => isDiv(it) && it.kind === 'variant', (it) => !isDiv(it) && BETWEEN_VARIANTS.has(it.kind)) as DocDiv[][])
    .filter((g) => !shownOf(g, hasFlag).length).map((g) => g.map((v) => v.id));
}

/** The properties of an article, then its choices, as one text; and the ids of those that print « … ». */
function decisions(d: Doc, lang: string): { text: string; open: string[] } {
  const { chosen, prop } = constructPrinter({ lang, base: false, blank: () => [plainRun(ELLIPSIS)] });
  const props: [string, string][] = [];
  const choices: [string, string][] = [];
  for (const text of allBlocks(d).map(notationText)) {
    for (const { kind, start, end } of constructSpans(text)) {
      if (kind !== 'prop' && kind !== 'choice') continue;
      const c = parseConstruct(text.slice(start, end));
      if (c.type === 'prop') props.push([c.model.id, textOf(prop(c.model, true))]);
      else if (c.type === 'choice') choices.push([c.model.id, textOf(chosen('choice', c.model))]);
    }
  }
  const all = [...props, ...choices];
  return { text: oneLine(all.map(([, t]) => t).join('; ')), open: all.filter(([, t]) => t.includes(ELLIPSIS)).map(([id]) => id) };
}

/** An article file as a model, or why it is not read. Throws OpenMarkError for a mark to review. */
function readArticle(text: string | null, id: string): Doc | string {
  if (text === null) return 'it cannot be opened';
  const md = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (hasCriticOpener(splitFrontMatter(md).body)) throw new OpenMarkError(id);
  const bad = readError(md);
  if (bad) return `line ${bad.line}: ${bad.message}`;
  try {
    return parseDoc(md);
  } catch (e) {
    if (!(e instanceof ArticleError)) throw e;
    return e.message;
  }
}

const byPlace = (a: QtyLine, b: QtyLine): number => (a.source < b.source ? -1 : a.source > b.source ? 1 : a.line - b.line);

/**
 * The bill of `p`. `read` gives the text of an article file, null when it cannot be opened; `lines`: `latestQuantities`.
 * The text of a lot is no article to be priced: it has no row of its own. Throws OpenMarkError for a mark to review
 * in an article or in a title, as the document does. Lines for an article that is not in the project, and measured
 * articles without a line, are told by `projectChecks`; the bill only tells of a fixed sum in euro that has none.
 */
export function billOfQuantities(p: Outline, index: ArticleIndex, read: (rel: string) => string | null, lines: readonly QtyLine[], codes: Codes = OFFICE_CODES): Bill {
  const rows: BillRow[] = [];
  const issues: Issue[] = [];
  const texts = new Map<string, string | null>();
  const textOnce = (rel: string): string | null => {
    if (!texts.has(rel)) texts.set(rel, read(rel));
    return texts.get(rel)!;
  };
  const numbers = computeNumbers(p, manualNumbers(index));
  const otherFormat = new Set(index.warnings.flatMap((w) => (w.kind === 'format-file' ? [w.rel] : [])));
  const linesOf = new Map<string, QtyLine[]>();
  for (const l of [...lines].sort(byPlace)) {
    const own = linesOf.get(l.articleId);
    if (own) own.push(l);
    else linesOf.set(l.articleId, [l]);
  };
  const languageIssues = new Map(projectChecks(p, index, textOnce, [], codes).flatMap((i) => (i.code === 'E-MEASURE-LANG' ? [[i.article!, i] as const] : [])));

  const section = (row: BillRow, title: Record<string, string>, owner: TitleOwner, name: string): void => {
    for (const [lang, text] of Object.entries(title)) if (text) row.title[lang] = titleText(text, owner);
    if (!Object.keys(title).length) return;
    for (const lang of p.languages) if (!title[lang]) issues.push(issue('W-LANG-MISSING', `${name}: no ${lang} title`, { file: PROJECT }));
  };

  const article = (row: BillRow, id: string): void => {
    const entry = index.byId.get(id);
    const file = entry?.mainRel;
    if (!entry || !file) {
      issues.push(issue('E-ARTICLE-MISSING', `${id}: no article file ${entry ? 'in its main language' : 'in the project'}`, { article: id, file: entry?.files[0]?.rel ?? PROJECT }));
      return;
    }
    const docs = new Map(entry.files.map(({ rel }) => [rel, otherFormat.has(rel) ? 'it is not in format 1.x' : readArticle(textOnce(rel), id)]));
    row.code = oneLine(String(entry.meta.base_code ?? ''));
    for (const { rel, lang } of entry.files) {
      const doc = docs.get(rel)!;
      const title = titleText(entry.title[lang] ?? '', id);
      if (typeof doc !== 'string') {
        const { text, open } = decisions(doc, lang);
        row.title[lang] = title;
        row.description[lang] = text ? `${title}; ${text}` : title;
        if (open.length) issues.push(issue('W-PROP-UNFILLED', `${id} (${lang}): undecided, printed as '${ELLIPSIS}': ${open.join(', ')}`, { article: id, file: rel }));
      } else if (rel !== file) issues.push(issue('W-LANG-MISSING', `${id}: the ${lang} file cannot be read, ${doc}`, { article: id, file: rel }));
    }
    for (const lang of p.languages) if (!entry.files.some((f) => f.lang === lang)) issues.push(issue('W-LANG-MISSING', `${id}: no ${lang} file`, { article: id, file }));
    const main = docs.get(file)!;
    if (typeof main === 'string') {
      issues.push(issue('E-ARTICLE-MISSING', `${id}: the article cannot be read, ${main}`, { article: id, file }));
      return;
    }
    const inLanguages = languageIssues.get(id);
    if (inLanguages) issues.push(issue('E-MEASURE-LANG', inLanguages.message, { article: id, file }));
    for (const ids of unselected(main)) issues.push(issue('W-VARIANT-UNSELECTED', `${id}: no variant selected and no default among ${ids.join(', ')}`, { article: id, file }));
    measure(row, entry, file, main);
  };

  /** Nature, unit and quantity of the measurement in use. */
  const measure = (row: BillRow, { id }: ArticleEntry, file: string, doc: Doc): void => {
    const tell = (code: IssueCode, message: string): void => { issues.push(issue(code, `${id}: ${message}`, { article: id, file })); };
    const own = linesOf.get(id) ?? [];
    const left = own.length ? `; ${own.length} quantity ${own.length > 1 ? 'lines' : 'line'} excluded` : '';
    // a sum to justify is counted in euro, also when nobody wrote so
    for (const b of allBlocks(doc)) eachMeasure(b, (m) => (!m.unit && keysOf(m, codes).nature === 'SAJ' ? { ...m, unit: 'EUR' } : m));
    const { used, clash } = measureUse(doc);
    if (clash.length) {
      tell('E-MEASURE', `what is selected leads to several measurements, ${[...new Set(clash.map((m) => m.id))].join(', ')}: none is in use; nature, unit and quantity left empty${left}`);
      return;
    }
    if (!used) {
      tell('W-EPROC-NOMEASURE', `no measurement; nature, unit and quantity left empty${left}`);
      return;
    }
    const { unit, nature } = keysOf(used, codes);
    if (NATURES.some((n) => n.key === nature)) row.nature = nature;
    else tell('E-EPROC-NATURE', nature ? `unknown nature '${nature}'` : `measurement '${used.id}' has no nature`);
    if (nature === 'PM') {
      if (own.length) tell('I-QTY-UNSELECTED', `measurement '${used.id}' is for memory (PM)${left}`);
      return;
    }
    row.unit = unit;
    if (!UNITS.some((u) => u.key === unit)) tell('E-EPROC-UNIT', unit ? `'${unit}' is not an e-Procurement unit` : `measurement '${used.id}' has no unit`);
    if (nature === 'SAJ') row.unitPrice = 1;

    const counted: QtyLine[] = [];
    let refused = false;
    for (const l of own) {
      const no = whyExcluded(doc, l, codes);
      if (!no) counted.push(l);
      else {
        tell(no.code, `quantity line (${l.source} line ${l.line}) ${no.why}; excluded`);
        refused ||= no.code !== 'I-QTY-UNSELECTED';
      }
    }
    if (counted.length) row.quantity = Number(counted.reduce((sum, l) => sum + l.quantity, 0).toFixed(4));
    // a line that is refused may have been meant for the lump sum
    else if (isLumpSum(used, codes)) row.quantity = refused ? null : 1;
    else if (!own.length && unit === 'EUR' && nature === 'QF') tell('W-QTY-MISSING', 'no quantity line; quantity left empty');
  };

  for (const { node, lot, level, number } of flatNodes(p)) {
    const row: BillRow = { number: node.code || number, level, code: '', title: {}, description: {}, nature: null, unit: null, quantity: null, unitPrice: null };
    rows.push(row);
    if (node === lot) section(row, lot.title, { kind: 'lot', key: lot.key }, `lot ${lot.key}`);
    else if (node.article) {
      row.number = numbers.get(node.article)!;
      article(row, node.article);
    } else section(row, node.title ?? {}, { kind: 'node', number }, `node ${number}`);
  }
  return { rows, issues };
}
