// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Can this Word file serve as an export template? The placeholders are looked for as
// `patchDocument` of `docx` looks for them when the file is filled in, so that a file accepted
// here has all its fields replaced: per paragraph, over the texts of its runs joined, exactly as
// typed.
import { strFromU8 } from 'fflate';
import { FIELDS } from './fields.ts';
import { attribute, tokens, unescapeXml } from './xml.ts';
import { openWord, TooLarge } from './zip.ts';

/** Why a file cannot be a template. */
export interface TemplateRefusal {
  code: 'NOT_WORD' | 'TOO_LARGE' | 'MACROS' | 'CONTENT_MISSING' | 'CONTENT_TWICE' | 'CONTENT_NOT_ALONE' | 'UNKNOWN_FIELD';
  detail: string;
  blocking: true;
}
/** A missing style refuses nothing: the export notes it when its text needs the style. */
export type TemplateIssue = TemplateRefusal | { code: 'STYLE_MISSING'; detail: string; blocking: false };

const DOCUMENT = 'word/document.xml';
const TYPES = '[Content_Types].xml';
/** The parts read here or by the writer. */
const READ = /^word\/(?:[^/]+\.xml|_rels\/document\.xml\.rels)$/;
/** The styles the writer uses, by their English name, which every Word stores whatever its language. */
const STYLES = ['Normal', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `heading ${n}`), 'List Bullet', 'Caption', 'Table Grid'];

/** What can stand between a paragraph and its runs (`RUN_CONTAINERS` of docx). */
const RUN_CONTAINERS = new Set([
  'w:hyperlink', 'w:sdt', 'w:sdtContent', 'w:ins', 'w:moveTo', 'w:smartTag', 'w:customXml', 'w:fldSimple', 'w:dir', 'w:bdo',
]);
/** What a paragraph can hold beside text; it would go with the paragraph {{content}} replaces. */
const OBJECTS = new Set([
  'mc:AlternateContent', 'w:drawing', 'w:pict', 'w:object', 'w:br', 'w:sym', 'w:fldChar', 'w:fldSimple', 'w:footnoteReference',
  'w:endnoteReference', 'm:oMath',
]);
/** The same, in a run: elsewhere `w:tab` is a tab stop. */
const RUN_OBJECTS = new Set(['w:tab', 'w:ptab', 'w:cr']);
const FIELD = /\{\{((?:(?!\{\{).)+?)\}\}/gs;
/** The name of a field between braces, however many of them. Any other text in braces belongs to the template. */
const NAMED = new RegExp(`(?<!\\{)\\{+\\s*(?:${FIELDS.map((f) => f.replace('.', '\\.')).join('|')})\\s*\\}+`, 'g');

/**
 * `inText`: in the running text of the document, not in a header, a note or a text box. `stray`:
 * text the writer does not look at, such as a run right in `mc:AlternateContent`. `again`: in the
 * second copy of a text box, for an older Word. `list`: the code of the contents list it stands in.
 */
interface Paragraph { part: string; text: string; stray: string; objects: boolean; inText: boolean; again: boolean; list?: string }

/** The paragraphs of the part `part`, after one for the text outside any. */
function paragraphs(xml: string, part: string): Paragraph[] {
  const found: Paragraph[] = [{ part, text: '', stray: '', objects: false, inText: false, again: false }];
  const open = [...found];
  const path: string[] = [];
  /** The codes of the fields begun and not ended yet, which can span paragraphs. */
  const fields: string[] = [];
  let fallbacks = 0;
  for (const { name, close, attributes, text } of tokens(xml)) {
    const p = open.at(-1)!;
    if (!name) {
      if (path.at(-1) === 'w:instrText' && fields.length) fields.push(fields.pop()! + text);
      if (path.at(-1) !== 'w:t') continue;
      let i = path.length - 3;
      while (RUN_CONTAINERS.has(path[i]!)) i -= 1;
      p.list ??= fields.find((code) => /^\s*TOC\b/i.test(code))?.trim();
      if (path.at(-2) === 'w:r' && path[i] === 'w:p') p.text += text;
      else p.stray += text;
    } else if (close) {
      path.pop();
      if (name === 'w:p') open.pop();
      else if (name === 'mc:Fallback') fallbacks -= 1;
    } else {
      if (OBJECTS.has(name) || (RUN_OBJECTS.has(name) && path.at(-1) === 'w:r')) p.objects = true;
      if (name === 'w:fldChar') {
        const type = attribute({ attributes }, 'w:fldCharType');
        if (type === 'begin') fields.push('');
        else if (type === 'end') fields.pop();
      }
      if (attributes.endsWith('/')) continue;
      if (name === 'w:p') {
        const next = { part, text: '', stray: '', objects: false, inText: part === DOCUMENT && !path.includes('w:txbxContent'), again: fallbacks > 0 };
        open.push(next);
        found.push(next);
      } else if (name === 'mc:Fallback') fallbacks += 1;
      path.push(name);
    }
  }
  return found;
}

/** What makes the file one with macros, by the content types `xml` of its parts `names`; undefined when nothing does. */
function macrosIn(xml: string, names: string[]): string | undefined {
  const elements = [...tokens(xml)].map((el) => ({
    type: attribute(el, 'ContentType') ?? '',
    extension: attribute(el, 'Extension')?.toLowerCase(),
    part: attribute(el, 'PartName')?.replace(/^\//, ''),
  }));
  /** The parts with a type of their own, which goes before the one their extension has. */
  const own = new Set(elements.map((el) => el.part?.toLowerCase()));
  for (const { type, extension, part } of elements) {
    if (/macroEnabled/i.test(type)) return type;
    if (type.toLowerCase() !== 'application/vnd.ms-office.vbaproject') continue;
    const found = extension === undefined ? part ?? type : names.find((n) => n.toLowerCase().endsWith(`.${extension}`) && !own.has(n.toLowerCase()));
    if (found) return found;
  }
  return undefined;
}

/** The names of the styles in styles.xml, in lower case. */
const styleNames = (xml: string): Set<string> =>
  new Set([...xml.matchAll(/<w:name\s+w:val=(?:"([^"]*)"|'([^']*)')/g)].map((m) => unescapeXml(m[1] ?? m[2]!).toLowerCase()));

export function checkTemplate(word: Uint8Array): TemplateIssue[] {
  const refuse = (code: TemplateRefusal['code'], detail: string): TemplateRefusal => ({ code, detail, blocking: true });
  let zip: Record<string, Uint8Array>;
  try {
    zip = openWord(word);
  } catch (e) {
    return [e instanceof TooLarge ? refuse('TOO_LARGE', e.message) : refuse('NOT_WORD', '')]; // else another format, a damaged file or one with a password
  }
  const names = Object.keys(zip);
  const project = names.find((n) => /(^|\/)vbaProject\.bin$/i.test(n));
  if (project) return [refuse('MACROS', project)];
  for (const part of [DOCUMENT, TYPES]) if (!zip[part]) return [refuse('NOT_WORD', part)];

  const issues: TemplateIssue[] = [];
  const unknown = new Set<string>();
  const content: Paragraph[] = [];
  let part = TYPES;
  try {
    const macros = macrosIn(strFromU8(zip[TYPES]!), names);
    if (macros) return [refuse('MACROS', macros)];
    for (part of names.filter((n) => READ.test(n))) {
      for (const p of paragraphs(strFromU8(zip[part]!), part)) {
        // a field that lacks a brace, or has one too many, is printed as typed or leaves a brace
        const uneven = (text: string): string => text.replace(NAMED, (typed) => {
          if (/^\{\{[^{}]+\}\}$/.test(typed)) return typed;
          unknown.add(typed);
          return ' ';
        });
        const stray = uneven(p.stray);
        const rest = uneven(p.text).replace(FIELD, (field, name: string) => {
          if (name !== 'content') {
            if (!(FIELDS as readonly string[]).includes(name)) unknown.add(field);
          } else if (!p.again) content.push(p);
          return '';
        });
        if (rest.includes('{{')) unknown.add(p.text.trim()); // a field left open is printed as typed
        if (stray.includes('{{')) for (const field of stray.match(FIELD) ?? [p.stray.trim()]) unknown.add(field);
      }
    }
  } catch (e) {
    return [refuse('NOT_WORD', `${part}: ${(e as Error).message}`)]; // broken XML
  }
  const [place] = content;
  if (!place) issues.push(refuse('CONTENT_MISSING', ''));
  else if (content.length > 1) issues.push(refuse('CONTENT_TWICE', [...new Set(content.map((p) => p.part))].join(', ')));
  else if (place.part !== DOCUMENT) issues.push(refuse('CONTENT_NOT_ALONE', place.part));
  // Word makes the list again from the headings, and what stands in it is gone
  else if (place.list !== undefined) issues.push(refuse('CONTENT_NOT_ALONE', place.list));
  else if (!place.inText || place.objects || place.text.trim() !== '{{content}}') issues.push(refuse('CONTENT_NOT_ALONE', place.text.trim()));
  issues.push(...[...unknown].map((field) => refuse('UNKNOWN_FIELD', field)));

  const has = styleNames(zip['word/styles.xml'] ? strFromU8(zip['word/styles.xml']) : '');
  issues.push(...STYLES.filter((s) => !has.has(s.toLowerCase())).map((detail) => ({ code: 'STYLE_MISSING' as const, detail, blocking: false as const })));
  return issues;
}
