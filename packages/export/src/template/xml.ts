// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Reading the XML of a Word file without a DOM: tokens, and a tree of elements that knows where
// each stands in the text, so that a part can be changed in place and the rest stays as Word wrote it.

/** Elements in elements; Word stays far below it. */
const MAX_DEPTH = 256;

/** A tag (`name`; `<a/>` opens and has `attributes` ending in « / ») or the text between two (`name` is ''). */
export interface Token { name: string; close: boolean; attributes: string; text: string; start: number; end: number }

/**
 * The tags and texts of `xml`, in time proportional to its length whatever is in it. Throws on what
 * Word does not open either: something left open, tags that do not match, a DOCTYPE.
 */
export function* tokens(xml: string): Generator<Token, void, undefined> {
  const tag = /<(\/?)([^\s<>"'/=!?]+)/y;
  const stop = /["'<>]/g;
  const path: string[] = [];
  let at = 0;
  /** The place after `mark`, looked for from `from`. */
  const after = (mark: string, from: number): number => {
    const found = xml.indexOf(mark, from);
    if (found < 0) throw new Error(`« ${mark} » missing`);
    return found + mark.length;
  };
  while (at < xml.length) {
    const start = at;
    if (xml[at] !== '<') {
      const next = xml.indexOf('<', at);
      at = next < 0 ? xml.length : next;
      yield { name: '', close: false, attributes: '', text: unescapeXml(xml.slice(start, at)), start, end: at };
    } else if (xml.startsWith('<!--', at)) at = after('-->', at + 4);
    else if (xml.startsWith('<?', at)) at = after('?>', at + 2);
    else if (xml.startsWith('<![CDATA[', at)) {
      at = after(']]>', at + 9);
      yield { name: '', close: false, attributes: '', text: xml.slice(start + 9, at - 3), start, end: at };
    } else {
      tag.lastIndex = at;
      const m = tag.exec(xml);
      if (!m) throw new Error('not a tag');
      const name = m[2]!;
      const from = tag.lastIndex;
      stop.lastIndex = from;
      for (let c = stop.exec(xml)?.[0]; c !== '>'; c = stop.exec(xml)?.[0]) {
        if (c !== '"' && c !== "'") throw new Error('a tag is left open');
        stop.lastIndex = after(c, stop.lastIndex);
      }
      at = stop.lastIndex;
      const attributes = xml.slice(from, at - 1);
      if (m[1]) {
        if (path.pop() !== name) throw new Error('tags do not match');
      } else if (!attributes.endsWith('/')) {
        path.push(name);
        if (path.length > MAX_DEPTH) throw new Error('nested too deep');
      }
      yield { name, close: !!m[1], attributes, text: '', start, end: at };
    }
  }
  if (path.length) throw new Error('an element is left open');
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export const unescapeXml = (s: string): string =>
  s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex?: string, dec?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
export const escapeXml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface Element {
  name: string;
  attributes: string;
  children: Element[];
  parent: Element | null;
  /** The text right in the element. */
  text: string;
  /** Offsets of the element, and of what is between its tags (both `end` when it is `<empty/>`). */
  start: number;
  end: number;
  innerStart: number;
  innerEnd: number;
}

/** The element `name=''` around the whole of `xml`. Throws as `tokens` does. */
export function parseXml(xml: string): Element {
  const root: Element = { name: '', attributes: '', children: [], parent: null, text: '', start: 0, end: xml.length, innerStart: 0, innerEnd: xml.length };
  let at = root;
  for (const { name, close, attributes, text, start, end } of tokens(xml)) {
    if (!name) at.text += text;
    else if (close) {
      at.innerEnd = start;
      at.end = end;
      at = at.parent ?? root;
    } else {
      const el: Element = { name, attributes, children: [], parent: at, text: '', start, end, innerStart: end, innerEnd: end };
      at.children.push(el);
      if (!attributes.endsWith('/')) at = el;
    }
  }
  return root;
}

export function attribute(el: { attributes: string } | undefined, name: string): string | undefined {
  for (const m of (el?.attributes ?? '').matchAll(/(?<![\w:.-])([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) if (m[1] === name) return unescapeXml(m[2] ?? m[3]!);
  return undefined;
}

/** The element reached from `el` by the names of `path`, the first of each. */
export function child(el: Element | undefined, ...path: string[]): Element | undefined {
  return path.reduce<Element | undefined>((e, name) => e?.children.find((c) => c.name === name), el);
}

/** The elements `name` in `el`, at any depth, in document order. */
export function descendants(el: Element, name: string): Element[] {
  return el.children.flatMap((c) => [...(c.name === name ? [c] : []), ...descendants(c, name)]);
}

export interface Edit { start: number; end: number; text: string }

/** `xml` with the edits applied; they do not overlap. */
export function edited(xml: string, edits: Edit[]): string {
  return [...edits].sort((a, b) => b.start - a.start).reduce((s, e) => s.slice(0, e.start) + e.text + s.slice(e.end), xml);
}
