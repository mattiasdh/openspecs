// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The export document written into an office's Word template. `patchDocument` of `docx` puts the
// blocks in place of {{content}} and fills the fields; what it does not do (styles by name, the
// contents list, the language of the text, a .dotx saved as .docx) is done in the XML before it.
import {
  AlignmentType, Bookmark, BorderStyle, ExternalHyperlink, ImageRun, LineRuleType, Paragraph, patchDocument, PatchType, Tab, Table, TableCell, TableRow, TextRun,
  WidthType, type IParagraphOptions, type ParagraphChild,
} from 'docx';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { DocBlock, ExportDoc } from '../render/document.ts';
import type { Frame, Gap, Run } from 'openspecs-core/render/types';
import { fieldValues } from '../template/fields.ts';
import { attribute, child, descendants, edited, escapeXml, parseXml, type Edit, type Element } from '../template/xml.ts';
import { openWord } from '../template/zip.ts';
import { completeStyles, isNumbered, listIndent, readStyles, withLanguage, type Styles } from './docx-styles.ts';

/** `width` and `height` in pixels. */
export interface Image { bytes: Uint8Array; type: 'png' | 'jpg' | 'gif' | 'bmp'; width: number; height: number }

const DOCUMENT = 'word/document.xml';
const RELATIONSHIPS = 'word/_rels/document.xml.rels';
const STYLES = 'word/styles.xml';
const SETTINGS = 'word/settings.xml';
const NUMBERING = 'word/numbering.xml';
const TYPES = '[Content_Types].xml';

/** Word's deepest heading style: a rubric below it is a bold paragraph. */
const MAX_WORD_LEVEL = 9;
/** Twentieths of a point in a pixel at 96 dpi. */
const TWIPS = 15;
/** How far a plain quote stands to the right, in twentieths of a point. */
const QUOTE = 360;
/** On every computer, as the PDF needs it too. */
const CODE_FONT = 'Courier New';
/** A figure is no higher than this part of the text area: its caption fits below it. */
const MAX_HEIGHT = 0.8;
const LANGUAGES: Record<string, string> = { fr: 'fr-BE', nl: 'nl-BE' };
const NO_FIGURE: Record<string, string> = { fr: 'figure manquante\u00a0', nl: 'afbeelding ontbreekt' };
/** A tag up to the id of a relationship in it, and that id. */
const ID = /(<(?:[^<>"]|"[^"]*")*? (?:r:\w+|Id)=")([^"]+)/g;
/** The libraries put the name of the file as alt text: that is no caption. */
const IMAGE_NAME = /\.(?:png|jpe?g|gif|svg|webp|bmp|tiff?)$/i;

// ------------------------------------------------------------------ text

/** What XML 1.0 does not allow, half a surrogate pair included, and STAND_IN. */
// oxlint-disable-next-line no-control-regex
const NOT_ALLOWED = /[^\t\n\r\x20-\uD7FF\uE000-\uFDCF\uFDD1-\uFFFD\u{10000}-\u{10FFFF}]/gu;
/**
 * Stands for « { » in the texts handed to `patchDocument`, which would otherwise read a field in
 * them (`{{date}}` in an article), and becomes « { » again afterwards. Not a character of Unicode.
 */
const STAND_IN = '\uFDD0';
const allowed = (s: string): string => s.replace(NOT_ALLOWED, '');
const guarded = (s: string): string => allowed(s).replaceAll('{', STAND_IN);

/** Word calls a file damaged for a link it cannot read as an address. */
function isLinkable(address: string): boolean {
  try {
    return !/%(?![\da-f]{2})/i.test(new URL(allowed(address)).href);
  } catch {
    return false;
  }
}

/** The text runs of `runs`; a line end is a line break. */
function textRuns(runs: readonly Run[], bold = false, style?: string): TextRun[] {
  return runs.flatMap((r) =>
    guarded(r.text).split(/\r\n?|\n/).map((line, i) => new TextRun({
      children: line.split('\t').flatMap((t, k) => [...(k ? [new Tab()] : []), ...(t ? [t] : [])]),
      ...((r.bold || bold) && { bold: true }),
      ...(r.italic && { italics: true }),
      ...(r.strike && { strike: true }),
      ...(r.highlight && { highlight: 'yellow' as const }),
      ...(r.code && { font: CODE_FONT }),
      ...(r.script === 'sub' && { subScript: true }),
      ...(r.script === 'sup' && { superScript: true }),
      ...(i && { break: 1 }),
      ...(style && { style }),
    })));
}

/** The look of a heading comes from its style: sub- and superscripts stay, links and the highlight. */
const scriptsOnly = (runs: readonly Run[]): Run[] => runs.map((r) => ({ ...r, bold: false, italic: false }));

const typed = (text: string): Run => ({ text, bold: false, italic: false, script: '', address: '' });

const fileName = (src: string): string => src.split('/').at(-1)!;

function runsOf(b: DocBlock): Run[] {
  if (b.kind === 'table') return [b.header, ...b.rows].flat(2);
  if (b.kind === 'code') return [{ ...typed(b.text), code: true }];
  return b.kind === 'figure' || b.kind === 'rule' ? [] : b.runs;
}

/** The box of a task before its text, with the signs of Word's own check boxes: ticked for any sign but a blank, as in Obsidian. */
const taskBox = (task: string | null): Run[] => (task === null ? [] : [typed(task.trim() ? '☒\u00a0' : '☐\u00a0')]);

/** The outermost callout a block stands in: Word can draw no frame in a frame, so what it holds shares its one. */
const boxOf = (b: DocBlock): Frame | undefined => b.frames?.find((f) => f.callout !== null);

// ------------------------------------------------------------------ the template

/** Width and height of the text at `offset` of the document, in twentieths of a point. */
function textArea(root: Element, offset: number): { width: number; height: number } {
  const section = descendants(root, 'w:sectPr').find((s) => s.start > offset && s.parent!.name !== 'w:sectPrChange');
  const measure = (el: Element | undefined, name: string, fallback: number): number => {
    const value = Number(attribute(el, name) ?? fallback);
    return Number.isFinite(value) ? Math.abs(value) : fallback;
  };
  const [size, margin, columns] = ['w:pgSz', 'w:pgMar', 'w:cols'].map((name) => child(section, name));
  const width = measure(size, 'w:w', 11906) - measure(margin, 'w:left', 1417) - measure(margin, 'w:right', 1417) - measure(margin, 'w:gutter', 0);
  const count = measure(columns, 'w:num', 1) || 1;
  return {
    width: (width - (count - 1) * measure(columns, 'w:space', 720)) / count,
    height: measure(size, 'w:h', 16838) - measure(margin, 'w:top', 1417) - measure(margin, 'w:bottom', 1417),
  };
}

const without = (xml: string, el: Element, part: Element | undefined): string =>
  (part ? xml.slice(el.start, part.start) + xml.slice(part.end, el.end) : xml.slice(el.start, el.end));

/** The marks between `from` and `to` that begin (`w:bookmarkStart`) or end (`w:bookmarkEnd`) a bookmark. */
const bookmarkMarks = (root: Element, name: 'w:bookmarkStart' | 'w:bookmarkEnd', from: number, to: number): Element[] =>
  descendants(root, name).filter((e) => e.start >= from && e.end <= to);
const textAt = (xml: string, elements: Element[]): string => elements.map((e) => xml.slice(e.start, e.end)).join('');

const isOn = (el: Element | undefined): boolean => !!el && !['0', 'false', 'off'].includes(attribute(el, 'w:val') ?? '');
const breaksPage = (p: Element | undefined): boolean => isOn(child(p, 'w:pPr', 'w:pageBreakBefore'));
const textOf = (p: Element): string => descendants(p, 'w:t').map((t) => t.text).join('');

interface Contents { code: string; levels: [from: number, to: number] | null; first: Element; last: Element; begin: Element; end: Element }

/** A list of figures or of marked entries: Word makes it, the headings do not. */
const isOtherList = (code: string): boolean => /\\[acf]\b/.test(code);

/** The heading levels a TOC field lists; null for one by other styles only (« \t » alone). */
function tocLevels(code: string): [number, number] | null {
  const range = /\\o\s*"?\s*(\d)\s*-\s*(\d)/.exec(code);
  if (range) return [Number(range[1]), Number(range[2])];
  return /\\t\b/.test(code) && !/\\o\b/.test(code) ? null : [1, MAX_WORD_LEVEL];
}

/** The contents lists of the document, written as one element or as begin, code, separator and end. */
function contentsFields(root: Element): Contents[] {
  const found: Contents[] = [];
  const add = (code: string, begin: Element, end: Element): void => {
    if (/^\s*TOC\b/i.test(code)) found.push({ code, levels: tocLevels(code), first: begin.parent!, last: end.parent!, begin, end });
  };
  const open: { code: string; begin: Element }[] = [];
  const walk = (el: Element): void => {
    if (el.name === 'w:fldSimple') add(attribute(el, 'w:instr') ?? '', el, el);
    if (el.name === 'w:instrText' && open.length) open.at(-1)!.code += el.text;
    if (el.name === 'w:fldChar') {
      const type = attribute(el, 'w:fldCharType');
      if (type === 'begin') open.push({ code: '', begin: el.parent! });
      const field = type === 'end' && open.pop();
      if (field) add(field.code, field.begin, el.parent!);
    }
    el.children.forEach(walk);
  };
  walk(root);
  return found;
}

/** A heading of the contents list. */
interface Entry { level: number; anchor: string; runs: Run[] }

const mark = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const instruction = (code: string): string => `<w:r><w:instrText xml:space="preserve">${escapeXml(code)}</w:instrText></w:r>`;

/** The list `field` with an entry per heading, still one field, so that Word can make it again. */
function filledContents(xml: string, root: Element, field: Contents, entries: Entry[], styles: Styles, width: number): Edit {
  const { first, last, begin, end } = field;
  const [firstPr, lastPr] = [first, last].map((p) => child(p, 'w:pPr'));
  const before = xml.slice(firstPr?.end ?? first.innerStart, begin.start);
  // a bookmark that starts or ends among the old entries has its other half elsewhere
  const marks = (['w:bookmarkStart', 'w:bookmarkEnd'] as const).flatMap((name) => bookmarkMarks(root, name, begin.start, end.end));
  const after = textAt(xml, marks) + xml.slice(end.end, last.innerEnd);
  const properties = (pPr: Element | undefined, left?: Element): string => (pPr ? without(xml, pPr, left) : '');
  const shows = (s: string): boolean => /<w:(?:t|tab|br|drawing|pict|object)[\s/>]/.test(s);
  const own = shows(before); // text above the list, in its first paragraph

  // Word sets the tab before the page number in each entry, not in the style
  const isRight = (t: Element): boolean => ['right', 'end'].includes(attribute(t, 'w:val') ?? '');
  const siblings = first.parent!.children;
  const old = siblings.slice(siblings.indexOf(first), siblings.indexOf(last) + 1).flatMap((p) => descendants(p, 'w:tab')).find(isRight);
  const tab = `<w:tabs><w:tab w:val="right" w:leader="${attribute(old, 'w:leader') ?? 'dot'}" w:pos="${attribute(old, 'w:pos') ?? Math.round(width)}"/></w:tabs>`;

  const open = `${own ? '' : before}${mark('begin')}${instruction(field.code)}${mark('separate')}`;
  const closing = first !== last || shows(after) || !!child(lastPr, 'w:sectPr');
  const lines = entries.map(({ level, anchor, runs }, i) => {
    const name = `toc ${level}`;
    const style = styles.id(name);
    const pageBreak = !i && !own && breaksPage(first) ? '<w:pageBreakBefore/>' : '';
    const tabbed = styles.inherited(name, (s) => child(s, 'w:pPr', 'w:tabs')?.children.find(isRight));
    const text = runs.map((r) =>
      `<w:r>${r.script && `<w:rPr><w:vertAlign w:val="${r.script === 'sub' ? 'subscript' : 'superscript'}"/></w:rPr>`}<w:t xml:space="preserve">${escapeXml(guarded(r.text).replace(/\s/g, (c) => (c === '\u00a0' ? c : ' ')))}</w:t></w:r>`).join('');
    // the page is not known here: Word fills it in
    const page = `${mark('begin')}${instruction(` PAGEREF ${anchor} \\h `)}${mark('separate')}<w:r><w:t>1</w:t></w:r>${mark('end')}`;
    return `<w:p><w:pPr>${style ? `<w:pStyle w:val="${escapeXml(style)}"/>` : ''}${pageBreak}${tabbed ? '' : tab}</w:pPr>${i ? '' : open}`
      + `<w:hyperlink w:anchor="${anchor}" w:history="1">${text}<w:r><w:tab/></w:r>${page}</w:hyperlink>${!closing && i === entries.length - 1 ? mark('end') + after : ''}</w:p>`;
  });
  // the section ends with the list, not above it
  if (own) lines.unshift(`<w:p>${properties(firstPr, first === last ? child(firstPr, 'w:sectPr') : undefined)}${before}</w:p>`);
  if (closing) {
    // a paragraph that held the whole list broke the page above it, not below
    const kept = first === last ? properties(lastPr).replace(/<w:pageBreakBefore[^>]*>/, '') : properties(lastPr);
    lines.push(`<w:p>${kept}${mark('end')}${after}</w:p>`);
  }
  return { start: first.start, end: last.end, text: lines.join('') };
}

/** What follows `updateFields` in settings.xml, whose order Word checks. */
const AFTER_UPDATE = new Set([
  'w:hdrShapeDefaults', 'w:footnotePr', 'w:endnotePr', 'w:compat', 'w:docVars', 'w:rsids', 'm:mathPr', 'w:attachedSchema', 'w:themeFontLang',
  'w:clrSchemeMapping', 'w:doNotIncludeSubdocsInStats', 'w:doNotAutoCompressPictures', 'w:forceUpgrade', 'w:captions', 'w:readModeInkLockDown',
  'w:smartTagType', 'sl:schemaLibrary', 'w:shapeDefaults', 'w:doNotEmbedSmartTags', 'w:decimalSymbol', 'w:listSeparator',
]);

/** settings.xml by which Word asks at opening whether to update the fields, or does not. */
function askingUpdate(xml: string, ask: boolean): string {
  const settings = child(parseXml(xml), 'w:settings');
  if (!settings) return xml;
  const edits: Edit[] = settings.children.filter((c) => c.name === 'w:updateFields').map(({ start, end }) => ({ start, end, text: '' }));
  const at = settings.children.find((c) => AFTER_UPDATE.has(c.name) || /^w1\d/.test(c.name))?.start ?? settings.innerEnd;
  if (ask) edits.push({ start: at, end: at, text: '<w:updateFields w:val="true"/>' });
  return edited(xml, edits);
}

const ATTACHED = /\/attachedTemplate$/;

/**
 * Takes the link to the template the Word file was made from out of `zip`: Word needs it no more,
 * and whoever receives the document would read a path of a server in it.
 */
function detachTemplate(zip: Record<string, Uint8Array>): void {
  for (const path of Object.keys(zip)) {
    const [name, isGone] = /\.rels$/i.test(path)
      ? ['Relationship', (el: Element) => ATTACHED.test(attribute(el, 'Type') ?? '')] as const
      : /(?:^|\/)settings\d*\.xml$/i.test(path) ? ['w:attachedTemplate', () => true] as const : [''];
    if (!isGone) continue;
    const xml = strFromU8(zip[path]!);
    if (!xml.includes('attachedTemplate')) continue;
    zip[path] = strToU8(edited(xml, descendants(parseXml(xml), name).filter(isGone).map(({ start, end }) => ({ start, end, text: '' }))));
  }
}

// ------------------------------------------------------------------ blocks

/** Column widths by the longest text of each, so that a column of codes stays narrow. */
function columnWidths(rows: Run[][][], width: number): number[] {
  const count = Math.max(...rows.map((r) => r.length));
  const weights = Array.from({ length: count }, (_, i) =>
    Math.min(Math.max(...rows.map((r) => (r[i] ?? []).reduce((n, run) => n + run.text.length, 0)), 6), 45));
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => Math.floor((width * w) / total));
}

class Writer {
  readonly gaps: Gap[] = [];
  /** The article of the block being written, for the gaps. */
  private article = '';
  /** The callouts drawn so far, with their place in the text: how many there were before, and the lists and quotes around them. */
  private readonly boxes = new Map<Frame, { nth: number; depth: number; quotes: number }>();
  /** Where the list items of the template stand. */
  private readonly list: { left: number; hanging: number };

  constructor(
    private readonly styles: Styles,
    private readonly images: ReadonlyMap<string, Image>,
    private readonly area: { width: number; height: number },
    private readonly lang: string,
    numberingXml: string,
  ) {
    this.list = listIndent(styles, numberingXml);
  }

  private children(runs: readonly Run[], bold = false): ParagraphChild[] {
    const out: ParagraphChild[] = [];
    for (let i = 0; i < runs.length; ) {
      const { address } = runs[i]!;
      let end = i + 1;
      while (end < runs.length && runs[end]!.address === address) end += 1;
      const part = runs.slice(i, end);
      const linked = !!address && isLinkable(address);
      if (address && !linked) this.gaps.push({ code: 'LINK_INVALID', article: this.article, detail: { address } });
      if (linked) out.push(new ExternalHyperlink({ link: guarded(address), children: textRuns(part, bold, this.styles.id('hyperlink')) }));
      else out.push(...textRuns(part, bold));
      i = end;
    }
    return out;
  }

  /** Where the template justifies its text: not in a table cell, nor beside a line break, whose line Word would stretch. */
  private ragged(runs: readonly Run[], inCell = false): IParagraphOptions {
    const justified = this.styles.inherited('normal', (s) => attribute(child(s, 'w:pPr', 'w:jc'), 'w:val')) === 'both';
    return justified && (inCell || runs.some((r) => /[\r\n]/.test(r.text))) ? { alignment: AlignmentType.LEFT } : {};
  }

  /** The left indent of text within `depth` list items and `quotes` plain quotes. */
  private left(depth: number, quotes: number): number {
    return (depth && this.list.left + (depth - 1) * this.list.hanging) + quotes * QUOTE;
  }

  /** `left` of a block, for one in a callout that of the callout. */
  private indent(b: DocBlock): number {
    const box = boxOf(b);
    if (!box) return this.left(b.depth ?? 0, b.frames?.length ?? 0);
    if (!this.boxes.has(box)) this.boxes.set(box, { nth: this.boxes.size + 1, depth: b.depth ?? 0, quotes: b.frames!.indexOf(box) });
    const { depth, quotes } = this.boxes.get(box)!;
    return this.left(depth, quotes);
  }

  /** `breakPage`: the text starts on a new page. `anchors`: the bookmark of each heading in a contents list. */
  write(all: readonly DocBlock[], breakPage: boolean, anchors: ReadonlyMap<DocBlock, string>): (Paragraph | Table)[] {
    // a paragraph of which nothing prints leaves no empty line
    const blocks = all.filter((b) => b.kind !== 'para' || b.runs.length);
    const out: (Paragraph | Table)[] = [];
    blocks.forEach((b, i) => {
      this.article = b.article ?? '';
      const above = blocks[i - 1]?.kind;
      const left = this.indent(b);
      if (b.kind === 'table') {
        // Word makes one table of two that follow each other
        if (above === 'table' || (!i && breakPage)) out.push(new Paragraph({ pageBreakBefore: !i }));
        out.push(this.table([b.header, ...b.rows], left));
        return;
      }
      const place: IParagraphOptions = {
        ...(!i && breakPage && { pageBreakBefore: true }),
        ...(above === 'table' && b.kind !== 'heading' && { spacing: { before: 120 } }), // a table has no space below it
        ...(left && { indent: { left } }),
      };
      if (b.kind === 'heading') out.push(this.heading(b, place, anchors.get(b)));
      else if (b.kind === 'figure') out.push(...this.figure(b, place, left));
      else if (boxOf(b)) out.push(this.boxed(b, place, left, blocks[i + 1]));
      else if (b.kind === 'item') out.push(this.item(b, place));
      else if (b.kind === 'rule') out.push(new Paragraph({ ...place, border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: '7F7F7F' } } }));
      else if (b.kind === 'title' || b.kind === 'callout') out.push(new Paragraph({ ...place, keepNext: true, children: this.children(b.runs, true) }));
      else out.push(this.text(b, place));
    });
    // Word wants a paragraph after a table that ends the text
    if (blocks.at(-1)?.kind === 'table') out.push(new Paragraph({}));
    return out;
  }

  private text(b: DocBlock, place: IParagraphOptions): Paragraph {
    const runs = runsOf(b);
    return new Paragraph({ ...place, ...this.ragged(runs), ...(b.kind === 'code' && { alignment: AlignmentType.LEFT }), children: this.children(runs) });
  }

  /** The number is typed: it is the one of the article, wherever its list was interrupted. A bullet is that of the style. */
  private item(b: DocBlock & { kind: 'item' }, place: IParagraphOptions): Paragraph {
    const own = isNumbered(this.styles, 'list bullet');
    const numbering: IParagraphOptions = b.label ? { ...(own && { numbering: false }) } : own ? {} : { bullet: { level: 0 } };
    const [depth, quotes] = [b.depth ?? 0, b.frames?.length ?? 0];
    const isAsStyle = !depth && !quotes && !b.label;
    return new Paragraph({
      ...place,
      ...this.ragged(b.runs),
      ...numbering,
      style: this.styles.id('list bullet'),
      ...(!isAsStyle && { indent: { left: this.left(depth + 1, quotes), hanging: this.list.hanging } }),
      children: this.children([...(b.label ? [typed(`${b.label}\t`)] : []), ...taskBox(b.task), ...b.runs]),
    });
  }

  private heading(b: DocBlock & { kind: 'heading' }, place: IParagraphOptions, anchor?: string): Paragraph {
    if (b.level > MAX_WORD_LEVEL) return new Paragraph({ ...place, keepNext: true, children: this.children(scriptsOnly(b.runs), true) });
    const name = `heading ${b.level}`;
    const children = this.children(scriptsOnly(b.runs));
    return new Paragraph({
      ...place,
      style: this.styles.id(name),
      // the text holds its number: one more from the style would stand before it
      ...(isNumbered(this.styles, name) && { numbering: false as const }),
      children: anchor ? [new Bookmark({ id: anchor, children })] : children,
    });
  }

  /**
   * A paragraph of a callout. Word draws one frame around paragraphs that follow each other with the
   * same borders and indents: what stands further to the right in it does so by blanks.
   */
  private boxed(b: DocBlock, place: IParagraphOptions, left: number, next?: DocBlock): Paragraph {
    const box = boxOf(b)!;
    const isHead = b.kind === 'callout';
    const { nth, depth, quotes } = this.boxes.get(box)!;
    const name = 'spec callout';
    const style = this.styles.id(name);
    const indent = Number(this.styles.inherited(name, (s) => {
      const ind = child(s, 'w:pPr', 'w:ind');
      return attribute(ind, 'w:left') ?? attribute(ind, 'w:start');
    }) ?? 0);
    const side = { style: BorderStyle.SINGLE, size: 8, space: 4, color: '7F7F7F' };
    const aside = left + (nth % 2); // 1/20 point, no eye sees it: the next callout has a frame of its own
    const deeper = (b.depth ?? 0) - depth + b.frames!.length - quotes - 1;
    const sign = b.kind === 'item' ? [typed(`${b.label || '•'}\u00a0`), ...taskBox(b.task)] : [];
    const blanks = '\u00a0\u00a0\u00a0'.repeat(Math.max(deeper, 0));
    const runs = runsOf(b).map((r) => (blanks ? { ...r, text: r.text.replace(/\r\n?|\n/g, `$&${blanks}`) } : r));
    return new Paragraph({
      ...place,
      ...this.ragged(runs),
      ...(b.kind === 'code' && { alignment: AlignmentType.LEFT }),
      ...((isHead || b.kind === 'title') && next && boxOf(next) === box && { keepNext: true }),
      ...(style
        ? { style, ...(aside && { indent: { left: indent + aside } }) }
        : { border: { top: side, left: side, bottom: side, right: side }, indent: { left: 113 + aside, right: 113 } }),
      children: this.children([...(blanks ? [typed(blanks)] : []), ...sign, ...runs], isHead || b.kind === 'title'),
    });
  }

  private table(rows: Run[][][], left: number): Table {
    const widths = columnWidths(rows, this.area.width - left);
    return new Table({
      style: this.styles.id('table grid'),
      width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
      columnWidths: widths,
      ...(left && { indent: { size: left, type: WidthType.DXA } }),
      rows: rows.map((row, i) => new TableRow({
        ...(!i && { tableHeader: true }),
        cantSplit: true,
        children: widths.map((_, k) => new TableCell({
          // the space the template puts between paragraphs would leave each row open at the bottom
          children: [new Paragraph({ ...this.ragged([], true), spacing: { before: 40, after: 40 }, children: this.children(row[k] ?? []) })],
        })),
      })),
    });
  }

  private figure(b: DocBlock & { kind: 'figure' }, place: IParagraphOptions, left: number): Paragraph[] {
    const image = this.images.get(b.src);
    const file = fileName(b.src);
    if (!image || !(image.width > 0 && image.height > 0)) {
      // an empty `src` is already reported by `buildDocument`
      if (b.src) this.gaps.push({ code: 'FIGURE_MISSING', article: this.article, detail: { src: b.src } });
      const text = [NO_FIGURE[this.lang] ?? 'missing figure', b.alt || file].filter(Boolean).join(': ');
      return [new Paragraph({ ...place, children: [new TextRun({ text: `[${guarded(text)}]`, bold: true })] })];
    }
    const scale = Math.min((b.width ?? image.width) / image.width, (this.area.width - left) / TWIPS / image.width, (MAX_HEIGHT * this.area.height) / TWIPS / image.height);
    const caption = b.alt && !IMAGE_NAME.test(b.alt) ? b.alt : '';
    return [
      new Paragraph({
        ...place,
        ...(caption && { keepNext: true }),
        // a style with an exact line height would cut the image
        spacing: { ...place.spacing, line: 240, lineRule: LineRuleType.AUTO },
        children: [new ImageRun({
          type: image.type, data: image.bytes, transformation: { width: image.width * scale, height: image.height * scale },
          altText: { name: guarded(file), description: guarded(b.alt) },
        })],
      }),
      ...(caption ? [new Paragraph({ style: this.styles.id('caption'), indent: place.indent, children: [new TextRun(guarded(caption))] })] : []),
    ];
  }
}

/** A gap for each article (or the document, '') holding characters Word cannot store. */
function droppedCharacters(d: ExportDoc): Gap[] {
  const found = new Map<string, Set<string>>();
  const look = (article: string, text: string): void => {
    for (const [c] of text.matchAll(NOT_ALLOWED)) {
      if (!found.has(article)) found.set(article, new Set());
      found.get(article)!.add(`U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`);
    }
  };
  look('', d.code + d.title);
  for (const b of d.blocks) look(b.article ?? '', b.kind === 'figure' ? `${b.alt}\n${fileName(b.src)}` : runsOf(b).map((r) => `${r.text}\n${r.address}`).join('\n'));
  return [...found].map(([article, characters]) => ({ code: 'CONTROL_CHAR', article, detail: { characters: [...characters].join(', ') } }));
}

/**
 * `d` in the Word file `template`, which `checkTemplate` accepted. `images`: the `src` of a figure block to
 * image. `date`: ISO. `askUpdate`: Word asks at opening whether to update the page numbers of a
 * contents list. The same input gives the same bytes.
 */
export async function writeDocx(
  d: ExportDoc, template: Uint8Array, images: ReadonlyMap<string, Image>, o: { date: string; askUpdate: boolean },
): Promise<{ bytes: Uint8Array; gaps: Gap[] }> {
  const zip = openWord(template);
  detachTemplate(zip);
  const read = (path: string): string => (zip[path] ? strFromU8(zip[path]) : '');
  const write = (path: string, xml: string): void => {
    if (zip[path]) zip[path] = strToU8(xml);
  };

  const xml = read(DOCUMENT);
  const root = parseXml(xml);
  const place = descendants(root, 'w:p').find((p) => textOf(p).trim() === '{{content}}');
  if (!place) throw new Error('no {{content}} in the template');

  const fields = contentsFields(root);
  const headings = d.blocks.filter((b) => b.kind === 'heading').filter((b) => b.level <= MAX_WORD_LEVEL);
  const listed = ({ levels }: Contents) => (levels ? headings.filter((b) => b.level >= levels[0] && b.level <= levels[1]) : []);
  /** Can the entries take the place of the paragraphs of the field? Not where {{content}} is one of them. */
  const fillable = (f: Contents): boolean =>
    !!f.levels && f.first.name === 'w:p' && f.last.name === 'w:p' && f.first.parent === f.last.parent && (place.end <= f.first.start || place.start >= f.last.end);
  const filled: Contents[] = [];
  const unfilled: Contents[] = [];
  for (const f of fields.filter((x) => !isOtherList(x.code)).sort((a, b) => a.begin.start - b.begin.start)) {
    // two lists in one paragraph: its place is taken by the first
    if (!fillable(f) || (listed(f).length && filled.some((g) => f.first.start < g.last.end))) unfilled.push(f);
    else if (listed(f).length) filled.push(f);
  }

  write(STYLES, withLanguage(completeStyles(read(STYLES), [
    ...headings.map((b) => `heading ${b.level}`),
    ...filled.flatMap(listed).map((b) => `toc ${b.level}`),
    ...d.blocks.flatMap((b) => (b.kind === 'item' && !boxOf(b) ? ['list bullet'] : b.kind === 'figure' ? ['caption'] : [])),
    ...(d.blocks.some((b) => runsOf(b).some((r) => r.address && isLinkable(r.address))) ? ['hyperlink'] : []),
  ]), LANGUAGES[d.lang] ?? 'en-GB'));
  const styles = readStyles(read(STYLES));

  // names in the form Word gives them, none of them the template's
  const taken = new Set(descendants(root, 'w:bookmarkStart').map((b) => attribute(b, 'w:name')));
  let last = 100_000_000;
  const anchors = new Map<DocBlock, string>();
  for (const b of new Set(filled.flatMap(listed))) {
    do last += 1; while (taken.has(`_Toc${last}`));
    anchors.set(b, `_Toc${last}`);
  }
  // the paragraph of {{content}} goes: its bookmarks stand around the text instead
  const [starts, ends] = (['w:bookmarkStart', 'w:bookmarkEnd'] as const).map((name) => bookmarkMarks(root, name, place.start, place.end)) as [Element[], Element[]];
  const bare = edited(xml.slice(0, place.end), [...starts, ...ends].map(({ start, end }) => ({ start, end, text: '' }))).slice(place.start);
  write(DOCUMENT, edited(xml, [
    ...filled.map((f) => filledContents(
      xml, root, f, listed(f).map((b) => ({ level: b.level, anchor: anchors.get(b)!, runs: b.runs })), styles, textArea(root, f.last.start).width,
    )),
    { start: place.start, end: place.end, text: textAt(xml, starts) + bare + textAt(xml, ends) },
  ]));
  write(SETTINGS, askingUpdate(read(SETTINGS), o.askUpdate && fields.length > 0));
  write(TYPES, read(TYPES).replaceAll('wordprocessingml.template.main+xml', 'wordprocessingml.document.main+xml'));

  const writer = new Writer(styles, images, textArea(root, place.start), d.lang, read(NUMBERING));
  const values = Object.entries(fieldValues(d, o.date)).map(([name, value]) => [name, { type: PatchType.PARAGRAPH, children: [new TextRun(guarded(value))] }] as const);
  const patched = unzipSync(await patchDocument({
    outputType: 'uint8array',
    data: zipSync(zip, { level: 0 }),
    keepOriginalStyles: true,
    patches: { ...Object.fromEntries(values), content: { type: PatchType.DOCUMENT, children: writer.write(d.blocks, breaksPage(place), anchors) } },
  }));

  // the library gives some relationships random ids, on which those of images can depend
  const known = new Set(descendants(parseXml(read(RELATIONSHIPS)), 'Relationship').map((r) => attribute(r, 'Id')));
  const ids = new Map<string, string>();
  let link = 0;
  for (const r of descendants(parseXml(strFromU8(patched[RELATIONSHIPS]!)), 'Relationship')) {
    const id = attribute(r, 'Id')!;
    if (known.has(id)) continue;
    do link += 1; while (known.has(`rIdLink${link}`));
    ids.set(id, `rIdLink${link}`);
  }
  const out: Record<string, Uint8Array> = {};
  for (const [path, bytes] of Object.entries(patched)) {
    if (!/\.(?:xml|rels)$/.test(path)) out[path] = bytes;
    else {
      const text = strFromU8(bytes).replaceAll(STAND_IN, '{');
      const linked = path === DOCUMENT || path === RELATIONSHIPS;
      out[path] = strToU8(linked ? text.replace(ID, (_, before: string, id: string) => before + (ids.get(id) ?? id)) : text);
    }
  }
  const gaps = [
    ...droppedCharacters(d), ...writer.gaps,
    ...unfilled.map((f) => ({ code: 'CONTENTS_NOT_FILLED', article: '', detail: { field: f.code.trim() } })),
  ];
  return { bytes: zipSync(out, { mtime: new Date(1980, 0, 1) }), gaps };
}
