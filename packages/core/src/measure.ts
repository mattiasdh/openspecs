// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The measurements of an article, `{measure#m1: method | unit=m2 | nature=QF}` (format 1.0,
// section 7): which there are, which one is in use and what a quantity line points to. Pure, on the
// model `Doc`.
import { hasFlag, allBlocks, allDivs, isDiv, type Doc, type DocBlock, type DocDiv } from './model/doc.ts';
import { notationText } from './model/blocks.ts';
import { parseConstruct, parseMeasurement, writeMeasurement, type MeasureModel } from './notation/constructs.ts';
import { NotationError, type OptionModel } from './notation/notation.ts';
import { BETWEEN_VARIANTS, shownOf, variantGroups } from './model/variants.ts';
import { cellSource, cellText, constructSpans, mapCells } from './notation/scan.ts';
import { OFFICE_CODES, type Codes } from './office.ts';

export const MEASURE_RUBRIC = 'measure';

/** What the form changes of a measurement; the others of its fields stay. */
export type MeasureChange = Partial<Pick<MeasureModel, 'method' | 'unit' | 'nature' | 'when' | 'isDefault' | 'sel'>>;

const BREAK = /(\\?)<br[ \t]*\/?>/gi;
/** The lines of a method: `<br>` parts them, `\<br>` is text. */
export const methodLines = (method: string): string[] => method.replace(BREAK, (all, escape) => (escape ? all : '\0')).split('\0').map((x) => x.trim());

/** The measurements in the text of a block, in order; a malformed one is left out. */
function measuresIn(b: DocBlock): MeasureModel[] {
  const text = notationText(b);
  return constructSpans(text).filter((s) => s.kind === 'measure').flatMap(({ start, end }) => {
    try {
      return [parseMeasurement(text.slice(start, end))];
    } catch (e) {
      if (e instanceof NotationError) return [];
      throw e;
    }
  });
}

/** Every measurement of the article, in the order of the document. */
export const listMeasures = (d: Doc): MeasureModel[] => allBlocks(d).flatMap(measuresIn);

/** A variant or part of the article, and whether a project prints it: an optional part unless it is dropped. */
function printedDivs(d: Doc): Set<DocDiv> {
  const out = new Set(allDivs(d).filter((v) => v.kind === 'optional' && !hasFlag(v, 'drop')));
  for (const r of d.rubrics) {
    const groups = variantGroups(r.items, (it) => isDiv(it) && it.kind === 'variant', (it) => !isDiv(it) && BETWEEN_VARIANTS.has(it.kind));
    for (const g of groups) for (const v of shownOf(g as DocDiv[], hasFlag)) out.add(v);
  }
  return out;
}

/** What the other decisions of a project say about its measurements. */
export interface MeasureUse {
  /** The measurements whose part prints: the others do not count. */
  list: MeasureModel[];
  /** The one in use; null without any, and when what is selected leads to several (`clash`). */
  used: MeasureModel | null;
  /** Is the one in use settled? A default, of its own or of a variant or option, is a proposal and no decision. */
  decided: boolean;
  /** Nothing says which is in use, not even a default: the first is. */
  open: boolean;
  /** The measurements that what is selected leads to, when they are several and nothing tells which counts. */
  clash: MeasureModel[];
}

/** The keys of its unit and nature, for a code or an alias; a sum to justify is counted in euro, whatever unit is written. */
export function keysOf(m: Pick<MeasureModel, 'unit' | 'nature'>, codes: Codes = OFFICE_CODES): { unit: string | null; nature: string | null } {
  const nature = m.nature && codes.nature(m.nature);
  return { unit: nature === 'SAJ' && m.unit ? 'EUR' : m.unit && codes.unit(m.unit), nature };
}

/** A lump sum is a global price in euro (rule 13.6): its quantity is 1 where no quantity line says otherwise. */
export function isLumpSum(m: Pick<MeasureModel, 'unit' | 'nature'>, codes: Codes = OFFICE_CODES): boolean {
  const { unit, nature } = keysOf(m, codes);
  return unit === 'EUR' && nature === 'PG';
}

/** What a measurement still lacks. Of one « pour mémoire » nothing is measured: it may go without a unit. */
export const lacks = (m: Pick<MeasureModel, 'unit' | 'nature'>): ('unit' | 'nature')[] =>
  (['unit', 'nature'] as const).filter((field) => !m[field] && !(field === 'unit' && keysOf(m).nature === 'PM'));

export const sameWhen = (a: MeasureModel, b: MeasureModel): boolean => [...a.when].sort().join() === [...b.when].sort().join();

/**
 * Which of the measurements `list` is in use. `chosen`: the variants and options that are selected;
 * `proposed`: the defaults of the groups where none is.
 */
export function useOf(list: MeasureModel[], chosen: ReadonlySet<string>, proposed: ReadonlySet<string>): MeasureUse {
  const isTied = (m: MeasureModel): boolean => m.when.some((id) => chosen.has(id) || proposed.has(id));
  const pick = (some: MeasureModel[]): MeasureModel | undefined => some.find((m) => m.isDefault) ?? some[0];
  const tied = list.filter(isTied);
  const several = (some: readonly MeasureModel[]): boolean => new Set(some.map((m) => m.id)).size > 1; // an id that stands twice is no choice
  // they go with other variants or options, or with the same and none is the default
  const clash = !list.some((m) => m.sel) && several(tied) && (!tied.every((m) => sameWhen(m, tied[0]!)) || !tied.some((m) => m.isDefault)) ? tied : [];
  if (clash.length) return { list, used: null, decided: false, open: true, clash };
  const used = list.find((m) => m.sel) ?? pick(tied) ?? pick(list.filter((m) => !m.when.length)) ?? pick(list) ?? null;
  const decided = !several(list) || list.some((m) => m.sel || m.when.some((id) => chosen.has(id)));
  return { list, used, decided, open: !decided && !used!.isDefault && !isTied(used!), clash };
}

/** The options of a choice or property that count, added to those selected or to the defaults. */
export function addOptions(m: { sel?: string[] | null; options: OptionModel[] }, chosen: Set<string>, proposed: Set<string>): void {
  if (m.sel?.length) m.sel.forEach((id) => chosen.add(id));
  else m.options.forEach((o) => o.isDefault && proposed.add(o.key));
}

/** The blocks that a project prints: all but those of variants that are not taken and of optional parts that are dropped. */
export function printedBlocks(d: Doc): DocBlock[] {
  const printed = printedDivs(d);
  return d.rubrics.flatMap((r) => r.items.flatMap((it) => (!isDiv(it) ? [it] : printed.has(it) ? it.blocks : [])));
}

/**
 * The variants and options that the `when` of a measurement can wait for: those selected (`chosen`), and the
 * defaults of the groups where none is (`proposed`), since the project prints these. A choice in a part that does
 * not print leads to nothing.
 */
export function selectedIds(d: Doc): { chosen: Set<string>; proposed: Set<string> } {
  const chosen = new Set<string>();
  const proposed = new Set<string>();
  for (const v of printedDivs(d)) if (v.kind === 'variant') (hasFlag(v, 'sel') ? chosen : proposed).add(v.id);
  for (const b of printedBlocks(d)) {
    const text = notationText(b);
    for (const { kind, start, end } of constructSpans(text)) {
      if (kind !== 'choice' && kind !== 'prop') continue;
      try {
        const c = parseConstruct(text.slice(start, end));
        if (c.type === 'choice' || c.type === 'prop') addOptions(c.model, chosen, proposed);
      } catch (e) {
        if (!(e instanceof NotationError)) throw e;
      }
    }
  }
  return { chosen, proposed };
}

/** The measurement in use in a project: it follows what the project prints. */
export function measureUse(d: Doc): MeasureUse {
  const list = printedBlocks(d).flatMap(measuresIn);
  const { chosen, proposed } = list.some((m) => m.when.length) ? selectedIds(d) : { chosen: new Set<string>(), proposed: new Set<string>() };
  return useOf(list, chosen, proposed);
}

/**
 * The measurement a quantity line points to. `ref`: its id, or that of a variant or option leading to
 * one measurement, or to several of one unit; null needs one only, or one selected, among those that print.
 * `missing`: the line has to say which; `unknown`: what it says leads to none, or to several units.
 */
export function measureOf(list: readonly MeasureModel[], ref: string | null, printed: readonly MeasureModel[] = list, codes: Codes = OFFICE_CODES): MeasureModel | 'missing' | 'unknown' {
  if (ref === null) return (printed.length === 1 ? printed[0] : printed.find((m) => m.sel)) ?? 'missing';
  const own = list.find((m) => m.id === ref);
  if (own) return own;
  const tied = list.filter((m) => m.when.includes(ref));
  return tied.length && tied.every((m) => keysOf(m, codes).unit === keysOf(tied[0]!, codes).unit) ? tied[0]! : 'unknown';
}

// ------------------------------------------------------------------ edits

/** Replaces the measurements of a block by what `f` makes of them. */
export function eachMeasure(b: DocBlock, f: (m: MeasureModel) => MeasureModel): void {
  if (!notationText(b)) return;
  const table = b.kind === 'table';
  const inText = (raw: string): string => {
    let out = '';
    let at = 0;
    for (const { kind, start, end } of constructSpans(raw)) {
      if (kind !== 'measure') continue;
      const source = raw.slice(start, end);
      let m: MeasureModel;
      try {
        m = parseMeasurement(table ? cellText(source) : source);
      } catch (e) {
        if (e instanceof NotationError) continue;
        throw e;
      }
      const next = f(m);
      if (next === m) continue;
      const written = writeMeasurement(next);
      out += raw.slice(at, start) + (table ? cellSource(written) : written);
      at = end;
    }
    return out + raw.slice(at);
  };
  b.raw = table ? mapCells(b.raw, inText) : inText(b.raw);
}

/** What continues the item that starts `blocks`: the blocks after it that stand deeper. */
export function itemRest<T extends Pick<DocBlock, 'kind' | 'depth'>>(blocks: readonly (T | DocDiv)[]): T[] {
  const [first, ...after] = blocks as T[];
  if (first?.kind !== 'item') return [];
  const end = after.findIndex((x) => !(x.depth > first.depth)); // a part has no depth
  return end < 0 ? after : after.slice(0, end);
}
