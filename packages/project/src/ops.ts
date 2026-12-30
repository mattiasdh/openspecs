// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Changes to the nodes of an outline: each returns a new value of the type it was given, whose other
// fields are the same, and leaves its argument unchanged. They throw NotFound for an unknown lot, node
// or article, and TooDeep past level 8. A node is addressed by its lot key and child path (nodes.ts).
// Moving files between lot folders and renumbering the articles are the caller's work.
import { NotEmpty, NotFound, TooDeep } from './errors.ts';
import { MAX_DEPTH, heightOf, locate, lotArticles, nodeAt, updateAt, type NodeRef } from './nodes.ts';
import type { Lot, ProjectNode, Tree } from './outline.ts';

const LOT_KEY = /^lot-(\d+)$/i;

const clamp = (i: number, max: number): number => Math.max(0, Math.min(Math.trunc(i), max));

function lotIndex(p: Tree, key: string): number {
  const i = p.lots.findIndex((l) => l.key === key);
  if (i < 0) throw new NotFound(`no lot ${key}`);
  return i;
}

function withLot<T extends Tree>(p: T, key: string, f: (lot: Lot) => Lot): T {
  const i = lotIndex(p, key);
  return { ...p, lots: p.lots.map((l, j) => (j === i ? f(l) : l)) };
}

function nodeOf(lot: Lot, path: readonly number[]): ProjectNode {
  const n = nodeAt(lot, path);
  if (!n) throw new NotFound(`no node ${path.join('.')} in lot ${lot.key}`);
  return n;
}

/** The key the next lot gets: one past the highest `lot-NN` (`lot-01`, `lot-03` → `lot-04`). */
export function nextLotKey(p: Tree): string {
  const max = Math.max(0, ...p.lots.map((l) => Number(LOT_KEY.exec(l.key)?.[1] ?? 0)));
  return `lot-${String(max + 1).padStart(2, '0')}`;
}

/** A new empty lot at the end (or at `index`). */
export function addLot<T extends Tree>(p: T, title: Record<string, string>, extra: { code?: string } = {}, index?: number): { project: T; key: string } {
  const key = nextLotKey(p);
  const lot: Lot = { key, ...(extra.code ? { code: extra.code } : {}), title: { ...title }, children: [] };
  const lots = [...p.lots];
  lots.splice(index === undefined ? lots.length : clamp(index, lots.length), 0, lot);
  return { project: { ...p, lots }, key };
}

export function renameLot<T extends Tree>(p: T, key: string, title: Record<string, string>): T {
  return withLot(p, key, (l) => ({ ...l, title: { ...title } }));
}

/** The project without the lot, and the ids of the articles it listed. */
export function removeLot<T extends Tree>(p: T, key: string): { project: T; articleIds: string[] } {
  const i = lotIndex(p, key);
  const articleIds = lotArticles(p.lots[i]!);
  return { project: { ...p, lots: p.lots.filter((_, j) => j !== i) }, articleIds };
}

/** A new section without text at the end of the children of `parent` (`path` `[]`: the lot). Throws TooDeep past level 8. */
export function addSection<T extends Tree>(p: T, parent: NodeRef, title: Record<string, string>): T {
  return withLot(p, parent.lot, (l) => {
    nodeOf(l, parent.path);
    if (parent.path.length + 2 > MAX_DEPTH) throw new TooDeep(`the tree goes at most ${MAX_DEPTH} levels deep`);
    return updateAt(l, parent.path, (n) => ({ ...n, children: [...n.children, { title: { ...title }, children: [] }] }));
  });
}

/** The title of a node (a lot: `renameLot`). */
export function renameNode<T extends Tree>(p: T, ref: NodeRef, title: Record<string, string>): T {
  if (!ref.path.length) return renameLot(p, ref.lot, title);
  return withLot(p, ref.lot, (l) => {
    nodeOf(l, ref.path);
    return updateAt(l, ref.path, (n) => ({ ...n, title: { ...title } }));
  });
}

/** Removes a node without text and without children. Throws NotEmpty otherwise. */
export function removeNode<T extends Tree>(p: T, ref: NodeRef): T {
  if (!ref.path.length) throw new NotFound('a lot is removed with removeLot');
  return withLot(p, ref.lot, (l) => {
    const n = nodeOf(l, ref.path);
    if (n.article) throw new NotEmpty(`node ${ref.path.join('.')} of lot ${ref.lot} holds article ${n.article}`);
    if (n.children.length) throw new NotEmpty(`node ${ref.path.join('.')} of lot ${ref.lot} holds ${n.children.length} node(s)`);
    return updateAt(l, ref.path, () => null);
  });
}

/**
 * The node of article `id`, with everything under it, moved to position `index` (clamped,
 * counted without it) of the children of `to`. Refused: NotFound when the id is not listed or
 * the target is unknown, TooDeep past level 8, NotFound when `to` lies inside the moved node.
 * A lot's own text moves alone (its node stays as a section of the lot, without text).
 */
export function moveArticle<T extends Tree>(p: T, id: string, to: NodeRef, index: number): T {
  const from = locate(p, id);
  if (!from) throw new NotFound(`article ${id} is not listed`);
  const target = p.lots[lotIndex(p, to.lot)]!;
  nodeOf(target, to.path);
  const inside = from.lot.key === to.lot && from.path.length > 0 && to.path.length >= from.path.length && from.path.every((x, i) => to.path[i] === x);
  if (inside) throw new NotFound(`a node cannot move into itself`);
  const moving: ProjectNode = from.path.length ? from.node : { article: id, children: [] };
  if (to.path.length + 1 + heightOf(moving) > MAX_DEPTH) throw new TooDeep(`the tree goes at most ${MAX_DEPTH} levels deep`);
  // Out first (a lot's own text leaves its lot), then in, at the target's path as it is after the removal.
  let lots = p.lots.map((l) => {
    if (l.key !== from.lot.key) return l;
    if (!from.path.length) {
      const { article: _a, ...rest } = l;
      return rest as Lot;
    }
    return updateAt(l, from.path, () => null);
  });
  let path = [...to.path];
  if (from.lot.key === to.lot && from.path.length && from.path.length <= path.length) {
    const d = from.path.length - 1;
    if (from.path.slice(0, d).every((x, i) => path[i] === x) && path[d]! > from.path[d]!) path[d] = path[d]! - 1;
  }
  lots = lots.map((l) => (l.key !== to.lot ? l : updateAt(l, path, (n) => {
    const children = [...n.children];
    children.splice(clamp(index, children.length), 0, moving);
    return { ...n, children };
  })));
  return { ...p, lots };
}
