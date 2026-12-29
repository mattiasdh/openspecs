// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Copying from a source into the nodes of an outline:
// - the source as a tree of `SourceNode` (a library or another project, built by the caller);
// - the selection: ticked keys (a tick takes the whole subtree), grey ancestors;
// - the copy plan: one item per node to copy, with its path of sections from the anchor;
// - `placeNode`: the project with a node at the end of a path (found by code, else made at its
//   place in code order; a new lot in the order of the publisher), the text attached to it, or why it cannot go there.
import { compareCodes } from 'openspecs-core/order';
import { MAX_DEPTH, nodeAt, updateAt, type NodeRef } from './nodes.ts';
import { nextLotKey } from './ops.ts';
import type { Lot, ProjectNode, Tree } from './outline.ts';

/** A level of a source path: its code and its title per language. */
export interface Section {
  code: string;
  title: Record<string, string>;
  /** A project source's section without a code: found and made by its plain title. */
  positional?: boolean;
}

/** The text of a source node. */
export interface SourceText {
  /** The article's path inside the source without `.<lang>.md`. */
  stem: string;
  /** Its id when known (a library article's from the manifest). */
  id: string | null;
  /** Already in the project: skipped, never overwritten. */
  present: boolean;
  /** The source code written as manual number (`''`: none, the positional number shows). */
  number: string;
}

/** A node of a source tree as the copy sees it. */
export interface SourceNode {
  key: string;
  section: Section;
  text: SourceText | null;
  children: SourceNode[];
}

/** One node to copy: its section path from the anchor (the last one is the node itself) and its text (null: structure only). */
export interface CopyItem {
  key: string;
  path: Section[];
  text: SourceText | null;
}

/** How copies land: at their source path from the root, or under the anchor. */
export type CopyMode = 'follow' | 'free';

const walk = (n: SourceNode, f: (n: SourceNode) => void): void => {
  f(n);
  for (const c of n.children) walk(c, f);
};

/** The node of `key` in `roots`, or null. */
export function findSource(roots: readonly SourceNode[], key: string): SourceNode | null {
  for (const r of roots) {
    if (r.key === key) return r;
    const f = findSource(r.children, key);
    if (f) return f;
  }
  return null;
}

/** `key` ticked with everything under it, or unticked with everything under it (a grey box ticks). */
export function toggleTick(roots: readonly SourceNode[], ticked: ReadonlySet<string>, key: string): Set<string> {
  const out = new Set(ticked);
  const node = findSource(roots, key);
  if (!node) return out;
  const on = !ticked.has(key);
  walk(node, (n) => (on ? out.add(n.key) : out.delete(n.key)));
  return out;
}

/** The grey keys: not ticked, with a ticked node below. */
export function greyKeys(roots: readonly SourceNode[], ticked: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  if (!ticked.size) return out;
  const down = (n: SourceNode): boolean => {
    let below = false;
    for (const c of n.children) if (down(c) || ticked.has(c.key)) below = true;
    if (below && !ticked.has(n.key)) out.add(n.key);
    return below;
  };
  roots.forEach(down);
  return out;
}

/**
 * What a selection copies, in tree order (parents first). A ticked node is copied with its text
 * (a ticked node without text: its structure). Follow: grey ancestors copy their structure and own
 * text, every path starts at the source root. Free: grey ancestors are not copied; a path holds the
 * ticked ancestors only, so the topmost ticked nodes land under the anchor.
 */
export function copyPlan(roots: readonly SourceNode[], ticked: ReadonlySet<string>, mode: CopyMode): CopyItem[] {
  const grey = mode === 'follow' ? greyKeys(roots, ticked) : new Set<string>();
  const out: CopyItem[] = [];
  const visit = (n: SourceNode, all: Section[], kept: Section[]) => {
    const on = ticked.has(n.key);
    const path = mode === 'follow' ? [...all, n.section] : [...kept, n.section];
    if (on || (grey.has(n.key) && n.text)) out.push({ key: n.key, path, text: n.text });
    for (const c of n.children) visit(c, [...all, n.section], on ? path : kept);
  };
  for (const r of roots) visit(r, [], []);
  return out;
}

/** The texts a plan copies (not yet in the project) and those it skips. */
export function planCounts(items: readonly CopyItem[]): { take: number; skipped: number } {
  let take = 0;
  let skipped = 0;
  for (const i of items) {
    if (!i.text) continue;
    if (i.text.present) skipped += 1;
    else take += 1;
  }
  return { take, skipped };
}

/** The texts under `n` (itself included) and how many are in the project. */
export function textCounts(n: SourceNode): { total: number; present: number } {
  let total = 0;
  let present = 0;
  walk(n, (x) => {
    if (!x.text) return;
    total += 1;
    if (x.text.present) present += 1;
  });
  return { total, present };
}

/** The title of a section in the project languages (the first source title as fallback). */
function sectionTitle(section: Section, langs: readonly string[]): Record<string, string> {
  const fallback = Object.values(section.title).find((t) => t.trim()) ?? '';
  const out: Record<string, string> = {};
  for (const l of langs.length ? langs : Object.keys(section.title)) out[l] = (section.title[l] ?? fallback).trim() || (section.positional ? '' : section.code);
  if (!Object.keys(out).length) out.fr = section.positional ? '' : section.code;
  return out;
}

/**
 * The nearest code above an article whose `parent` a library lacks: the parent itself, then shortened
 * by its parts (`43.7` → `43`), then its first part by characters (`43` → `4`); null when none exists.
 */
export function nearestAncestor(parent: string, exists: (code: string) => boolean): string | null {
  if (exists(parent)) return parent;
  const parts = parent.split('.');
  for (let n = parts.length - 1; n >= 1; n -= 1) {
    const c = parts.slice(0, n).join('.');
    if (exists(c)) return c;
  }
  for (let k = parts[0]!.length - 1; k >= 1; k -= 1) {
    const c = parts[0]!.slice(0, k);
    if (exists(c)) return c;
  }
  return null;
}

/** An article as the manifest of a `.spec` package lists it (format, section 11.1). */
export interface LibraryArticle { code: string; parent: string | null; lang: string; title: string }

/** The codes of a library: the parent of each and its title per language, as `titleOf` gives it. */
export function libraryCodes<A extends LibraryArticle>(
  articles: readonly A[], titleOf: (a: A) => string = (a) => a.title,
): Map<string, { parent: string | null; title: Record<string, string> }> {
  const out = new Map<string, { parent: string | null; title: Record<string, string> }>();
  for (const a of articles) {
    const e = out.get(a.code) ?? { parent: a.parent, title: {} };
    e.title[a.lang] ??= titleOf(a);
    out.set(a.code, e);
  }
  for (const e of out.values()) if (e.parent !== null) e.parent = nearestAncestor(e.parent, (c) => out.has(c));
  return out;
}

/** Where a node went, or why it could not. */
export type Placement<T extends Tree = Tree> =
  | { ok: true; project: T; lot: string; ref: NodeRef; level: number; existed: boolean }
  | { ok: false; reason: 'depth' | 'exists' | 'anchor'; level: number }
  /** The node at the target path already holds another article (`by`: its id and code); no sibling is made. */
  | { ok: false; reason: 'occupied'; level: number; by: { article: string; code: string } };

const titleMatch = (n: ProjectNode, section: Section, langs: readonly string[]): boolean => {
  const names = new Set(Object.values(sectionTitle(section, langs)).map((t) => t.trim()).filter(Boolean));
  return !n.code && !n.article && Object.values(n.title ?? {}).some((t) => names.has(t.trim()));
};

/** Index of the section among `list` (by code; a positional section by its title), or -1. */
function findIn(list: readonly ProjectNode[], section: Section, langs: readonly string[]): number {
  return section.positional ? list.findIndex((n) => titleMatch(n, section, langs)) : list.findIndex((n) => n.code === section.code);
}

/**
 * Where a new node of `section` goes among `list`, none of which has its code. With the code in `order`
 * (that of the source's top level), only the siblings that stand in `order` too count: before the first that
 * comes later there, else directly behind the last (all of them come earlier). Else, and without such a
 * sibling, the code order: before the first coded sibling with a later code, else at the end. No sibling moves.
 */
function insertAt(list: readonly ProjectNode[], section: Section, order: readonly string[] = []): number {
  if (section.positional) return list.length;
  const at = order.indexOf(section.code);
  if (at >= 0) {
    const ranks = list.map((n) => (n.code ? order.indexOf(n.code) : -1));
    const later = ranks.findIndex((r) => r > at);
    if (later >= 0) return later;
    const earlier = ranks.findLastIndex((r) => r >= 0);
    if (earlier >= 0) return earlier + 1;
  }
  const i = list.findIndex((n) => n.code !== undefined && n.code !== '' && compareCodes(n.code, section.code) > 0);
  return i < 0 ? list.length : i;
}

const fresh = (section: Section, langs: readonly string[], last: boolean, article: string | null): ProjectNode => {
  const n: ProjectNode = { children: [] };
  if (!section.positional && section.code) n.code = section.code;
  // A node with text takes its title from the article file .
  if (!(last && article)) n.title = sectionTitle(section, langs);
  if (last && article) n.article = article;
  return n;
};

/**
 * The project with a node at the end of `path` below `anchor` (null: the root, the first section
 * makes or finds a lot), the text `article` attached to it: each level found among the
 * children by code (a positional section by its title), else made at its place in code order; an
 * existing node without text receives the text; a node already holding another text is `occupied`
 * (no same-code sibling is made; the children of the copy still go under that node). Refused:
 * deeper than level 8 (`depth`), the article already in the tree (`exists`), an anchor not in the
 * project (`anchor`). `order`: the codes of the source's top level in their order
 * (the `order` of a library, the lots of a project), given when the first section of `path`
 * stands there; only a new lot follows it.
 */
export function placeNode<T extends Tree>(
  p: T, anchor: NodeRef | null, path: readonly Section[], article: string | null, langs: readonly string[], order: readonly string[] = [],
): Placement<T> {
  const top = anchor ? anchor.path.length + 1 : 0;
  const level = top + path.length;
  if (level > MAX_DEPTH) return { ok: false, reason: 'depth', level };
  if (!path.length) return { ok: false, reason: 'anchor', level };
  if (article !== null && p.lots.some((l) => hasArticle(l, article))) return { ok: false, reason: 'exists', level };
  let lots = [...p.lots];
  let lotKey: string;
  let rest: readonly Section[];
  let at: number[];
  if (anchor) {
    const lot = lots.find((l) => l.key === anchor.lot);
    if (!lot || !nodeAt(lot, anchor.path)) return { ok: false, reason: 'anchor', level };
    lotKey = lot.key;
    rest = path;
    at = [...anchor.path];
  } else {
    const [first, ...below] = path as [Section, ...Section[]];
    const last = below.length === 0;
    let i = findIn(lots, first, langs);
    if (i >= 0 && last && article && lots[i]!.article) return { ok: false, reason: 'occupied', level, by: { article: lots[i]!.article!, code: lots[i]!.code ?? '' } };
    if (i < 0) {
      const made = fresh(first, langs, last, article);
      const lot: Lot = { key: nextLotKey({ lots }), ...(made.code ? { code: made.code } : {}), title: sectionTitle(first, langs), children: [] };
      if (made.article) lot.article = made.article;
      i = insertAt(lots, first, order);
      lots.splice(i, 0, lot);
    } else if (last && article) {
      lots[i] = { ...lots[i]!, article };
      return { ok: true, project: { ...p, lots }, lot: lots[i]!.key, ref: { lot: lots[i]!.key, path: [] }, level: 1, existed: true };
    } else if (last) {
      return { ok: true, project: { ...p, lots }, lot: lots[i]!.key, ref: { lot: lots[i]!.key, path: [] }, level: 1, existed: true };
    }
    lotKey = lots[i]!.key;
    rest = below;
    at = [];
    if (!rest.length) return { ok: true, project: { ...p, lots }, lot: lotKey, ref: { lot: lotKey, path: [] }, level: 1, existed: false };
  }
  let existed = false;
  const hit: { by: { article: string; code: string } | null } = { by: null };
  const li = lots.findIndex((l) => l.key === lotKey);
  const lot = updateAt(lots[li]!, at, (n) => {
    const down = (node: ProjectNode, secs: readonly Section[], here: number[]): ProjectNode => {
      const [s, ...more] = secs as [Section, ...Section[]];
      const last = more.length === 0;
      const children = [...node.children];
      let i = findIn(children, s, langs);
      if (i >= 0 && last && article && children[i]!.article) {
        hit.by = { article: children[i]!.article!, code: children[i]!.code ?? '' };
        return node;
      }
      if (i < 0) {
        i = insertAt(children, s);
        children.splice(i, 0, fresh(s, langs, last, article));
      } else if (last) {
        existed = true;
        if (article) children[i] = { ...children[i]!, article };
      }
      here.push(i);
      if (!last) children[i] = down(children[i]!, more, here);
      return { ...node, children };
    };
    return down(n, rest, at);
  });
  if (hit.by) return { ok: false, reason: 'occupied', level, by: hit.by };
  lots[li] = lot;
  lots = [...lots];
  return { ok: true, project: { ...p, lots }, lot: lotKey, ref: { lot: lotKey, path: at }, level, existed };
}

function hasArticle(n: ProjectNode, id: string): boolean {
  return n.article === id || n.children.some((c) => hasArticle(c, id));
}
