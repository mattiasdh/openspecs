// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The styles of an office's Word template: found by name, since a French or Dutch Word translates
// their ids (« Titre1 », « Kop1 »), and completed where the text needs one the file does not hold.
import { attribute, child, edited, escapeXml, parseXml, type Edit, type Element } from '../template/xml.ts';

const stylesOf = (root: Element): Element[] => child(root, 'w:styles')?.children.filter((c) => c.name === 'w:style') ?? [];
const nameOf = (style: Element): string => attribute(child(style, 'w:name'), 'w:val')?.toLowerCase() ?? '';
const idOf = (style: Element): string => attribute(style, 'w:styleId') ?? '';

/** The id of each style by its name in lower case; the first of a name counts. */
export function styleIds(stylesXml: string): Map<string, string> {
  const ids = new Map<string, string>();
  for (const s of stylesOf(parseXml(stylesXml))) if (!ids.has(nameOf(s))) ids.set(nameOf(s), idOf(s));
  return ids;
}

export interface Styles {
  id(name: string): string | undefined;
  /** What `find` gives for the style `name`, else for the one it is based on, and so on. */
  inherited<T>(name: string, find: (style: Element) => T | undefined): T | undefined;
}

export function readStyles(stylesXml: string): Styles {
  const ids = styleIds(stylesXml);
  const byId = new Map(stylesOf(parseXml(stylesXml)).map((s) => [idOf(s), s]));
  return {
    id: (name) => ids.get(name.toLowerCase()),
    inherited(name, find) {
      const seen = new Set<Element>();
      let style = byId.get(ids.get(name.toLowerCase()) ?? '');
      while (style && !seen.has(style)) {
        const found = find(style);
        if (found !== undefined) return found;
        seen.add(style);
        style = byId.get(attribute(child(style, 'w:basedOn'), 'w:val') ?? '');
      }
      return undefined;
    },
  };
}

/** Is a paragraph of the style `name` in a list, by the style itself? */
export function isNumbered(styles: Styles, name: string): boolean {
  const numId = styles.inherited(name, (s) => attribute(child(s, 'w:pPr', 'w:numPr', 'w:numId'), 'w:val'));
  return numId !== undefined && numId !== '0';
}

/**
 * Where the text of a list bullet starts and how far its sign stands before it, in twentieths of a
 * point: by the style, else by the list of the style, else as Word (and `docx`) has them.
 */
export function listIndent(styles: Styles, numberingXml: string): { left: number; hanging: number } {
  const name = 'list bullet';
  const numId = styles.inherited(name, (s) => attribute(child(s, 'w:pPr', 'w:numPr', 'w:numId'), 'w:val'));
  const level = styles.inherited(name, (s) => attribute(child(s, 'w:pPr', 'w:numPr', 'w:ilvl'), 'w:val')) ?? '0';
  const lists = (numberingXml && child(parseXml(numberingXml), 'w:numbering')?.children) || [];
  const abstract = attribute(child(lists.find((l) => l.name === 'w:num' && attribute(l, 'w:numId') === numId), 'w:abstractNumId'), 'w:val');
  const inList = lists.find((l) => l.name === 'w:abstractNum' && attribute(l, 'w:abstractNumId') === abstract)
    ?.children.find((l) => l.name === 'w:lvl' && attribute(l, 'w:ilvl') === level);
  const value = (...names: string[]): number | undefined => {
    const of = (el: Element | undefined): string | undefined => names.map((n) => attribute(child(el, 'w:pPr', 'w:ind'), n)).find((v) => v !== undefined);
    const n = Number(styles.inherited(name, of) ?? of(inList));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const hanging = value('w:hanging') ?? 360;
  return { left: Math.max(value('w:left', 'w:start') ?? (numId && numId !== '0' ? 360 : 720), hanging), hanging };
}

/** The look of a built-in style Word left out of the file, close to Word's own. */
function look(name: string): { type: string; pPr: string; rPr: string } {
  const [, kind, n] = /^(heading|toc) (\d)$/.exec(name) ?? [];
  const p = (pPr: string, rPr = '') => ({ type: 'paragraph', pPr, rPr });
  if (kind === 'heading') return p(`<w:keepNext/><w:outlineLvl w:val="${Number(n) - 1}"/>`, '<w:b/><w:bCs/>');
  if (kind === 'toc') return p(`<w:spacing w:after="60"/><w:ind w:left="${(Number(n) - 1) * 220}"/>`);
  if (name === 'list bullet') return p('<w:contextualSpacing/>');
  if (name === 'caption') return p('', '<w:i/><w:iCs/>');
  return { type: 'character', pPr: '', rPr: '<w:color w:val="0563C1"/><w:u w:val="single"/>' }; // hyperlink
}

/**
 * styles.xml with the styles `needed` (names in lower case) that it lacks: Word stores a built-in
 * style only once it is used. A heading takes the look of the deepest one above it, so that it keeps
 * the font and colour of the template.
 */
export function completeStyles(stylesXml: string, needed: readonly string[]): string {
  const root = parseXml(stylesXml);
  const styles = child(root, 'w:styles');
  if (!styles) return stylesXml;
  const all = stylesOf(root);
  const ids = styleIds(stylesXml);
  const normal = all.find((s) => attribute(s, 'w:type') === 'paragraph' && attribute(s, 'w:default') === '1');
  const taken = new Set(all.map(idOf));
  let added = '';
  for (const name of [...new Set(needed)].sort()) {
    if (ids.has(name)) continue;
    let id = name.replace(/^./, (c) => c.toUpperCase()).replaceAll(' ', '');
    while (taken.has(id)) id += '0';
    const { type, pPr, rPr } = look(name);
    let base = type === 'paragraph' && normal ? idOf(normal) : '';
    let own = rPr;
    for (let n = Number(/^heading (\d)$/.exec(name)?.[1] ?? 0) - 1; n > 0; n -= 1) {
      const above = ids.get(`heading ${n}`);
      if (above === undefined) continue;
      base = above;
      own = '';
      break;
    }
    added += `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>${base && `<w:basedOn w:val="${escapeXml(base)}"/>`}`
      + `${type === 'paragraph' && normal ? `<w:next w:val="${escapeXml(idOf(normal))}"/>` : ''}<w:qFormat/>${pPr && `<w:pPr>${pPr}</w:pPr>`}${own && `<w:rPr>${own}</w:rPr>`}</w:style>`;
    ids.set(name, id);
    taken.add(id);
  }
  return edited(stylesXml, [{ start: styles.innerEnd, end: styles.innerEnd, text: added }]);
}

/**
 * styles.xml with `lang` (« fr-BE ») as language of the text, in place of the one Word writes in the
 * defaults of nearly every document. A language in a style of its own stays.
 */
export function withLanguage(stylesXml: string, lang: string): string {
  const root = parseXml(stylesXml);
  const styles = child(root, 'w:styles');
  if (!styles) return stylesXml;
  const path = ['w:docDefaults', 'w:rPrDefault', 'w:rPr'];
  const old = child(styles, ...path, 'w:lang');
  if (old) {
    const others = old.attributes.replace(/\sw:val\s*=\s*(?:"[^"]*"|'[^']*')/, ''); // for the Asian and right-to-left scripts
    return edited(stylesXml, [{ start: old.start, end: old.innerStart, text: `<w:lang w:val="${lang}"${others}>` }]);
  }
  // the innermost element there is of docDefaults > rPrDefault > rPr gets the rest
  let inner = `<w:lang w:val="${lang}"/>`;
  for (let depth = path.length; depth > 0; depth -= 1) {
    const el = child(styles, ...path.slice(0, depth));
    if (el) {
      const empty = el.innerStart === el.innerEnd && stylesXml[el.end - 2] === '/';
      const at = depth === path.length ? el.innerEnd : el.innerStart;
      const edit: Edit = empty ? { start: el.start, end: el.end, text: `<${el.name}>${inner}</${el.name}>` } : { start: at, end: at, text: inner };
      return edited(stylesXml, [edit]);
    }
    inner = `<${path[depth - 1]}>${inner}</${path[depth - 1]}>`;
  }
  return edited(stylesXml, [{ start: styles.innerStart, end: styles.innerStart, text: inner }]);
}
