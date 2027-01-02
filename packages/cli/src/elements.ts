// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs elements`: `_elements.yaml` against the project, and against the elements of a model.
import { join } from 'node:path';
import {
  articleDoc, checkElements, compareModel, ElementListError, ElementsError, elementTypes, parseElements, readElementList, valueOf,
  type Comparison, type Described, type ElementRef, type Elements, type Layer, type MakeUp, type ModelElement, type ProjectArticle, type Report, type SubPost,
} from 'elementspecs';
import { textOf } from 'openspecs-core/meta';
import { ArticleError } from 'openspecs-core/model/blocks';
import { computeNumbers, flatNodes, issue, manualNumbers, outlineIssues, type Issue } from 'openspecs-project';
import { safe, type Command, type ExitCode } from './command.ts';
import { isFile, readText, Refused } from './files.ts';
import { schemeCodes } from './folder.ts';
import { loadKnownPosts, loadProject, printIssues, type Project } from './project.ts';

const FILE = '_elements.yaml';
/** The names on one line of a report. */
const MOST = 5;

/** An article of the outline as it is read and printed. */
interface Read extends ProjectArticle { number: string }

/** The articles of the outline, each in its main language; without a text where that cannot be read, and told why. */
function articlesOf({ outline, files, index }: Project): { articles: Read[]; issues: Issue[] } {
  const issues = outlineIssues(outline, index).filter((i) => i.level === 'error' || i.code === 'W-ARTICLE-FILE');
  const otherFormat = new Set(index.warnings.flatMap((w) => (w.kind === 'format-file' ? [w.rel] : [])));
  const numbers = computeNumbers(outline, manualNumbers(index));
  const languages = outline.languages;
  const articles = flatNodes(outline).flatMap(({ node, number }): Read[] => {
    const id = node.article;
    if (!id) return [];
    const entry = index.byId.get(id);
    const rel = entry?.mainRel ?? null;
    let text = rel === null || otherFormat.has(rel) ? null : files.get(rel)!;
    if (text !== null) {
      try {
        articleDoc(text);
      } catch (e) {
        if (!(e instanceof ArticleError)) throw e;
        issues.push(issue('E-ARTICLE-MISSING', `${id}: the article cannot be read, ${e.message}`, { article: id, file: rel! }));
        text = null;
      }
    }
    const titles = { ...node.title, ...entry?.title };
    const title = titles[textOf(entry?.meta.lang)] || languages.map((l) => titles[l]).find(Boolean) || '-';
    return [{ id, code: textOf(entry?.meta.code), title, file: rel ?? '', text, number: numbers.get(id) || number }];
  });
  return { articles, issues };
}

function readElements(root: string): Elements {
  const path = join(root, FILE);
  if (!isFile(path)) throw new Refused(`${root}: no ${FILE}`);
  try {
    return parseElements(readText(path));
  } catch (e) {
    if (!(e instanceof ElementsError)) throw e;
    throw new Refused(`${e.code} ${path}${e.line === null ? '' : `:${e.line}`}: ${e.message.replace(`${FILE}: `, '')}`);
  }
}

function readList(path: string, file: Elements): ModelElement[] {
  try {
    return readElementList(readText(path), file);
  } catch (e) {
    throw e instanceof ElementListError ? new Refused(`${path}: ${e.message}`) : e;
  }
}

// ------------------------------------------------------------------ words

type Name = (ref: ElementRef) => string;
/** The number, id and title of an article, as a line of the list above the reports. */
type Heading = (id: string) => string;

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const quoted = (value: string): string => (value ? `« ${value} »` : 'no value');

/** At most five, each once, then how many more. */
function values(list: readonly string[]): string {
  const all = [...new Set(list.map(quoted))];
  return all.slice(0, MOST).join(', ') + (all.length > MOST ? ` and ${all.length - MOST} more` : '');
}

/** At most five names, each once with the number of elements that have it, then the number of elements not named. */
function names(elements: readonly ElementRef[], name: Name): string {
  const held = new Map<string, number>();
  for (const of of elements.map(name)) held.set(of, (held.get(of) ?? 0) + 1);
  const shown = [...held].slice(0, MOST);
  const rest = shown.reduce((n, [, count]) => n - count, elements.length);
  return shown.map(([of, count]) => (count > 1 ? `${of} ×${count}` : of)).join(', ') + (rest ? ` and ${plural(rest, 'more element')}` : '');
}

/** The number of elements; behind it their models, where the report gives any, as an Element ID may stand in several. */
function counted(elements: readonly ElementRef[]): string {
  const count = plural(elements.length, 'element');
  if (!elements.some((e) => e.model)) return count;
  return `${count} (${names(elements, ({ model }) => (model ? `[${model}]` : 'no model'))})`;
}

/** What the report is about, and what it says of it. */
function parts(r: Report, name: Name, heading: Heading): [about: (string | undefined)[], says?: string] {
  const elements = r.elements ?? [];
  const named = names(elements, name);
  const count = plural(elements.length, 'element');
  const article = r.construct ? `${r.article} ${r.construct}` : r.article;
  const link = r.link === undefined ? undefined : `link ${r.link}`;
  const kind = [r.elementKind, r.id].filter(Boolean).join(' ');
  switch (r.kind) {
    // without an Element ID, as a zone is, only the names say which elements these are
    case 'element-without-article': return [[kind], r.id === undefined ? `${count} (${named})` : counted(elements)];
    case 'layer-without-article': return [[r.material ?? 'no material'], `${count} (${named})`];
    case 'article-without-element': return [[heading(r.article!)]];
    case 'unknown-value': return [[`${r.property} ${quoted(r.value ?? '')}`], named];
    case 'no-value': return [[r.property, kind], r.id === undefined ? `${count} (${named})` : counted(elements)];
    case 'not-readable': return [[link ?? `limits[${r.limit}]`, r.property], named];
    case 'rule-without-elements': return [[link]];
    case 'values-differ': {
      // the elements are those of the values of the model
      const sides = [
        ...(r.inArticle?.length ? [`only in the article ${values(r.inArticle)}`] : []),
        ...(r.inModel?.length ? [`only in the model ${values(r.inModel)} (${named})`] : []),
      ];
      return [[article, r.property], sides.join('; ')];
    }
    case 'several-values': return [[article, link, r.property], `${values(r.inModel ?? [])} (${named})`];
    case 'counted-twice': return [[article, r.model && `model ${r.model}`, r.storey && `storey ${r.storey}`], named];
    case 'decision-open': return [[article, r.property], r.inModel?.length ? `the model has ${values(r.inModel)}` : 'the model gives no value'];
    case 'not-comparable': return [[article, r.property], `${r.reason} (${named})`];
  }
}

/** One line: the kind, what it is about, then the elements or the two sides. `name`: the Element ID of an element, else its guid. */
export function wordReport(report: Report, name: Name, heading: Heading): string {
  const [about, says] = parts(report, name, heading);
  const subject = about.filter(Boolean).join(', ');
  return `${report.kind.padEnd(26)}${says ? `${subject}: ${says}` : subject}`;
}

/** The name of an element of a report, with its model where the file has several: a report then gives it. */
function namer(file: Elements, elements: readonly ModelElement[]): Name {
  const several = file.models.length > 1;
  const key = (guid: string, model = ''): string => JSON.stringify([guid, model]);
  const byKey = new Map(elements.map((e) => [key(e.guid, several ? e.model : ''), e]));
  return ({ guid, model }) => {
    const id = valueOf(file, byKey.get(key(guid, model))!, 'id');
    return `${id.state === 'value' ? id.text : guid}${model ? ` [${model}]` : ''}`;
  };
}

function headLine(file: Elements, total: number, { match }: Comparison, language: string): string {
  const left = match.excluded.flatMap((out, i) => {
    const reason = file.limits[i]!.reason;
    return out.length ? [`${out.length} ${reason[language] || Object.values(reason).find(Boolean) || `limits[${i}]`}`] : [];
  });
  const out = match.excluded.reduce((n, list) => n + list.length, 0);
  return `${plural(total, 'element')}${out ? `, ${out} left out: ${left.join(', ')}` : ''}`;
}

function headings(articles: readonly Read[]): Heading {
  const lines = new Map(articles.map((a) => [a.id, `${a.number}  ${a.id}  ${a.title}`]));
  return (id) => lines.get(id)!;
}

/** The letter of a sub-post, with `*` where no quantity file holds it. */
const lettered = ({ letter, kept }: SubPost): string => `${letter}${kept ? '' : '*'}`;

/** Each article that an element reaches, with its sub-posts. Counts are of different elements. */
function postLines(articles: readonly Read[], { posts }: Comparison, heading: Heading): string[] {
  const numbers = new Map(articles.map((a) => [a.id, a.number]));
  return [...posts].filter(([, list]) => list.length).flatMap(([id, list]) => {
    const indent = ' '.repeat(numbers.get(id)!.length + 2);
    const undivided = list.some((p) => p.letter) ? 'not divided: ' : '';
    return [
      heading(id),
      ...list.map((post) => {
        const count = plural(new Set(post.reached.map((r) => r.element)).size, 'element');
        return `${indent}${post.letter ? `${lettered(post).padEnd(post.letter.length + 2)}${post.label}: ` : undivided}${count}`;
      }),
    ];
  });
}

/** An article as one of an element: `+` where it comes on top, and behind it the sub-posts. */
function describedLine({ article, supplement, posts }: Described, heading: Heading): string {
  const one = posts.length === 1;
  const where = one && !posts[0]!.letter ? '' : posts.map((p) => (p.letter ? `${lettered(p)}${one ? ` ${p.label}` : ''}` : 'not divided')).join(', ');
  return `${supplement ? '+ ' : ''}${heading(article)}${where ? ` [${where}]` : ''}`;
}

const STATES = { described: [], open: ['no article'], undecided: ['not decided'] } as const;

function makeUpLines({ articles, layers, state }: MakeUp, heading: Heading): string[] {
  const titles = (layers ?? []).map(({ material, thickness }: Layer, i) =>
    `${i + 1}  ${material ?? 'no material'}${thickness === null ? '' : `, ${thickness} mm`}`);
  const width = Math.max(0, ...titles.map((t) => t.length)) + 2;
  return [
    ...STATES[state],
    ...articles.map((d) => describedLine(d, heading)),
    ...(layers ?? []).flatMap((layer, i) => {
      const says = [...STATES[layer.state ?? 'described'], ...layer.articles.map((d) => describedLine(d, heading))];
      return (says.length ? says : ['']).map((line, n) => `${(n ? '' : titles[i]!).padEnd(width)}${line}`.trimEnd());
    }),
  ];
}

/** Each type of element with the articles that describe it, apart where elements of one type are described in different ways. */
function typeLines(file: Elements, elements: readonly ModelElement[], found: Comparison, heading: Heading): string[] {
  return elementTypes(file, elements, found).flatMap(({ kind, id, makeUps }) => makeUps.map((m) => {
    const title = `${[kind, id].filter((t) => t !== undefined).join(' ')}: ${plural(m.elements.length, 'element')}`;
    return [title, ...makeUpLines(m, heading).map((line) => `       ${line}`)];
  })).flat();
}

function comparisonText(
  file: Elements, articles: readonly Read[], elements: readonly ModelElement[], found: Comparison, language: string, byElement: boolean, anew: boolean,
): string {
  const unkept = [...found.posts.values()].some((list) => list.some((p) => p.letter && !p.kept));
  const note = anew ? 'new letters, in order: for use until the specification is sent out' : '* a letter that no quantity file holds yet';
  const head = [headLine(file, elements.length, found, language), ...(anew || unkept ? [note] : [])];
  const name = namer(file, elements);
  const heading = headings(articles);
  const reports = found.reports.map((r) => wordReport(r, name, heading));
  const body = byElement ? typeLines(file, elements, found, heading) : postLines(articles, found, heading);
  const blocks = [head, body, reports, [plural(found.reports.length, 'report')]];
  return blocks.filter((b) => b.length).map((b) => b.map(safe).join('\n')).join('\n\n');
}

function check(root: string, list: string | undefined, byElement: boolean, anew: boolean): ExitCode {
  for (const [option, given] of [['--by-element', byElement], ['--new-letters', anew]] as const) {
    if (given && list === undefined) throw new Refused(`${option} needs a list of model elements`);
  }
  const project = loadProject(root);
  const file = readElements(root);
  const elements = list === undefined ? null : readList(list, file);
  const { articles, issues } = articlesOf(project);
  const all = [...issues, ...checkElements(file, articles)];
  if (!elements) return printIssues(root, all);
  let code: ExitCode = 0;
  if (all.length) {
    code = printIssues(root, all);
    console.log('');
  }
  const found = compareModel(file, articles, elements, { codes: schemeCodes([root]), ...(!anew && { letters: loadKnownPosts(root) }) });
  // letters that are given anew are printed without `*`
  if (anew) for (const list of found.posts.values()) for (const post of list) post.kept = true;
  console.log(comparisonText(file, articles, elements, found, project.outline.languages[0] ?? 'fr', byElement, anew));
  return code;
}

export const elements: Command = {
  usage: '<project> [<elements.json> [--by-element] [--new-letters]]',
  about: 'check _elements.yaml, and compare a list of model elements with the project',
  help: `Without a list, only _elements.yaml is checked against the project. With one, the program prints
what is left out, the sub-posts of each article that elements reach, and what model and
specification do not agree on. Articles are read in their main language. Nothing is written.

  --by-element   print each type of element with the articles that describe it, layer by layer,
                 instead of each article with its sub-posts. "+" is an article that comes on top.
  --new-letters  sort and letter all sub-posts anew, without looking at the quantity files: for use
                 until the specification is sent out. Afterwards letters stay.

A sub-post keeps the letter that a quantity file gives its label; "*" marks a letter that no file
holds yet.

A report is no error in a text and does not change the exit code: 1 is for E-ELEM-ARTICLE,
E-ELEM-CHECK and an article that cannot be read. A key that is not read (W-ELEM-KEY) is a warning.`,
  options: { 'by-element': { type: 'boolean' }, 'new-letters': { type: 'boolean' } },
  takes: [1, 2],
  run([root, list], values) {
    return check(root!, list, values['by-element'] === true, values['new-letters'] === true);
  },
};
