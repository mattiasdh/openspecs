// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Structural view of an article (pure TS): rubrics holding blocks
// and parts (variants, optional parts), as openspecs-import `Article` does.
//
// An article read with `parseDoc` and written with `writeDoc` comes back character for character;
// after an edit, only what was edited changes. The model and what it keeps of the source are told
// at the top of blocks.ts, the writing of new and edited elements at the top of writer.ts. In
// short: change `raw`, `id`, `kind`… of a block in place and it stays where and as it stood; build
// a new block with `newBlock`; blocks of one quote or callout share one `Quote` object.
import { splitHead } from '../notation/notation.ts';
import { constructSpans, openComment } from '../notation/scan.ts';
import type { DivAttr as AttrPair } from '../notation/div.ts';
import {
  isEmptyCallout, isRawDiv, notationText, OWN_LINE_ID, parseTree, SAME_LINE_ID, type DocSource, type RawBlock, type Rubric, type Source,
} from './blocks.ts';
import { isProjectConstruct, NewIds } from './ids.ts';
import { frontText } from '../meta.ts';
import { writeArticle } from './writer.ts';

export type DocBlock = RawBlock;
type DivAttr = { key: string; value: string | true };
export interface DocDiv {
  type: 'div'; kind: 'variant' | 'optional'; id: string; added: boolean; attrs: DivAttr[]; blocks: DocBlock[];
  src?: Source; end?: Source;
}
export type DocItem = DocBlock | DocDiv;
type DocRubric = Rubric & { items: DocItem[] };
export interface Doc {
  /** Front matter lines between the fences ('' = none). */
  fm: string;
  rubrics: DocRubric[];
  src?: DocSource;
}

export const isDiv = (i: DocItem): i is DocDiv => (i as DocDiv).type === 'div';

const fromPairs = (attrs: AttrPair[]): DivAttr[] => attrs.map(([key, value]) => ({ key, value }));
const toPairs = (attrs: DivAttr[]): AttrPair[] => attrs.map(({ key, value }) => [key, value]);

export const hasFlag = (d: DocDiv, f: string): boolean => d.attrs.some((a) => a.key === f && a.value === true);
export function setFlag(d: DocDiv, f: string, on: boolean): void {
  const i = d.attrs.findIndex((a) => a.key === f && a.value === true);
  if (on && i < 0) d.attrs.push({ key: f, value: true });
  if (!on && i >= 0) d.attrs.splice(i, 1);
}

/** Parse an article into rubrics, divs and blocks (throws ArticleError like parseBlocks). */
export function parseDoc(md: string): Doc {
  const { fm, rubrics, src } = parseTree(md);
  return {
    fm, src,
    rubrics: rubrics.map((r) => ({ ...r, items: r.items.map((it): DocItem => (isRawDiv(it) ? { type: 'div', ...it, attrs: fromPairs(it.attrs) } : it)) })),
  };
}

/** Text of a Doc: what was not edited as it was read, the rest in canonical form. */
export const writeDoc = (d: Doc): string => writeArticle({
  fm: d.fm, src: d.src,
  rubrics: d.rubrics.map((r) => ({ ...r, items: r.items.map((it) => (isDiv(it) ? { div: { ...it, attrs: toPairs(it.attrs) } } : { block: it })) })),
});

// ------------------------------------------------------------------ lookups

export function allBlocks(d: Doc): DocBlock[] {
  return d.rubrics.flatMap((r) => r.items.flatMap((it) => (isDiv(it) ? it.blocks : [it])));
}
export function allDivs(d: Doc): DocDiv[] {
  return d.rubrics.flatMap((r) => r.items.filter(isDiv));
}

// ------------------------------------------------------------------ ids

/** Construct definitions (choice, fill, measurement, prop with a body) of a text: id, kind, position of the id. */
export function constructIds(text: string): { kind: 'choice' | 'fill' | 'prop' | 'measure'; id: string; at: number; end: number }[] {
  return constructSpans(text).flatMap(({ kind, start, end }) => {
    if (kind === 'ref') return [];
    const at = start + kind.length + 2;
    const [head, , hasBody] = splitHead(text.slice(at, end - 1));
    if (kind === 'prop' && !hasBody) return []; // a reference to a property, not a definition
    const id = /^[^\s=]+/.exec(head)?.[0] ?? '';
    return id ? [{ kind, id, at, end: end - 1 }] : [];
  });
}

/** Whether a block can carry an id: behind a comment that nothing closes, an id would be a part of it. */
function takesId(b: DocBlock): boolean {
  if (b.kind === 'table' ? b.raw.split('\n').some((row) => openComment(row)) : SAME_LINE_ID.has(b.kind) && openComment(b.raw)) return false;
  if (b.kind === 'item') return b.raw !== '';
  return (SAME_LINE_ID.has(b.kind) || OWN_LINE_ID.has(b.kind)) && !isEmptyCallout(b);
}

/**
 * Gives an id to each block that can carry one and has none, in the order of the text; returns the new ids. No
 * block needs one: it is done when a translation is made, so that both files name their blocks alike. Ids that
 * are there stay. `used`: ids not to give either, as those of the base of the article. An article with `project` in its
 * front matter gets those of a project (rule 13.4).
 */
export function ensureBlockIds(d: Doc, used: Iterable<string> = []): string[] {
  const blocks = allBlocks(d);
  const taken = [...d.rubrics, ...blocks, ...blocks.flatMap((b) => b.quote)].flatMap(({ id }) => (id ? [id] : []));
  const ids = new NewIds(!!frontText(`---\n${d.fm}\n---\n`, 'project'), [...taken, ...used]);
  return blocks.filter((b) => b.id === null && takesId(b)).map((b) => {
    b.id = ids.block(constructIds(notationText(b)).filter((c) => c.kind === 'measure').map((c) => c.id));
    return b.id;
  });
}

/** Ids that no variant, optional part or construct of `texts` has, as a library gives them. */
export class IdPool {
  private readonly max = new Map<string, number>();
  constructor(texts: readonly string[]) {
    for (const t of texts) {
      for (const m of t.matchAll(/:::(?:variant|optional)#([vx])(\d+)/g)) this.see(m[1]!, Number(m[2]));
      for (const c of constructIds(t)) {
        const m = /^([a-z]+)(\d+)$/.exec(c.id);
        if (m) this.see(`c:${m[1]}`, Number(m[2]));
      }
    }
  }
  /** A number of more than 9 digits is not counted on: above 2^53, n + 1 is n again and no id would ever be free. */
  private see(p: string, n: number): void { if (n < 1e9 && n > (this.max.get(p) ?? 0)) this.max.set(p, n); }
  private after(p: string): number {
    const n = (this.max.get(p) ?? 0) + 1;
    this.max.set(p, n);
    return n;
  }
  next(p: 'v' | 'x'): string {
    return `${p}${this.after(p)}`;
  }
  /** One for a construct with an id like `c3`: the same letter, without the `p` of one that a project added. */
  nextConstruct(id: string): string {
    const p = (isProjectConstruct(id) ? /^p([cfp])/.exec(id) : /^([a-z]+)\d*$/.exec(id))?.[1] ?? `${id}-`;
    return `${p}${this.after(`c:${p}`)}`;
  }
}
