// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The three-way comparison of a project article with two editions of its base. `threeWay` lists one
// `Change` per element, matched across the three articles: a block by its id where both have one,
// else by its text (`pairBlocks`), the rest by identifier. Paths of the elements:
//
//   meta.title             the title in the front matter
//   rubric:<key>.title     the title of a rubric (`?<n>`: the n-th rubric without key)
//   block:<id>             the text of a block
//   block:?<rubric>#<n>    the n-th block without id in that rubric of the old base; `#+<n>` the n-th that
//                          the new base adds, `#~<n>` the n-th that the project adds. A comment, rule,
//                          footnote or link definition has its kind for `block`, so that one more shifts nothing
//   choice:<id>.options    the options of the base: `o1=label* | o2=label`
//   prop:<id>              name, attributes and options of the base, `fill`
//   measure:<id>           a measurement without its selection
//   variant:<id>           label and text of a variant
//   optional:<id>          text of an optional part
//   callout:<block>        kind and title of the callout that starts with that block
//
// What a project selects or fills in is no change: `sel`, `keep` and `drop`, values, and options and
// variants marked as added are left out of the values. A default (`*`) is content of the base. A run of
// blanks counts as one.
import { resolveCritic, scanOpener } from 'openspecs-core/critic';
import { readFrontMatter, textOf } from 'openspecs-core/meta';
import { calloutOf, isEmptyCallout, notationText, type Quote } from 'openspecs-core/model/blocks';
import { isDiv, parseDoc, type Doc, type DocBlock, type DocDiv } from 'openspecs-core/model/doc';
import { parseConstruct, parseLink, writeMeasurement, type Construct, type PropModel } from 'openspecs-core/notation/constructs';
import { escField, escLink, linkScanner, NotationError, writeAttrs, writeOption, type OptionModel } from 'openspecs-core/notation/notation';
import { cellText, codeSpanEnd, commentClose, commentEnd, constructSpans, isEscape, tableCells, ticksAt } from 'openspecs-core/notation/scan';
import { assertReadFormat } from './meta.ts';

export const STATUSES = ['same', 'base_only', 'project_only', 'both', 'new_in_base', 'removed_in_base', 'new_in_project'] as const;
/**
 * `same`: all three alike, or the project has what the new base has. `base_only`: only the base changed, offer it.
 * `project_only`: only the project changed, keep it. `both`: decide. `removed_in_base`: gone from the
 * new base, still in the project.
 */
export type ChangeStatus = (typeof STATUSES)[number];

export interface Change {
  path: string;
  status: ChangeStatus;
  /** The value in the old base, the new base and the project; null where the element is absent. */
  old: string | null;
  new: string | null;
  project: string | null;
}

/**
 * An article as a comparison reads it: its marks to review as if they were rejected, so an insertion is
 * absent and a deletion present. Throws ArticleFormatError for front matter that is not of format 1.x,
 * and what `parseDoc` and `readFrontMatter` throw.
 */
export function readRejected(text: string): Doc {
  const lf = text.replace(/\r\n?/g, '\n');
  assertReadFormat(lf);
  return parseDoc(resolveCritic(lf, 'reject'));
}

const blanks = (s: string): string => s.replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------ values

/** The end of what stands at `i` and is kept as written, or -1: code, a comment (to the end when nothing closes it), a sign of a mark. */
function asItStands(s: string, i: number): number {
  if (s[i] === '`') return codeSpanEnd(s, i);
  const comment = commentClose(s, i);
  if (comment) {
    const end = commentEnd(s, i, comment);
    return end < 0 ? s.length : end;
  }
  return scanOpener(s, i)?.end ?? (/^(?:\+\+|--|~~|<<|==|\+=)\}/.test(s.slice(i, i + 3)) ? i + 3 : -1);
}

/** Text without constructs, its escapes as the writer of the format puts them: `{` and `\{` are the same text. */
function writtenText(s: string): string {
  if (!/[\\{}`%<[\]]/.test(s)) return s;
  const linkEnd = linkScanner(s);
  let out = '';
  let text = '';
  const flush = (): void => {
    out += text.replace(/\\(?=[\\{}[]|$)|[{}]|\[(?=\[|$)/g, '\\$&');
    text = '';
  };
  for (let i = 0; i < s.length;) {
    const c = s[i]!;
    if (c === '\\') {
      const n = isEscape(s, i) ? 2 : 1;
      text += n === 2 && '\\{}['.includes(s[i + 1]!) ? s[i + 1]! : s.slice(i, i + n);
      i += n;
      continue;
    }
    const end = asItStands(s, i);
    const link = end < 0 ? linkEnd(i) : -1;
    if (end < 0 && link < 0) {
      const n = Math.max(1, ticksAt(s, i));
      text += s.slice(i, i + n);
      i += n;
      continue;
    }
    flush();
    out += link < 0 ? s.slice(i, end) : `[[${escLink(parseLink(s.slice(i, link)).target)}]]`;
    i = link < 0 ? end : link;
  }
  flush();
  return out;
}

const ofBase = (options: readonly OptionModel[]): OptionModel[] => options.filter((o) => !o.manual);

/** A construct without what a project selected or filled in. */
function withoutSelection({ type, model: m }: Construct, source: string): string {
  switch (type) {
    case 'choice': return `{choice#${m.id}${m.multi ? ' multi' : ''}:${ofBase(m.options).map((o, i) => `${i ? ' |' : ''} ${writeOption(o)}`).join('')}}`;
    case 'fill': return `{fill#${m.id}: ${[escField(m.hint), ...writeAttrs(m.attrs)].join(' | ')}}`;
    case 'prop': return `{prop#${m.id}: ${[escField(m.name), ...writeAttrs(m.attrs), ...ofBase(m.options).map(writeOption), ...(m.fill ? ['fill'] : [])].join(' | ')}}`;
    case 'measure': return writeMeasurement({ ...m, sel: false });
    default: return source;
  }
}

/** The constructs of a text; one that is malformed is text. */
function constructsIn(text: string): { start: number; end: number; construct: Construct }[] {
  return constructSpans(text).flatMap(({ start, end }) => {
    try {
      return [{ start, end, construct: parseConstruct(text.slice(start, end)) }];
    } catch (e) {
      if (e instanceof NotationError) return [];
      throw e;
    }
  });
}

function writtenInline(text: string): string {
  let out = '';
  let at = 0;
  for (const { start, end, construct } of constructsIn(text)) {
    out += writtenText(text.slice(at, start)) + withoutSelection(construct, text.slice(start, end));
    at = end;
  }
  return out + writtenText(text.slice(at));
}

function writtenCell(cell: string): string {
  const text = cellText(cell);
  return constructSpans(text).some((s) => s.kind !== 'ref') ? writtenInline(text).replaceAll('|', '\\|') : cell;
}

/**
 * The text of a block without selections, with what prints before it: the number of an item, its box, the
 * level of a heading. All bullets count as the same.
 */
export function normaliseBlock(b: DocBlock): string {
  if (b.kind === 'table') return blanks(b.raw.split('\n').map((row) => tableCells(row).map((c) => writtenCell(c.text)).join('|')).join('\n'));
  if (!['para', 'item', 'heading', 'footnote'].includes(b.kind)) return blanks(b.raw);
  const number = b.kind === 'item' && b.number !== null && b.marker ? `${b.number}${b.marker.at(-1)} ` : '';
  const box = b.task === null ? '' : `[${b.task}] `;
  return blanks((b.kind === 'heading' ? `${'#'.repeat(b.level ?? 4)} ` : number + box) + writtenInline(b.raw));
}

const optionsOf = (options: readonly OptionModel[]): string => ofBase(options).map((o) => `${o.key}=${o.label}${o.isDefault ? '*' : ''}`).join(' | ');

function propOf(p: PropModel): string {
  const options = optionsOf(p.options);
  return [p.name, ...p.attrs.map(([k, v]) => `${k}=${v}`), ...(options ? [options] : []), ...(p.fill ? ['fill'] : [])].join(' | ');
}

function divOf(d: DocDiv): string {
  const body = d.blocks.map(normaliseBlock).join(' / ');
  if (d.kind !== 'variant') return body;
  const attr = (key: string) => d.attrs.find((a) => a.key === key)?.value;
  return `${attr('label') ?? ''}${attr('default') ? '*' : ''}: ${body}`;
}

// ------------------------------------------------------------------ pairing of blocks

interface Placed {
  block: DocBlock;
  /** Key of its rubric, `?<n>` for the n-th without key. */
  rubric: string;
  /** Rubric and variant or optional part, as one key. */
  place: string;
  /** Kind and text, as one key. */
  text: string;
  isBlank: boolean;
}

/** Each rubric with its key, `?<n>` for the n-th without. */
function keyed(d: Doc): { key: string; rubric: Doc['rubrics'][number] }[] {
  let n = 0;
  return d.rubrics.map((rubric) => ({ key: rubric.key ?? `?${(n += 1)}`, rubric }));
}

const placed = (d: Doc): Placed[] => keyed(d).flatMap(({ key: rubric, rubric: { items } }) => items.flatMap((it) => {
  const place = JSON.stringify(isDiv(it) ? [rubric, it.kind, it.id] : [rubric]);
  return (isDiv(it) ? it.blocks : [it]).filter((b) => !isEmptyCallout(b)).map((block) => {
    const text = normaliseBlock(block);
    return { block, rubric, place, text: `${block.kind}\n${text}`, isBlank: !text };
  });
}));

type Words = { count: Map<string, number>; total: number };
/** The words of a block. The ids of its constructs say nothing: a new edition numbers them again. */
function wordsOf(p: Placed): Words {
  const words = p.text.slice(p.text.indexOf('\n') + 1).replace(/(\{[a-z]+)#[A-Za-z0-9_-]+/g, '$1').split(/\s+/).filter(Boolean);
  const count = new Map<string, number>();
  for (const w of words) count.set(w, (count.get(w) ?? 0) + 1);
  return { count, total: words.length };
}
/** The part of the words that two texts share, from 0 to 1. */
function alike(a: Words, b: Words): number {
  let shared = 0;
  for (const [w, n] of a.count) shared += Math.min(n, b.count.get(w) ?? 0);
  return a.total + b.total ? (2 * shared) / (a.total + b.total) : 1;
}

/** The pairs, in the order of both, that share the most: equal texts, and texts of one kind that share half of their words. */
function pairTexts(left: readonly Placed[], right: readonly Placed[]): [Placed, Placed][] {
  let [a, b] = [left, right];
  const out: [Placed, Placed][] = [];
  while (a.length && b.length && a[0]!.text === b[0]!.text) {
    out.push([a[0]!, b[0]!]);
    [a, b] = [a.slice(1), b.slice(1)];
  }
  while (a.length && b.length && a.at(-1)!.text === b.at(-1)!.text) {
    out.push([a.at(-1)!, b.at(-1)!]);
    [a, b] = [a.slice(0, -1), b.slice(0, -1)];
  }
  if (!a.length || !b.length) return out;
  const [wa, wb] = [a.map(wordsOf), b.map(wordsOf)];
  const score = a.map((x, i) => b.map((y, j) => {
    if (x.text === y.text) return 2;
    const s = x.block.kind === y.block.kind ? alike(wa[i]!, wb[j]!) : 0;
    return s >= 0.5 ? s : 0;
  }));
  // best[i][j]: what the texts from i and from j on share at most
  const best = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  const together = (i: number, j: number): number => (score[i]![j]! ? score[i]![j]! + best[i + 1]![j + 1]! : 0);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) best[i]![j] = Math.max(together(i, j), best[i + 1]![j]!, best[i]![j + 1]!);
  }
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (score[i]![j] && best[i]![j] === together(i, j)) {
      out.push([a[i]!, b[j]!]);
      i += 1;
      j += 1;
    } else if (best[i]![j] === best[i + 1]![j]) i += 1;
    else j += 1;
  }
  return out;
}

function grouped(all: readonly Placed[], by: 'place' | 'text'): Map<string, Placed[]> {
  const out = new Map<string, Placed[]>();
  for (const x of all) {
    const some = out.get(x[by]);
    if (some) some.push(x);
    else out.set(x[by], [x]);
  }
  return out;
}

function pairPlaced(pa: readonly Placed[], pb: readonly Placed[]): Map<DocBlock, DocBlock> {
  const out = new Map<DocBlock, DocBlock>();
  const taken = new Set<DocBlock>();
  const pair = (x: DocBlock, y: DocBlock): void => {
    out.set(y, x);
    taken.add(x);
  };
  const ids = new Map([...pa].reverse().flatMap(({ block }) => (block.id ? [[block.id, block] as const] : [])));
  for (const { block: y } of pb) {
    const x = y.id ? ids.get(y.id) : undefined;
    if (x && !taken.has(x)) pair(x, y);
  }
  const left = (all: readonly Placed[], gone: { has: (b: DocBlock) => boolean }): Placed[] => all.filter((x) => !gone.has(x.block));
  const byPlace = grouped(left(pa, taken), 'place');
  for (const [place, ys] of grouped(left(pb, out), 'place')) {
    for (const [x, y] of pairTexts(byPlace.get(place) ?? [], ys)) pair(x.block, y.block);
  }
  /** The texts that stand once. */
  const once = (all: readonly Placed[]): Map<string, DocBlock> =>
    new Map([...grouped(all, 'text')].flatMap(([text, some]) => (some.length === 1 && !some[0]!.isBlank ? [[text, some[0]!.block] as const] : [])));
  const elsewhere = once(left(pa, taken));
  for (const [text, y] of once(left(pb, out))) {
    const x = elsewhere.get(text);
    if (x) pair(x, y);
  }
  return out;
}

/**
 * The block of `a` for each block of `b` that has one: that with the same id where both have it, else by
 * text, first within a rubric and part, then an equal text that stands once in another place.
 */
export const pairBlocks = (a: Doc, b: Doc): Map<DocBlock, DocBlock> => pairPlaced(placed(a), placed(b));

// ------------------------------------------------------------------ elements

const WITHOUT_ID: ReadonlySet<string> = new Set(['comment', 'rule', 'linkdef', 'footnote']);

/** One name for the blocks that belong together in the three articles. */
function blockNames(older: readonly Placed[], newer: readonly Placed[], project: readonly Placed[]): Map<DocBlock, string> {
  const names = new Map<DocBlock, string>();
  const used = new Set<string>();
  const give = (all: readonly Placed[], sign: string, ...known: Map<DocBlock, DocBlock>[]): void => {
    const count = new Map<string, number>();
    const mine = new Set<string>();
    for (const { block: b, rubric } of all) {
      let name = known.flatMap((k) => (k.has(b) ? [names.get(k.get(b)!)!] : [])).find((n) => !mine.has(n));
      if (name === undefined) {
        const kind = `${WITHOUT_ID.has(b.kind) ? b.kind : 'block'}:?${rubric}`;
        const n = (count.get(kind) ?? 0) + 1;
        count.set(kind, n);
        name = b.id && !used.has(`block:${b.id}`) ? `block:${b.id}` : `${kind}#${sign}${n}`;
      }
      names.set(b, name);
      mine.add(name);
    }
    mine.forEach((n) => used.add(n));
  };
  give(older, '');
  give(newer, '+', pairPlaced(older, newer));
  give(project, '~', pairPlaced(older, project), pairPlaced(newer, project));
  return names;
}

/** Path to value, in file order. Of two elements with one id the first counts. */
function elements(d: Doc, names: ReadonlyMap<DocBlock, string>): Map<string, string> {
  const out = new Map<string, string>();
  const put = (path: string, value: string): void => {
    if (!out.has(path)) out.set(path, value);
  };
  const meta = d.fm ? readFrontMatter(`---\n${d.fm}\n---\n`) : null;
  if (meta && 'title' in meta && (meta.title === null || typeof meta.title !== 'object')) put('meta.title', blanks(textOf(meta.title)));
  for (const { key, rubric } of keyed(d)) {
    put(`rubric:${key}.title`, blanks(rubric.title));
    let shown: Quote | undefined; // the callout of the block before
    for (const it of rubric.items) {
      if (isDiv(it)) put(`${it.kind}:${it.id}`, divOf(it));
      for (const b of isDiv(it) ? it.blocks : [it]) {
        const callout = calloutOf(b);
        const name = names.get(b);
        if (callout && callout !== shown) put(`callout:${name ? name.slice(name.indexOf(':') + 1) : `?${key}`}`, blanks(`${callout.kind}: ${callout.title}`));
        shown = callout;
        if (!name) continue; // a callout without text
        put(name, normaliseBlock(b));
        for (const { construct: c } of constructsIn(notationText(b))) {
          if (c.type === 'choice') put(`choice:${c.model.id}.options`, optionsOf(c.model.options));
          else if (c.type === 'prop') put(`prop:${c.model.id}`, propOf(c.model));
          else if (c.type === 'measure') put(`measure:${c.model.id}`, withoutSelection(c, ''));
        }
      }
    }
  }
  return out;
}

function statusOf(older: string | null, newer: string | null, project: string | null): ChangeStatus {
  if (older === null && newer === null) return 'new_in_project';
  if (older !== null && newer === null && project !== null) return 'removed_in_base';
  if (older === null && project === null) return 'new_in_base';
  if (newer === project) return 'same';
  if (older === newer) return 'project_only';
  return project === older ? 'base_only' : 'both';
}

/**
 * Compares every element of a project article with the edition of the base that it was made from
 * (`older`) and another one (`newer`). In the order of the project, then what only the new base
 * has, then what only the old one has. Read the three with `readRejected`: a pending mark is no change.
 */
export function threeWay(older: Doc, newer: Doc, project: Doc): Change[] {
  const names = blockNames(placed(older), placed(newer), placed(project));
  const [o, n, p] = [older, newer, project].map((d) => elements(d, names)) as [Map<string, string>, Map<string, string>, Map<string, string>];
  return [...new Set([...p.keys(), ...n.keys(), ...o.keys()])].map((path) => {
    const values = [o, n, p].map((m) => m.get(path) ?? null) as [string | null, string | null, string | null];
    return { path, status: statusOf(...values), old: values[0], new: values[1], project: values[2] };
  });
}

// ------------------------------------------------------------------ report

function cell(value: string | null): string {
  if (value === null) return '—';
  const signs = [...blanks(value)];
  return (signs.length > 200 ? `${signs.slice(0, 199).join('')}…` : signs.join('')).replace(/[\\|]/g, '\\$&');
}

/** The changes as Markdown: a title, the number per status, and a table of what is not the same. */
export function reportMarkdown(changes: readonly Change[], title: string): string {
  const differ = changes.filter((c) => c.status !== 'same');
  return `${[
    `# ${title}`, '', '| Status | Count |', '|---|---:|',
    ...STATUSES.map((s) => `| ${s} | ${changes.filter((c) => c.status === s).length} |`), '',
    ...(differ.length
      ? ['| Element | Status | Old base | New base | Project |', '|---|---|---|---|---|',
        ...differ.map((c) => `| ${cell(c.path)} | ${c.status} | ${cell(c.old)} | ${cell(c.new)} | ${cell(c.project)} |`)]
      : ['No differences.']),
  ].join('\n')}\n`;
}
