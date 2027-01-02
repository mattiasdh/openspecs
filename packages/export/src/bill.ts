// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The bill of quantities of a project as data: a row for each lot, section and article of the outline, and for
// each sub-post of an article, and what is wrong or missing. What is not certain stays empty and has an issue.
// It knows nothing of a file format: a layout, such as that of e-Procurement, prints the rows.
import { textOf as metaText } from 'openspecs-core/meta';
import { eachMeasure, isLumpSum, keysOf, measureUse } from 'openspecs-core/measure';
import { ArticleError } from 'openspecs-core/model/blocks';
import { allBlocks, parseDoc, type Doc } from 'openspecs-core/model/doc';
import { NotationError } from 'openspecs-core/notation/notation';
import { NATURES, OFFICE_CODES, UNITS, type Codes } from 'openspecs-core/office';
import { mdPlain, plainRun } from 'openspecs-core/render/runs';
import type { Run } from 'openspecs-core/render/types';
import { computeNumbers, flatNodes, issue, labelKey, letterPlace, manualNumbers, outlineIssues, projectChecks, whyExcluded, type ArticleEntry, type ArticleIndex, type IssueCode, type Outline, type ProjectIssue, type QtyLine } from 'openspecs-project';
import { renderArticle, type TitleOwner } from './render/article.ts';
import { constructPrinter, ELLIPSIS } from './render/constructs.ts';
import { settled } from './render/document.ts';

export interface BillRow {
  /** As printed: the number of an article, by position or set by hand; the own code of a lot or section, else its position. */
  number: string;
  /** 1 for a lot. */
  level: number;
  /** The id of the article, also in the rows of its sub-posts; '' for another row. */
  article: string;
  /** The letter of a sub-post; null for every other row. */
  post: string | null;
  /** The code of the article in the library it comes from; '' for another row. */
  code: string;
  /** By language, one line without signs of Markdown. A language that is missing has no key. */
  title: Record<string, string>;
  /** Of an article, by language: its title, then its properties and choices that the specification prints. Of a sub-post, as `title`. */
  description: Record<string, string>;
  /** Key of the measurement in use (`QF`, `PM`); null for an unknown one. */
  nature: string | null;
  /** Key, or the unit as written when it is not known. */
  unit: string | null;
  /**
   * The sum of the quantity lines for the measurement in use, to 4 decimals; 1 for a lump sum without lines. Null when one of its lines has an error: never a part of a sum.
   * An article with sub-posts has no nature, unit, quantity or unit price of its own: they stand in the rows of its sub-posts.
   */
  quantity: number | null;
  /** 1 for a sum to justify, whose quantity is its amount; the tenderer gives the others. */
  unitPrice: number | null;
}

export interface Bill { rows: BillRow[]; issues: ProjectIssue[] }

const PROJECT = '_project.yaml';
/** Every blank, and the control characters that part lines; U+FEFF is a character, though `\s` has it. */
const oneLine = (s: string): string => s.replace(/(?:[^\S\uFEFF]|[\x1c-\x1f\x85])+/g, ' ').replace(/^ | $/g, '');
const textOf = (runs: readonly Run[]): string => runs.map((r) => r.text).join('');
const titleText = (md: string, of: string | TitleOwner): string => oneLine(mdPlain(settled(md, of)));

/** What the bill takes from an article file. */
interface Read {
  doc: Doc;
  /** Its properties, then its choices, as one text: those that the project prints. */
  text: string;
  /** The ids of those that print « … ». */
  open: string[];
  /** The ids of each group of variants of which nothing prints. */
  unselected: string[][];
  /** What prints as proposed: the ids by kind. */
  unconfirmed: Record<string, string>;
}

/** An article file, or why it is not read. Throws OpenMarkError for a mark to review. */
function readArticle(source: string | null, id: string, lang: string, codes: Codes): Read | string {
  if (source === null) return 'it cannot be opened';
  const { chosen, prop } = constructPrinter({ lang, base: false, blank: () => [plainRun(ELLIPSIS)] });
  const props: [string, string][] = [];
  const choices: [string, string][] = [];
  try {
    const { gaps } = renderArticle(source, {
      lang, codes, refs: new Map(), articleId: id,
      onPrinted: (c) => {
        if (c.type === 'prop') props.push([c.model.id, textOf(prop(c.model, true))]);
        else choices.push([c.model.id, textOf(chosen('choice', c.model))]);
      },
    });
    const all = [...props, ...choices];
    return {
      doc: parseDoc(source),
      text: oneLine(all.map(([, t]) => t).join('; ')),
      open: all.filter(([, t]) => t.includes(ELLIPSIS)).map(([x]) => x),
      unselected: gaps.filter((g) => g.code === 'VARIANT_UNSELECTED').map((g) => g.detail.variants!.split(', ')),
      unconfirmed: gaps.find((g) => g.code === 'UNCONFIRMED')?.detail ?? {},
    };
  } catch (e) {
    if (!(e instanceof ArticleError || e instanceof NotationError)) throw e;
    return e.message;
  }
}

const byPlace = (a: QtyLine, b: QtyLine): number => (a.source < b.source ? -1 : a.source > b.source ? 1 : a.line - b.line);

/**
 * The bill of `p`, with every issue of the project, each once: those of `projectChecks` first, then those of the rows.
 * `read` gives the text of an article file, null when it cannot be opened; `lines`: `latestQuantities`. The text of
 * a lot is no article to be priced: it has no row of its own. Throws OpenMarkError for a mark to review in an
 * article or in a title, as the document does.
 */
export function billOfQuantities(p: Outline, index: ArticleIndex, read: (rel: string) => string | null, lines: readonly QtyLine[], codes: Codes = OFFICE_CODES): Bill {
  const rows: BillRow[] = [];
  const issues: ProjectIssue[] = [];
  /** Of the quantity lines that the bill looked at, the code it refused them with; null for one that counts. */
  const judged = new Map<QtyLine, IssueCode | null>();
  /** The quantity lines of the articles for memory: told together. */
  const forMemory = new Set<QtyLine>();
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
  /** Says how many lines go with an article that is not counted: none is dropped in silence. */
  const linesLeft = (id: string): string => {
    const n = linesOf.get(id)?.length ?? 0;
    return n ? `; ${n} quantity ${n > 1 ? 'lines' : 'line'} excluded` : '';
  };

  const section = (row: BillRow, title: Record<string, string>, owner: TitleOwner, name: string, about: Pick<ProjectIssue, 'lot' | 'node'>): void => {
    for (const [lang, text] of Object.entries(title)) if (text) row.title[lang] = titleText(text, owner);
    if (!Object.keys(title).length) return;
    for (const lang of p.languages) if (!title[lang]) issues.push(issue('W-LANG-MISSING', `${name}: no ${lang} title`, { file: PROJECT, lang, ...about }));
  };

  /** Fills the row of an article, and gives those of its sub-posts. */
  const article = (row: BillRow, id: string): BillRow[] => {
    const entry = index.byId.get(id);
    const file = entry?.mainRel;
    if (!entry || !file) {
      issues.push(issue('E-ARTICLE-MISSING', `${id}: no article file ${entry ? 'in its main language' : 'in the project'}${linesLeft(id)}`, { article: id, file: entry?.files[0]?.rel ?? PROJECT }));
      return [];
    }
    const docs = new Map(entry.files.map(({ rel, lang }) => [rel, otherFormat.has(rel) ? 'it is not in format 1.x' : readArticle(textOnce(rel), id, lang, codes)]));
    row.code = oneLine(metaText(entry.meta.base_code));
    for (const { rel, lang } of entry.files) {
      const doc = docs.get(rel)!;
      const title = titleText(entry.title[lang] ?? '', id);
      if (typeof doc !== 'string') {
        const { text, open } = doc;
        row.title[lang] = title;
        row.description[lang] = text ? `${title}; ${text}` : title;
        if (open.length) issues.push(issue('W-PROP-UNFILLED', `${id} (${lang}): undecided, printed as '${ELLIPSIS}': ${open.join(', ')}`, { article: id, file: rel, lang, ids: open }));
      } else if (rel !== file) issues.push(issue('W-LANG-MISSING', `${id}: the ${lang} file cannot be read, ${doc}`, { article: id, file: rel, lang }));
    }
    for (const lang of p.languages) if (!entry.files.some((f) => f.lang === lang)) issues.push(issue('W-LANG-MISSING', `${id}: no ${lang} file`, { article: id, file, lang }));
    const main = docs.get(file)!;
    if (typeof main === 'string') {
      issues.push(issue('E-ARTICLE-MISSING', `${id}: the article cannot be read, ${main}${linesLeft(id)}`, { article: id, file }));
      return [];
    }
    for (const ids of main.unselected) issues.push(issue('W-VARIANT-UNSELECTED', `${id}: no variant selected and no default among ${ids.join(', ')}`, { article: id, file, ids }));
    // the files of the languages can have other answers, and the bill prints them all; its measurement is that of
    // the main one, also when its rubric does not print
    const kinds = new Map<string, Set<string>>();
    const add = (kind: string, ids: string[]): void => {
      kinds.set(kind, new Set([...(kinds.get(kind) ?? []), ...ids]));
    };
    for (const d of docs.values()) if (typeof d !== 'string') for (const [kind, ids] of Object.entries(d.unconfirmed)) if (kind !== 'measure') add(kind, ids.split(', '));
    const { used, decided, open } = measureUse(main.doc);
    if (used && !decided && !open) add('measure', [used.id]);
    if (kinds.size) {
      const unconfirmed = Object.fromEntries([...kinds].map(([kind, ids]) => [kind, [...ids].join(', ')]));
      issues.push(issue('W-UNCONFIRMED', `${id}: printed as proposed, confirmed by nobody: ${Object.entries(unconfirmed).map(([kind, ids]) => `${kind} ${ids}`).join('; ')}`, { article: id, file, unconfirmed }));
    }
    return measure(row, entry, file, main.doc);
  };

  /** Nature, unit and quantity of the measurement in use, in the row of the article or, with sub-posts, in theirs. */
  const measure = (row: BillRow, { id }: ArticleEntry, file: string, doc: Doc): BillRow[] => {
    const tell = (code: IssueCode, message: string, more: Partial<ProjectIssue> = {}): void => {
      issues.push({ ...issue(code, `${id}: ${message}`, { article: id, file }), ...more });
    };
    const own = linesOf.get(id) ?? [];
    const left = linesLeft(id);
    // a sum to justify is counted in euro, also when nobody wrote so
    for (const b of allBlocks(doc)) eachMeasure(b, (m) => (!m.unit && keysOf(m, codes).nature === 'SAJ' ? { ...m, unit: 'EUR' } : m));
    const { used, clash } = measureUse(doc);
    if (clash.length) {
      const measures = [...new Map(clash.map((m) => [m.id, m])).values()];
      tell('E-MEASURE', `what is selected leads to several measurements, ${measures.map((m) => m.id).join(', ')}: none is in use; nature, unit and quantity left empty${left}`, { measures });
      return [];
    }
    if (!used) {
      tell('W-EPROC-NOMEASURE', `no measurement; nature, unit and quantity left empty${left}`);
      return [];
    }
    const { unit, nature } = keysOf(used, codes);
    if (NATURES.some((n) => n.key === nature)) row.nature = nature;
    else tell('E-EPROC-NATURE', nature ? `unknown nature '${nature}'` : `measurement '${used.id}' has no nature`, { measures: [used], ...(nature ? { unknown: nature } : {}) });
    if (nature === 'PM') {
      for (const l of own) forMemory.add(l);
      if (own.length) tell('I-QTY-UNSELECTED', `measurement '${used.id}' is for memory (PM)${left}`);
      return [];
    }
    row.unit = unit;
    if (!UNITS.some((u) => u.key === unit)) tell('E-EPROC-UNIT', unit ? `'${unit}' is not an e-Procurement unit` : `measurement '${used.id}' has no unit`, { measures: [used], ...(unit ? { unknown: unit } : {}) });
    if (nature === 'SAJ') row.unitPrice = 1;

    const counted: QtyLine[] = [];
    let refused = own.some((l) => l.twice);
    for (const l of own) {
      const no = whyExcluded(doc, l, codes);
      judged.set(l, no?.code ?? null);
      if (!no) counted.push(l);
      else {
        const wrong = no.code !== 'I-QTY-UNSELECTED';
        refused ||= wrong;
        tell(no.code, `quantity line (${l.source} line ${l.line}) ${no.why}; excluded${wrong ? ', and the quantity is left empty' : ''}`, { quantity: l, ...(no.code === 'E-QTY-UNIT' ? { measures: [used] } : {}) });
      }
    }
    // a line for what is not in use takes no part in whether the article has sub-posts
    const live = own.filter((l) => judged.get(l) !== 'I-QTY-UNSELECTED');
    const letters = [...new Set(live.flatMap((l) => (l.post === null ? [] : [l.post])))].sort((a, b) => letterPlace(a) - letterPlace(b));
    const sum = (of: readonly QtyLine[]): number => Number(of.reduce((s, l) => s + l.quantity, 0).toFixed(4));
    if (!letters.length) {
      // a part of a sum would look like the sum
      if (refused) return [];
      if (counted.length) row.quantity = sum(counted);
      else if (isLumpSum(used, codes)) row.quantity = 1;
      return [];
    }
    const posts = letters.map((letter) => {
      const lines = live.filter((l) => l.post === letter);
      const labels = lines.map((l) => l.postLabel).filter((x) => labelKey(x));
      return { letter, lines, label: oneLine(labels[0] ?? ''), twoLabels: new Set(labels.map(labelKey)).size > 1 };
    });
    // what is wrong with all of them: a line in none, a letter that means two things, lines that count twice
    const none = own.some((l) => l.twice) || live.some((l) => l.post === null) || posts.some((x) => x.twoLabels);
    const subs = posts.map(({ letter, lines, label }): BillRow => {
      const named = Object.fromEntries(Object.entries(row.title).map(([lang, title]) => [lang, `${title} (${label || letter})`]));
      return {
        ...row, number: `${row.number}.${letter}`, level: row.level + 1, post: letter, code: '', title: named, description: { ...named },
        quantity: none || lines.some((l) => judged.get(l) !== null) ? null : sum(lines),
      };
    });
    // priced in its sub-posts only, else the work could be priced twice
    row.nature = row.unit = row.unitPrice = null;
    return subs;
  };

  for (const { node, lot, level, number } of flatNodes(p)) {
    const row: BillRow = { number: node.code || number, level, article: node === lot ? '' : (node.article ?? ''), post: null, code: '', title: {}, description: {}, nature: null, unit: null, quantity: null, unitPrice: null };
    rows.push(row);
    if (node === lot) section(row, lot.title, { kind: 'lot', key: lot.key }, `lot ${lot.key}`, { lot: lot.key });
    else if (node.article) {
      row.number = numbers.get(node.article)!;
      rows.push(...article(row, node.article));
    } else section(row, node.title ?? {}, { kind: 'node', number }, `node ${number}`, { lot: lot.key, node: number });
  }

  // the bill knows more of an article that it counts: which measurement is in use, and what is selected
  const checks = projectChecks(p, index, textOnce, lines, codes).filter((i) => {
    if (i.code === 'E-MEASURE') return !issues.some((x) => x.code === i.code && x.article === i.article);
    if (i.quantity && forMemory.has(i.quantity)) return false;
    const code = i.quantity && judged.get(i.quantity);
    return code === undefined || (code !== null && code !== i.code && i.code !== 'E-QTY-WHEN');
  });
  const misnamed = outlineIssues(p, index).filter((i) => i.code === 'W-ARTICLE-FILE');
  return { rows, issues: [...misnamed, ...checks, ...issues] };
}
