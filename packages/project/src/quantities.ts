// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The quantity files of a project, `quantities/<YYYY-MM-DD>_<source>.csv`: reading them, the latest
// ones, and the check of their lines against the outline and the articles. Pure: the program reads the
// files and passes their text. The form of these files is not part of the format and may still change.
import { isLumpSum, keysOf, listMeasures, measureOf, measureUse, selectedIds, type MeasureUse } from 'openspecs-core/measure';
import { ArticleError, notationText } from 'openspecs-core/model/blocks';
import { allBlocks, allDivs, parseDoc, type Doc } from 'openspecs-core/model/doc';
import { parseConstruct, type MeasureModel } from 'openspecs-core/notation/constructs';
import { NotationError } from 'openspecs-core/notation/notation';
import { constructSpans } from 'openspecs-core/notation/scan';
import { NATURES, OFFICE_CODES, type Codes } from 'openspecs-core/office';
import type { ArticleIndex } from './index-articles.ts';
import { issue, type Issue, type IssueCode } from './issues.ts';
import type { AnswerDiff } from './languages.ts';
import { lotArticles } from './nodes.ts';
import type { Tree } from './outline.ts';

export const QUANTITY_HEADER = ['article_id', 'line', 'label', 'quantity', 'unit', 'measure', 'source', 'element_ref', 'date'] as const;
/** The columns of a sub-post, behind those of `QUANTITY_HEADER`: a file holds both or neither. */
export const POST_COLUMNS = ['post', 'post_label'] as const;

/** One line of a quantity file. */
export interface QtyLine {
  articleId: string;
  line: number;
  label: string;
  quantity: number;
  /** A key or an alias. */
  unit: string;
  /** The id of the measurement, or of a variant or option that leads to it. */
  measure: string | null;
  source: string;
  elementRef: string;
  date: string;
  /** The letter of the sub-post of the article, `A` to `ZZ`; null for none. */
  post: string | null;
  /** The description of the sub-post, one for all languages; on one line of the letter at least. */
  postLabel: string;
  /** Its file and another that counts are of one source (E-QTY-SOURCE): no quantity follows from it. */
  twice?: true;
}

/** A quantity file that is not read; the message names the file and the row. */
export class QuantityFileError extends Error {
  override name = 'QuantityFileError';
}

// ------------------------------------------------------------------ reading

/** The rows of a delimited text; blank lines are skipped. A quote is a sign only where a cell starts. */
function rows(text: string, delimiter: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  /** `start` of a cell, in a `quoted` one, or in `text`. */
  let at: 'start' | 'quoted' | 'text' = 'start';
  const endRow = (): void => {
    if (row.length || at !== 'start') out.push([...row, cell]);
    [row, cell, at] = [[], '', 'start'];
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (at === 'quoted') {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else at = 'text';
    } else if (c === '"' && at === 'start') at = 'quoted';
    else if (c === delimiter) {
      row.push(cell);
      [cell, at] = ['', 'start'];
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      endRow();
    } else {
      cell += c;
      at = 'text';
    }
  }
  endRow();
  return out;
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const WHOLE = /^[+-]?\d+$/;

/**
 * The lines of one file, with commas or semicolons, and a point or a comma for decimals. Throws
 * QuantityFileError for another header, and for a row with fewer cells than `QUANTITY_HEADER`, with more cells than the
 * header, whose quantity or line is no number, whose `post` is no letter, or that has a `post_label` without one. The
 * header may end with `POST_COLUMNS`, whose cells a row may leave out.
 */
export function readQuantityFile(name: string, text: string): QtyLine[] {
  const t = text.replace(/^\uFEFF/, '');
  const first = t.split(/\r\n|\r|\n/, 1)[0]!;
  const [header, ...body] = rows(t, first.split(';').length > first.split(',').length ? ';' : ',');
  while ((header?.length ?? 0) > QUANTITY_HEADER.length && !header!.at(-1)!.trim()) header!.pop(); // of an empty column
  const columns = header?.join('\n');
  if (![QUANTITY_HEADER, [...QUANTITY_HEADER, ...POST_COLUMNS]].some((h) => h.join('\n') === columns)) {
    throw new QuantityFileError(`${name}: header must be ${QUANTITY_HEADER.join(',')}, with or without ,${POST_COLUMNS.join(',')}`);
  }
  const width = header!.length;
  return body.map((row, i) => {
    const [articleId, line, label, quantity, unit, measure, source, elementRef, date] = row as [string, string, string, string, string, string, string, string, string];
    const [post, postLabel] = [row[QUANTITY_HEADER.length]?.trim() ?? '', row[QUANTITY_HEADER.length + 1]?.trim() ?? ''];
    // a decimal comma without quotes in a file with commas: the quantity would be cut in two
    if (row.slice(width).some((c) => c.trim())) throw new QuantityFileError(`${name}:${i + 2}: more cells than the header; a number with a decimal comma stands between quotes`);
    if (row.length < QUANTITY_HEADER.length) throw new QuantityFileError(`${name}:${i + 2}: fewer cells than the header`);
    const [n, q] = [line!.trim(), quantity!.trim().replace(',', '.')];
    if (!WHOLE.test(n) || !NUMBER.test(q) || !Number.isFinite(Number(q))) throw new QuantityFileError(`${name}:${i + 2}: bad quantity or line number`);
    // before the capitals: 'ß' would become 'SS'
    if (post && !/^[a-z]{1,2}$/i.test(post)) throw new QuantityFileError(`${name}:${i + 2}: '${post}' is no letter of a sub-post`);
    if (postLabel && !post) throw new QuantityFileError(`${name}:${i + 2}: a label of a sub-post without its letter`);
    return { articleId, line: Number(n), label, quantity: Number(q), unit, measure: measure || null, source, elementRef, date, post: post.toUpperCase() || null, postLabel };
  });
}

const FILE = /^(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))_(.+)\.csv$/i;

/** Whether a name is that of a quantity file, `<YYYY-MM-DD>_<source>.csv`. */
export const isQuantityFile = (name: string): boolean => FILE.test(name);

/** Oldest first, by date and name; a file without a date in its name counts as the oldest. */
const byAge = (a: { name: string }, b: { name: string }): number => {
  const age = (name: string): string => `${FILE.exec(name)?.[1] ?? ''} ${name}`;
  return age(a.name) < age(b.name) ? -1 : 1;
};

/**
 * Of the names in the folder `quantities`, those of the files that count: of each source the latest, as its name says
 * (`<YYYY-MM-DD>_<source>.csv`). It replaces the older ones whole, also when it holds no line. Another CSV file
 * does not count: W-QTY-FILE. Any other file, and a hidden one, is none of these.
 */
export function latestFiles(names: readonly string[]): { names: string[]; issues: Issue[] } {
  const latest = new Map<string, string>();
  const issues: Issue[] = [];
  for (const name of names.filter((n) => /^[^.].*\.csv$/i.test(n))) {
    const [, date, source] = FILE.exec(name) ?? [];
    if (!date) {
      issues.push(issue('W-QTY-FILE', `${name}: the name is not <YYYY-MM-DD>_<source>.csv; its lines do not count`, { file: `quantities/${name}` }));
      continue;
    }
    const key = source!.normalize('NFC').toLowerCase(); // one file on Windows and macOS
    const other = latest.get(key);
    if (other === undefined || other < name) latest.set(key, name);
  }
  return { names: [...latest.values()].sort(), issues };
}

/** What programs put behind the name of a copy: `(1)`, `- Copie`, `copy 2`, `(Marie's conflicted copy 2026-12-30)`. */
const COPY = /(?: ?\(\d+\)| (?:- ?)?(?:copy|copie|kopie)(?: \d+)?| ?\([^()]*(?:conflicted copy|copie en conflit)[^()]*\))$/i;

/**
 * The lines of the files that count, and what is wrong with these files: that of `latestFiles`, and E-QTY-SOURCE for two
 * that would count twice. They hold lines of one `source`, or one has the name of the other with the mark of a copy. Their
 * lines are marked `twice`. A line without a source takes that of its file.
 */
export function latestQuantities(files: readonly { name: string; lines: QtyLine[] }[]): { lines: QtyLine[]; issues: Issue[] } {
  const { names, issues } = latestFiles(files.map((f) => f.name));
  const counting = names.map((name) => {
    const own = FILE.exec(name)![2]!;
    return { name, own, lines: files.find((f) => f.name === name)!.lines.map((l) => ({ ...l, source: l.source.trim() || own })) };
  }).filter((f) => f.lines.length);
  const keyOf = (source: string): string => source.normalize('NFC').toLowerCase();
  /** Per source the files, by its first spelling. */
  const bySource = new Map<string, { source: string; files: Set<string> }>();
  const put = (source: string, name: string): void => {
    const found = bySource.get(keyOf(source));
    if (found) found.files.add(name);
    else bySource.set(keyOf(source), { source, files: new Set([name]) });
  };
  for (const { name, lines } of counting) for (const { source } of lines) put(source, name);
  const clashes = [...bySource.values()].filter((s) => s.files.size > 1).map(({ source, files: f }) => ({ source, names: [...f] }));
  // a copy by its name, whatever its lines say
  const byName = new Map(counting.map((f) => [keyOf(f.own), f]));
  for (const { name, own } of counting) {
    for (let base = own; COPY.test(base);) {
      base = base.replace(COPY, '');
      const original = byName.get(keyOf(base));
      if (!original) continue;
      if (!clashes.some((c) => c.names.includes(name) && c.names.includes(original.name))) clashes.push({ source: original.own, names: [original.name, name] });
      break;
    }
  }
  for (const { source, names: both } of clashes) {
    issues.push(issue('E-QTY-SOURCE', `${both.slice(0, -1).join(', ')} and ${both.at(-1)} ${both.length > 2 ? 'all' : 'both'} hold lines of the source '${source}': they would count twice; ${both.length > 2 ? 'only one of them can stay' : 'one of the two has to go'}`,
      { file: `quantities/${both[0]}`, source, files: both }));
  }
  const twice = new Set(clashes.flatMap((c) => c.names));
  return { lines: counting.flatMap((f) => (twice.has(f.name) ? f.lines.map((l) => ({ ...l, twice: true as const })) : f.lines)), issues };
}

// ------------------------------------------------------------------ sub-posts

/** A sub-post that the files hold. */
export interface KnownPost { letter: string; label: string }

/** A, B ... Z, AA: the place of a letter, from 0. */
export const letterPlace = (letter: string): number => [...letter].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/**
 * The sub-posts that the files hold, by article, each letter once and in order; `label` is that of the newest file that
 * gives one. Give it every file, also those that no longer count: a letter is never used twice.
 */
export function knownPosts(files: readonly { name: string; lines: readonly QtyLine[] }[]): Map<string, KnownPost[]> {
  const found = new Map<string, Map<string, string>>();
  for (const { lines } of [...files].sort(byAge)) {
    for (const { articleId, post, postLabel } of lines) {
      if (post === null) continue;
      const letters = found.get(articleId) ?? new Map<string, string>();
      found.set(articleId, letters.set(post, postLabel || (letters.get(post) ?? '')));
    }
  }
  return new Map([...found].map(([id, letters]) => [id, [...letters].map(([letter, label]) => ({ letter, label })).sort((a, b) => letterPlace(a.letter) - letterPlace(b.letter))]));
}

/** What labels are compared by: without capitals and blanks. */
export const labelKey = (label: string): string => label.normalize('NFC').toLowerCase().replace(/\s+/g, '');

/**
 * W-QTY-POST, once for each article: a letter of a file that counts has another label than in the newest older file
 * that gives it one, so that a letter that was sent out may now stand for other work. Give it every file that can be
 * read; a file with another name takes no part.
 */
export function relabelledPosts(files: readonly { name: string; lines: readonly QtyLine[] }[]): ProjectIssue[] {
  const dated = files.filter((f) => isQuantityFile(f.name)).sort(byAge);
  const counting = new Set(latestFiles(dated.map((f) => f.name)).names);
  /** By article and letter, the newest label of an older file, and that file. */
  const before = new Map<string, { label: string; name: string }>();
  const key = (article: string, letter: string): string => JSON.stringify([article, letter]);
  for (const { name, lines } of dated.filter((f) => !counting.has(f.name))) {
    for (const { articleId, post, postLabel } of lines) {
      if (post !== null && labelKey(postLabel)) before.set(key(articleId, post), { label: postLabel, name });
    }
  }
  return [...knownPosts(dated.filter((f) => counting.has(f.name)))].flatMap(([id, posts]) => {
    const changed = posts.flatMap(({ letter, label }) => {
      const old = before.get(key(id, letter));
      return old && labelKey(label) && labelKey(label) !== labelKey(old.label) ? [{ letter, label, old }] : [];
    });
    if (!changed.length) return [];
    const said = changed.map(({ letter, label, old }) => `sub-post ${letter} was '${old.label}' in ${old.name}, and is '${label}' now`).join('; ');
    const file = dated.findLast((f) => counting.has(f.name) && f.lines.some((l) => l.articleId === id && l.post === changed[0]!.letter))!.name;
    const changes = changed.map(({ letter, label, old }) => ({ letter, label, before: old.label, file: old.name }));
    return [{ ...issue('W-QTY-POST', `${id}: ${said}: a letter that was sent out keeps its meaning`, { article: id, file: `quantities/${file}` }), posts: { what: 'relabelled' as const, changes } }];
  });
}

/**
 * What is wrong with the sub-posts of one article, of its lines that count: E-QTY-POST for lines with and without a
 * letter, and for a letter with two labels; W-QTY-POST for a letter without a label, and for one label of two letters.
 */
function postIssues(id: string, lines: readonly QtyLine[], file: string): ProjectIssue[] {
  /** Per letter its labels, each once, by its first spelling. */
  const labels = new Map<string, Map<string, string>>();
  for (const { post, postLabel } of lines) {
    if (post === null) continue;
    const own = labels.get(post) ?? new Map<string, string>();
    labels.set(post, own);
    const key = labelKey(postLabel);
    if (key && !own.has(key)) own.set(key, postLabel.trim());
  }
  if (!labels.size) return [];
  const out: ProjectIssue[] = [];
  const add = (code: IssueCode, message: string, posts: PostProblem): void => {
    out.push({ ...issue(code, `${id}: ${message}`, { article: id, file }), posts });
  };
  const letters = [...labels.keys()].sort((a, b) => letterPlace(a) - letterPlace(b));
  if (lines.some((l) => l.post === null)) add('E-QTY-POST', `quantity lines with and without a letter of a sub-post (${letters.join(', ')})`, { what: 'mixed', letters });
  /** Per label the letters that have it. */
  const shared = new Map<string, { label: string; letters: string[] }>();
  for (const letter of letters) {
    const own = [...labels.get(letter)!];
    if (own.length > 1) add('E-QTY-POST', `sub-post ${letter} has two labels: ${own.map(([, label]) => `'${label}'`).join(', ')}`, { what: 'two-labels', letter, labels: own.map(([, label]) => label) });
    if (!own.length) add('W-QTY-POST', `sub-post ${letter} has no label`, { what: 'no-label', letter });
    for (const [key, label] of own) {
      const found = shared.get(key);
      if (found) found.letters.push(letter);
      else shared.set(key, { label, letters: [letter] });
    }
  }
  for (const { label, letters: both } of shared.values()) {
    if (both.length > 1) add('W-QTY-POST', `sub-posts ${both.join(', ')} have the same label, '${label}'`, { what: 'same-label', letters: both, label });
  }
  return out;
}

// ------------------------------------------------------------------ checks

/** What is wrong with the sub-posts of an article. */
export type PostProblem =
  | { what: 'mixed'; letters: string[] }
  | { what: 'two-labels'; letter: string; labels: string[] }
  | { what: 'no-label'; letter: string }
  | { what: 'same-label'; letters: string[]; label: string }
  /** `file`: the older one, where the letter was `before`. */
  | { what: 'relabelled'; changes: { letter: string; label: string; before: string; file: string }[] };

/** An issue with its data, for a program that says it in its own words. */
export interface ProjectIssue extends Issue {
  /** 1-based, in `file`. */
  line?: number;
  /** The quantity line it is about. */
  quantity?: QtyLine;
  /** E-QTY-UNIT, E-EPROC-NATURE and E-EPROC-UNIT: the measurement; E-MEASURE and W-MEASURE-OPEN: those that are left to choose from. */
  measures?: MeasureModel[];
  /** E-MEASURE-LANG: per language the measurement in use. */
  used?: { lang: string; measure: MeasureModel | null }[];
  /** W-ANSWER-LANG: per language what is answered differently from the main file. */
  answers?: { lang: string; diffs: AnswerDiff[] }[];
  /** E-QTY-POST and W-QTY-POST. */
  posts?: PostProblem;
}

/** The measurements of an article: all, and what `measureUse` says of them. */
export type Measured = { all: MeasureModel[] } & MeasureUse;
const NOTHING: Measured = { all: [], list: [], used: null, decided: true, open: false, clash: [] };

/** Reads the measurements of article files, each file once; none for a file or a text that cannot be read. */
export function measureReader(read: (rel: string) => string | null): (rel: string | null | undefined) => Measured {
  const known = new Map<string, Measured>();
  return (rel) => {
    if (!rel) return NOTHING;
    let found = known.get(rel);
    if (!found) {
      found = NOTHING;
      const text = read(rel);
      if (text?.includes('{measure#')) { // most articles of a library: nothing to read
        try {
          const doc = parseDoc(text);
          found = { all: listMeasures(doc), ...measureUse(doc) };
        } catch (e) {
          if (!(e instanceof ArticleError)) throw e;
        }
      }
      known.set(rel, found);
    }
    return found;
  };
}

/** Whether the unit of a quantity line, a key or an alias, is that of a measurement; none is the same as none. */
const isUnitOf = (code: string, m: MeasureModel, codes: Codes): boolean => (code ? codes.unit(code) : '') === (keysOf(m, codes).unit ?? '');
const unitText = (m: MeasureModel, codes: Codes): string => `'${keysOf(m, codes).unit ?? ''}'`;

const whereOf = (l: QtyLine): string => `quantity line (${l.source} line ${l.line})`;

/**
 * The lines of the quantity files against the project: a line for an article that is not in it, for the text of a
 * level 1 node, without its measurement or in another unit; an article that is measured and has no
 * line; and what is wrong with its sub-posts (`postIssues`). `read` gives the text of an article file, null when it cannot be read; `lines`: `latestQuantities`.
 */
export function checkQuantities(
  p: Tree, index: ArticleIndex, read: (rel: string) => string | null, lines: readonly QtyLine[], codes: Codes = OFFICE_CODES, measured = measureReader(read),
): ProjectIssue[] {
  const out: ProjectIssue[] = [];
  const level1 = new Map(p.lots.flatMap((l) => (l.article ? [[l.article, l.key] as const] : [])));
  const ids = new Set(p.lots.flatMap(lotArticles));
  const seen = new Set<string>();
  /** The lines of each article, for its sub-posts. */
  const linesOf = new Map<string, QtyLine[]>();
  for (const quantity of lines) {
    const id = quantity.articleId;
    const add = (code: IssueCode, message: string, file: string, more: Partial<ProjectIssue> = {}): void => {
      out.push({ ...issue(code, message, { article: id, file }), quantity, ...more });
    };
    if (!ids.has(id)) {
      add('E-QTY-ORPHAN', `${whereOf(quantity)} refers to '${id}', not in the project`, '_project.yaml');
      continue;
    }
    if (level1.has(id)) {
      add('E-PROJECT-LEVEL1', `${whereOf(quantity)} refers to '${id}', the text of a level 1 node; quantities start at level 2`, '_project.yaml', { lot: level1.get(id)! });
      continue;
    }
    seen.add(id);
    const own = linesOf.get(id);
    if (own) own.push(quantity);
    else linesOf.set(id, [quantity]);
    const file = index.byId.get(id)?.mainRel;
    const { all, list } = measured(file);
    if (!file || !all.length) continue;
    const m = measureOf(all, quantity.measure, list, codes);
    if (m === 'missing') add('E-QTY-WHEN', `${id}: ${whereOf(quantity)} has no 'measure' but the article has ${all.length} measurements`, file);
    else if (m === 'unknown') add('E-QTY-WHEN', `${id}: ${whereOf(quantity)} names '${quantity.measure}', which leads to no measurement, or to several units`, file);
    else if (keysOf(m, codes).nature === 'PM') add('I-QTY-UNSELECTED', `${id}: ${whereOf(quantity)} is for '${m.id}', which is for memory (PM)`, file);
    else if (!isUnitOf(quantity.unit, m, codes)) add('E-QTY-UNIT', `${id}: ${whereOf(quantity)} has unit '${quantity.unit}', measurement '${m.id}' has ${unitText(m, codes)}`, file, { measures: [m] });
  }
  for (const [id, own] of linesOf) {
    if (own.every((l) => l.post === null)) continue;
    const file = index.byId.get(id)?.mainRel;
    const { all, used } = measured(file);
    if (used && keysOf(used, codes).nature === 'PM') continue; // none of its lines counts
    // a line for what is not selected is in no sum, so in no sub-post either
    const doc = all.length ? parseDoc(read(file!)!) : null;
    out.push(...postIssues(id, doc ? own.filter((l) => whyExcluded(doc, l, codes)?.code !== 'I-QTY-UNSELECTED') : own, file ?? '_project.yaml'));
  }
  for (const id of [...ids].filter((x) => !seen.has(x) && !level1.has(x)).sort()) {
    const file = index.byId.get(id)?.mainRel;
    const { used } = measured(file);
    if (!file || !used) continue;
    const { nature } = keysOf(used, codes);
    // a nature that nobody knows has an issue of its own
    if (nature !== 'PM' && !isLumpSum(used, codes) && NATURES.some((n) => n.key === nature)) out.push(issue('W-QTY-MISSING', `${id}: no quantity line`, { article: id, file }));
  }
  return out;
}

/** The ids of the variants, and of the options of choices and properties, of an article. */
function variantsAndOptions(d: Doc): Set<string> {
  const out = new Set(allDivs(d).filter((v) => v.kind === 'variant').map((v) => v.id));
  for (const text of allBlocks(d).map(notationText)) {
    for (const { start, end } of constructSpans(text)) {
      try {
        const c = parseConstruct(text.slice(start, end));
        if (c.type === 'choice' || c.type === 'prop') c.model.options.forEach((o) => out.add(o.key));
      } catch (e) {
        if (!(e instanceof NotationError)) throw e;
      }
    }
  }
  return out;
}

/**
 * Why a line does not count for the measurement in use of its article, for a bill of quantities; null when
 * it does, and when no measurement is in use. A line that names a selected variant or option, or the
 * default of a group where nothing is selected, also counts when no measurement goes with it.
 */
export function whyExcluded(d: Doc, line: Pick<QtyLine, 'measure' | 'unit'>, codes: Codes = OFFICE_CODES): { code: 'E-QTY-WHEN' | 'E-QTY-UNIT' | 'I-QTY-UNSELECTED'; why: string } | null {
  const { list, used } = measureUse(d);
  if (!used) return null;
  const all = listMeasures(d);
  const ref = line.measure;
  const unselected = (why: string) => ({ code: 'I-QTY-UNSELECTED', why }) as const;
  if (ref === null) {
    const m = measureOf(all, null, list, codes);
    if (typeof m === 'string') return { code: 'E-QTY-WHEN', why: `has no 'measure' but the article has ${all.length} measurements` };
    if (m.id !== used.id) return unselected(`is for '${m.id}', which is not in use`);
  } else if (all.some((m) => m.id === ref)) {
    if (ref !== used.id) return unselected(`is for '${ref}', which is not in use`);
  } else {
    if (!variantsAndOptions(d).has(ref)) return { code: 'E-QTY-WHEN', why: `names '${ref}', which is no measurement, variant or option of the article` };
    const { chosen, proposed } = selectedIds(d);
    if (!chosen.has(ref) && !proposed.has(ref)) return unselected(`is for '${ref}', which is not selected`);
    const tied = all.filter((m) => m.when.includes(ref));
    if (tied.length && !tied.some((m) => m.id === used.id)) return unselected(`is for '${ref}', whose measurement is not in use`);
  }
  return isUnitOf(line.unit, used, codes) ? null : { code: 'E-QTY-UNIT', why: `has unit '${line.unit}', measurement '${used.id}' has ${unitText(used, codes)}` };
}
