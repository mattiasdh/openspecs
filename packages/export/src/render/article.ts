// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One article to neutral blocks: what it prints, in `project` mode for the export (what was chosen),
// in `base` mode as a library shows it (every option). The conformance cases of the format
// (`markdown`, `measure`) and the cases in tests/render-cases hold what it prints.
// What cannot be printed is told as a gap (format 1.0, sections 3 to 7).
import { hasCriticOpener } from 'openspecs-core/critic';
import { splitFrontMatter } from 'openspecs-core/frontmatter';
import { itemRest, keysOf, measureUse, methodLines } from 'openspecs-core/measure';
import { ArticleError, isEmptyCallout, isRawDiv, notationText, parseTree, rubricKey, type Quote, type RawBlock, type RawDiv } from 'openspecs-core/model/blocks';
import { parseDoc } from 'openspecs-core/model/doc';
import { readError } from 'openspecs-core/readable';
import { BETWEEN_VARIANTS, shownOf, variantGroups } from 'openspecs-core/model/variants';
import { calloutLabel } from 'openspecs-core/notation/callout';
import { parseConstruct, parseMeasurement, type Construct, type FillModel, type MeasureModel, type PropModel } from 'openspecs-core/notation/constructs';
import type { OptionModel } from 'openspecs-core/notation/notation';
import { cellText, constructSpans, tableCells } from 'openspecs-core/notation/scan';
import { MEASURE_LABELS, NATURES, UNITS, type Codes } from 'openspecs-core/office';
import { rubricDef } from 'openspecs-core/rubrics';
import { formatNumber } from 'openspecs-core/render/format';
import { inlineRuns, linkLabel, mdPlain, mergeRuns, plainAddress, plainRun, pyTrim, titleRuns, valueText, type InlineGap, type InlineOptions } from 'openspecs-core/render/runs';
import type { Block, Frame, Gap, Place, Run } from 'openspecs-core/render/types';

/** Whose title it is, for one that belongs to no article. */
export type TitleOwner = { kind: 'document' } | { kind: 'heading'; title: string; number?: string };
const ownerName = (t: TitleOwner): string => (t.kind === 'document' ? 'the document' : `heading ${t.number ?? JSON.stringify(t.title)}`);

/** A text or title holds a CriticMarkup mark, open or broken: it is not settled. `article` '' = the title of `title`. */
export class OpenMarkError extends Error {
  override name = 'OpenMarkError';
  constructor(readonly article: string, readonly title: TitleOwner | null = null) {
    super(`open CriticMarkup mark in ${title ? `the title of ${ownerName(title)}` : `article ${article}`}`);
  }
}

interface Options {
  lang: string;
  /** Reference key to the code printed for it. */
  refs: ReadonlyMap<string, string>;
  articleId: string;
  /** `base`: every option, variant and measurement, as a library shows them; else what was chosen. */
  mode?: 'base' | 'project';
  /** How units and natures are written, with the aliases of a library or project. */
  codes?: Codes;
}

type UiLang = 'fr' | 'nl' | 'en';

const ELLIPSIS = '…';
const OPS: Record<string, string> = { '<=': '≤', '>=': '≥', '&lt;=': '≤', '&gt;=': '≥' };
const UNSELECTED = { fr: 'variante à choisir', nl: 'te kiezen variant', en: 'variant to select' };
// French for a language that has no word here
const DEFAULT_MARK = { fr: 'par défaut', nl: 'standaard', en: 'par défaut' };

/** Kinds that print nothing, which is no gap. */
const SILENT: ReadonlySet<string> = new Set(['comment', 'linkdef']);
/** Languages of code that Obsidian draws or runs. */
const DRAWN: ReadonlySet<string> = new Set(['mermaid', 'dataview', 'dataviewjs', 'query']);

const words = (runs: readonly Run[]): string => runs.map((r) => r.text).join('');
const joined = (parts: Run[][], sign: string): Run[] => parts.flatMap((p, i) => [...(i ? [plainRun(sign)] : []), ...p]);

// ------------------------------------------------------------------ measurements

/**
 * A line each for the unit, the method and the nature, behind their labels, without those that the measurement
 * lacks: « Unité de mesure : m² ». What is not measured (PM) has a dash for a unit. `mark` ends the first line.
 */
function measureRuns(m: MeasureModel, lang: UiLang, codes: Codes | undefined, mark: string): Run[] {
  const label = (table: typeof UNITS, key: string): string => table.find((x) => x.key === key)?.[lang === 'fr' ? 'fr' : 'nl'] ?? key;
  const { unit, nature } = keysOf(m, codes);
  const lines: [keyof typeof MEASURE_LABELS, Run[]][] = [
    ['unit', unit || nature === 'PM' ? [plainRun(unit ? label(UNITS, unit) : '-')] : []],
    ['method', m.method ? joined(methodLines(m.method).map(valueText), '\n') : []],
    ['nature', nature ? [plainRun(label(NATURES, nature))] : []],
  ];
  return joined(lines.filter(([, value]) => value.length).map(([name, value], i) => [
    plainRun(`${MEASURE_LABELS[name][lang]}${lang === 'fr' ? ' : ' : ': '}`), ...value, ...(mark && !i ? [plainRun(mark)] : []),
  ]), '\n');
}

// ------------------------------------------------------------------ blocks without notation

/** The row that parts the header from the rest: the second line of a table, else the first, when it holds dashes only. */
function delimiterRow(lines: readonly string[]): number {
  const isDelimiter = (row = ''): boolean => /^[|\-: \t]*-[|\-: \t]*$/.test(row);
  return isDelimiter(lines[1]) ? 1 : isDelimiter(lines[0]) ? 0 : -1;
}

/** The rows of a table, less its delimiter row and the empty ones; a row holding a non-breaking space stays. */
function tableRows(raw: string): string[][] {
  const lines = raw.split('\n').map(pyTrim);
  const delimiter = delimiterRow(lines);
  return lines.filter((ln, i) => i !== delimiter && /[^| ]/.test(ln)).map((ln) => {
    const cells = tableCells(ln).map((c) => c.text);
    if (cells.length > 1 && !cells[0]) cells.shift();
    if (cells.length > 1 && !cells.at(-1)) cells.pop();
    return cells.map((c) => pyTrim(cellText(c)));
  });
}

/** `![alt|300](src)` or `![[src|300]]`: the width in pixels is Obsidian's. */
function figure(raw: string): Block {
  const wiki = /^!\[\[([^|\]]*)(?:\|(.*))?\]\]$/.exec(pyTrim(raw));
  const m = wiki ? null : /^!\[((?:\\.|[^\]\\])*)\]\((.*)\)$/s.exec(pyTrim(raw));
  const [, text, , size] = /^(.*?)(^|\\?\|)(\d+)(?:x\d+)?$/s.exec((wiki ? wiki[2] : m?.[1]) ?? '') ?? [];
  const alt = text ?? (wiki ? wiki[2] : m?.[1]) ?? '';
  return { kind: 'figure', src: wiki ? wiki[1]!.trim() : (m?.[2] ?? raw), alt: pyTrim(mdPlain(alt)), ...(Number(size) > 0 && { width: Number(size) }) };
}

/** Code without its fences, or without the four blanks of each line. */
function codeText(raw: string): string {
  const lines = raw.split('\n');
  const fence = /^(`{3,}|~{3,})/.exec(lines[0]!)?.[1];
  if (!fence) return lines.map((l) => l.replace(/^(?: {4}| {0,3}\t)/, '')).join('\n');
  const close = lines.length > 1 && new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}[ \\t]*$`).test(lines.at(-1)!);
  return lines.slice(1, close ? -1 : undefined).join('\n');
}

/** The definitions of the article that its text refers to: link addresses by label (the first counts), footnotes, properties. */
function definitions(blocks: readonly RawBlock[]): { links: Map<string, string>; notes: Set<string>; props: Map<string, PropModel> } {
  const links = new Map<string, string>();
  const notes = new Set<string>();
  const props = new Map<string, PropModel>();
  for (const b of blocks) {
    if (b.kind === 'footnote') notes.add(b.label!);
    if (b.kind === 'linkdef') {
      const m = /^\[((?:\\.|[^[\]\\])+)\]:\s*(<[^<>]*>|\S+)/.exec(b.raw);
      const label = m && linkLabel(m[1]!);
      if (label && !links.has(label)) links.set(label, plainAddress(m[2]!.replace(/^<(.*)>$/, '$1')));
      continue;
    }
    const text = notationText(b);
    for (const { kind, start, end } of constructSpans(text)) {
      if (kind !== 'prop') continue;
      const c = parseConstruct(text.slice(start, end));
      if (c.type === 'prop') props.set(c.model.id, c.model);
    }
  }
  return { links, notes, props };
}

/** The article's text in `lang` as blocks, with its gaps. Throws OpenMarkError, and ArticleError for a text that is not readable. */
export function renderArticle(source: string, { lang, refs, articleId, mode = 'project', codes }: Options): { blocks: Block[]; gaps: Gap[] } {
  const md = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (hasCriticOpener(splitFrontMatter(md).body)) throw new OpenMarkError(articleId);
  const bad = readError(md);
  if (bad) throw new ArticleError(bad.message, bad.line);

  // The whole article is read first, printed or not: a property may be defined where it is not printed.
  const { rubrics } = parseTree(md);
  const { links, notes, props } = definitions(rubrics.flatMap((r) => r.items.flatMap((it) => (isRawDiv(it) ? it.blocks : [it]))));
  const base = mode === 'base';
  const uiLang: UiLang = lang === 'fr' || lang === 'nl' ? lang : 'en';
  const doc = md.includes('{measure#') ? parseDoc(md) : null;
  const use = base || !doc ? null : measureUse(doc);
  /** An id can stand twice (`E-MEASURE`): the first is the one in use. */
  let usedPrinted = false;

  const blocks: Block[] = [];
  const gaps: Gap[] = [];
  const undecided = new Set<string>();
  let rubric = '';

  const gap = (code: string, detail: Record<string, string>): void => {
    gaps.push({ code, article: articleId, detail: { rubric, ...detail } });
  };
  /** The « … » of something undecided; a property shown again gives no second gap, nor does a library. */
  const blank = (kind: 'choice' | 'fill' | 'prop', id: string): Run[] => {
    if (!base && (kind !== 'prop' || !undecided.has(id))) gap('UNDECIDED', { kind, id });
    if (kind === 'prop') undecided.add(id);
    return [plainRun(ELLIPSIS)];
  };

  // ---- constructs

  const chosen = (kind: 'choice' | 'prop', m: { id: string; sel: string[] | null; options: OptionModel[] }): Run[] => {
    if (base) return joined(m.options.map((o) => [...valueText(o.label), ...(o.isDefault ? [plainRun(` (${DEFAULT_MARK[uiLang]})`)] : [])]), ' / ');
    const on = m.sel?.length ? m.options.filter((o) => m.sel!.includes(o.key)) : m.options.filter((o) => o.isDefault);
    return on.length ? joined(on.map((o) => valueText(o.label)), ', ') : blank(kind, m.id);
  };
  /** A value with its unit; null or '' = undecided. */
  const quantity = (kind: 'fill' | 'prop', id: string, raw: string | null | undefined, at: ReadonlyMap<string, string>): Run[] => {
    const unit = at.get('unit');
    const text = raw ? valueText(unit || at.get('type') === 'number' ? formatNumber(raw) : raw) : blank(kind, id);
    if (!unit) return text;
    const def = lang === 'fr' || lang === 'nl' ? UNITS.find((u) => u.key === unit)?.[lang] : undefined;
    return [...text, plainRun(` ${def || unit}`)];
  };
  const fill = (m: FillModel): Run[] => quantity('fill', m.id, base ? null : m.value, new Map(m.attrs));
  const prop = (m: PropModel, withName: boolean): Run[] => {
    const at = new Map(m.attrs);
    const op = at.get('op');
    const std = at.get('std');
    return joined([
      ...(withName ? [valueText(m.name)] : []),
      ...(op && !m.options.length ? [[plainRun(OPS[op] ?? op)]] : []),
      m.options.length ? chosen('prop', m) : quantity('prop', m.id, m.value ?? at.get('value'), at),
      ...(std ? [[plainRun(`(${std})`)]] : []),
    ], ' ');
  };
  /** How many measurements the block being read holds, and whether the one in use is among them. */
  let inBlock = { all: 0, used: false };
  const measure = (m: MeasureModel): Run[] => {
    inBlock.all += 1;
    const isUsed = m.id === use?.used?.id && !usedPrinted;
    if (isUsed) usedPrinted = inBlock.used = true;
    return base || isUsed ? measureRuns(m, uiLang, codes, base && m.isDefault ? ` (${DEFAULT_MARK[uiLang]})` : '') : [];
  };
  const holdsUsed = (b: RawBlock): boolean => {
    const text = notationText(b);
    return constructSpans(text).some((s) => s.kind === 'measure' && parseMeasurement(text.slice(s.start, s.end)).id === use?.used?.id);
  };
  const construct = (c: Construct): Run[] => {
    switch (c.type) {
      case 'choice': return chosen('choice', c.model);
      case 'fill': return fill(c.model);
      case 'prop': return prop(c.model, true);
      case 'propref': {
        const p = props.get(c.model.id);
        if (p) return prop(p, false);
        gap('PROP_UNKNOWN', { id: c.model.id });
        return [plainRun(c.model.id)];
      }
      case 'ref': {
        const code = refs.get(c.model.key);
        if (!code) gap('REF_UNKNOWN', { key: c.model.key });
        return [plainRun(code || c.model.key)];
      }
      case 'measure': return measure(c.model);
    }
  };

  // ---- text

  /** Something of kind `kind` that is not printed, or as typed; `text`: how it stands in the article. */
  const unprinted = (kind: InlineGap | 'code', text: string): void => {
    const shown = text.replace(/\s+/g, ' ').trim();
    if (kind === 'image') gap('FIGURE_MISSING', { src: /\]\((.*)\)$/s.exec(text)?.[1] ?? /^!\[\[([^|\]]*)/.exec(text)?.[1] ?? shown, reason: 'inline' });
    else gap('NOT_PRINTED', { kind, text: shown.length > 60 ? `${shown.slice(0, 59)}…` : shown });
  };
  /** How a text of the article is read: that of a block, a table or a title. Tags are told once in each. */
  const reading = (): Omit<InlineOptions, 'construct'> => {
    let toldHtml = false;
    return {
      definition: (label) => links.get(label),
      hasFootnote: (label) => notes.has(label),
      gap: (kind, text) => {
        if (kind !== 'html' || !toldHtml) unprinted(kind, text);
        toldHtml ||= kind === 'html';
      },
    };
  };
  const title = (text: string): Run[] => titleRuns(text, reading());

  // ---- blocks

  const frames = new Map<Quote, Frame>();
  const placeOf = (b: RawBlock): Place => {
    for (const q of b.quote) if (!frames.has(q)) frames.set(q, { callout: q.kind });
    return { ...(b.depth && { depth: b.depth }), ...(b.quote.length && { frames: b.quote.map((q) => frames.get(q)!) }) };
  };

  /** What a block prints; `prefix` stands before its text. */
  const print = (b: RawBlock, label: string): Block | null => {
    // a label that starts with the number of the item: that number stands before it
    const number = b.kind === 'item' && b.number !== null ? `${b.number}${b.marker!.at(-1)!} ` : null;
    const prefix = number && label.startsWith(number) && label[number.length] !== ':' ? label.slice(number.length) : label;
    const text = (): Run[] => mergeRuns([plainRun(prefix), ...inlineRuns(b.raw, { construct, ...reading() })]);
    switch (b.kind) {
      case 'figure': return figure(b.raw);
      case 'rule': return { kind: 'rule' };
      case 'code':
        if (!DRAWN.has((b.info ?? '').split(/\s/)[0]!.toLowerCase())) return { kind: 'code', text: codeText(b.raw) };
        unprinted('code', b.info!);
        return null;
      case 'math': case 'html': case 'embed':
        unprinted(b.kind, b.raw);
        return null;
      case 'heading': return { kind: 'title', level: b.level!, runs: text() };
      case 'footnote': return { kind: 'footnote', runs: mergeRuns([plainRun(b.label!, { script: 'sup' }), plainRun(' '), ...text()]) };
      case 'table': {
        const read = reading();
        const [header, ...rows] = tableRows(b.raw).map((row) => row.map((c) => inlineRuns(c, { construct, ...read })));
        return header ? { kind: 'table', header, rows } : null;
      }
      default: {
        inBlock = { all: 0, used: false };
        const runs = text();
        // a line that held nothing but measurements which do not print
        if (inBlock.all && !words(runs).trim()) return null;
        return b.kind === 'item'
          ? { kind: 'item', runs, label: b.number === null ? '' : `${b.number}${b.marker!.at(-1)!}`, task: b.task }
          : { kind: 'para', runs };
      }
    }
  };
  const opened = new Set<Quote>();
  /** `prefix` goes before the text of the first block that prints. */
  const printAll = (list: RawBlock[], prefix = ''): void => {
    let before = prefix;
    for (let i = 0; i < list.length; i += 1) {
      const b = list[i]!;
      const place = placeOf(b);
      b.quote.forEach((q, k) => {
        if (q.kind === null || opened.has(q)) return;
        opened.add(q);
        blocks.push({ kind: 'callout', runs: q.title ? title(q.title) : [plainRun(calloutLabel(q.kind, uiLang))], ...place, frames: place.frames!.slice(0, k + 1) });
      });
      if (isEmptyCallout(b) || SILENT.has(b.kind)) continue;
      const out = print(b, before);
      if (out) {
        before = '';
        blocks.push({ ...out, ...place });
      } else if (!base && b.kind === 'item' && inBlock.all && !inBlock.used) {
        // what continues the item of a measurement that is not in use goes with it, save the one in use
        const rest = itemRest(list.slice(i));
        if (!rest.some((x) => holdsUsed(x))) i += rest.length;
      }
    }
  };

  for (const r of rubrics) {
    if (r.classes.includes('noprint') || (r.key !== null && rubricDef(r.key)?.print === false)) continue;
    rubric = rubricKey(r);
    if (r.level) blocks.push({ kind: 'heading', level: r.level, rubric: r.key, runs: title(r.title) });
    if (r.key === 'measure' && use) {
      const twice = use.list.find((m, i) => use.list.findIndex((x) => x.id === m.id) < i);
      if (twice) gap('MEASURE_REPEATED', { id: twice.id });
      if (use.clash.length) gap('MEASURE_SEVERAL', { ids: use.clash.map((m) => m.id).join(', ') });
      else if (use.open) gap('UNDECIDED', { kind: 'measure', id: use.used!.id });
    }
    // the selected variants of each group, else its defaults
    const shown = new Set<RawDiv>();
    const unselected = new Map<RawDiv, RawDiv[]>();
    const attr = (d: RawDiv, key: string): string | true | undefined => d.attrs.find(([k]) => k === key)?.[1];
    const groups = variantGroups(r.items, (it) => isRawDiv(it) && it.kind === 'variant', (it) => !isRawDiv(it) && BETWEEN_VARIANTS.has(it.kind)) as RawDiv[][];
    for (const g of groups) {
      const on = base ? g : shownOf(g, (d, flag) => !!attr(d, flag));
      on.forEach((d) => shown.add(d));
      if (!on.length) unselected.set(g[0]!, g);
    }
    let loose: RawBlock[] = [];
    const flush = (): void => {
      printAll(loose);
      loose = [];
    };
    for (const it of r.items) {
      if (!isRawDiv(it)) {
        loose.push(it);
        continue;
      }
      flush();
      const group = unselected.get(it);
      if (group) {
        gap('VARIANT_UNSELECTED', { variants: group.map((d) => d.id).join(', ') });
        const labels = group.map((d) => attr(d, 'label') || d.id).join(' / ');
        blocks.push({ kind: 'para', runs: [plainRun(`[${UNSELECTED[uiLang]} : ${labels}]`)] });
      }
      if (it.kind === 'optional' ? base || !attr(it, 'drop') : shown.has(it)) {
        printAll(it.blocks, base && it.kind === 'variant' ? `${attr(it, 'label') || it.id}${lang === 'fr' ? ' :' : ':'} ` : '');
      }
    }
    flush();
  }
  return { blocks, gaps };
}
