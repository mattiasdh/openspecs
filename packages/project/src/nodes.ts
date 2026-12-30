// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The nodes of an outline. A lot is level 1, its children
// level 2, down to MAX_DEPTH. A node is addressed by its lot key and its child path from the lot
// (`[]`: the lot itself, `[0, 2]`: third child of the first child), keyed `node:<lot>/<0.2>`
// where a program needs a key.
import { listMeasures } from 'openspecs-core/measure';
import { ArticleError } from 'openspecs-core/model/blocks';
import { parseDoc } from 'openspecs-core/model/doc';
import type { Lot, ProjectNode, Tree } from './outline.ts';

/** The deepest level: the lot is level 1, its sections level 2 (format, section 11.2). */
export const MAX_DEPTH = 8;

export interface NodeRef {
  lot: string;
  path: number[];
}

export interface FlatNode {
  node: ProjectNode;
  lot: Lot;
  /** Child indices from the lot (`[]` for the lot). */
  path: number[];
  /** 1 for the lot, down to MAX_DEPTH. */
  level: number;
  /** Positional number (`1`, `1.2.3`): every node counts among its siblings. */
  number: string;
}

/** The key of a node: its article id when it has one, else `node:<lot>/<path>`. */
export const nodeKey = (lot: string, path: readonly number[], n: Pick<ProjectNode, 'article'>): string =>
  n.article ? n.article : `node:${lot}/${path.join('.')}`;

/** The node of a `node:<lot>/<path>` key, or null for another key. */
export function parseNodeKey(key: string): NodeRef | null {
  const m = /^node:(.*)\/([\d.]*)$/.exec(key);
  if (!m) return null;
  return { lot: m[1]!, path: m[2] ? m[2].split('.').map(Number) : [] };
}

/** Every node of the project in document order, lots included. */
export function flatNodes(p: Tree): FlatNode[] {
  const out: FlatNode[] = [];
  p.lots.forEach((lot, i) => {
    const walk = (n: ProjectNode, path: number[], level: number, number: string) => {
      out.push({ node: n, lot, path, level, number });
      n.children.forEach((c, j) => walk(c, [...path, j], level + 1, `${number}.${j + 1}`));
    };
    walk(lot, [], 1, String(i + 1));
  });
  return out;
}

/** The article ids of a lot, its own first, every level, in document order. */
export function lotArticles(lot: ProjectNode): string[] {
  const out: string[] = [];
  const walk = (n: ProjectNode) => {
    if (n.article) out.push(n.article);
    n.children.forEach(walk);
  };
  walk(lot);
  return out;
}

/** The node at `path` below `root`, or null. */
export function nodeAt<T extends ProjectNode>(root: T, path: readonly number[]): ProjectNode | null {
  let n: ProjectNode = root;
  for (const i of path) {
    const c = n.children[i];
    if (!c) return null;
    n = c;
  }
  return n;
}

/** The node of a reference in the project, or null. */
export function findNode(p: Tree, ref: NodeRef): ProjectNode | null {
  const lot = p.lots.find((l) => l.key === ref.lot);
  return lot ? nodeAt(lot, ref.path) : null;
}

/** Where article `id` is: its lot, path and level, or null. */
export function locate(p: Tree, id: string): FlatNode | null {
  return flatNodes(p).find((f) => f.node.article === id) ?? null;
}

/**
 * `root` with the node at `path` replaced by `f(node)` (null removes it; new arrays along the
 * path, the rest shared). `path` `[]` is `root` itself (it cannot be removed).
 */
export function updateAt<T extends ProjectNode>(root: T, path: readonly number[], f: (n: ProjectNode) => ProjectNode | null): T {
  const [i, ...rest] = path;
  if (i === undefined) return (f(root) ?? root) as T;
  const children: ProjectNode[] = [];
  root.children.forEach((c, j) => {
    if (j !== i) return children.push(c);
    const v = rest.length ? updateAt(c, rest, f) : f(c);
    if (v) children.push(v);
  });
  return { ...root, children };
}

/** The depth of the subtree of `n` (1 for a node without children). */
export function heightOf(n: ProjectNode): number {
  return 1 + n.children.reduce((d, c) => Math.max(d, heightOf(c)), 0);
}

/**
 * Why a text cannot be that of a level 1 node (E-PROJECT-LEVEL1): it holds a measurement, and what is measured
 * starts at level 2; null when it can.
 */
export function level1Refusal(md: string): string | null {
  if (!md.includes('{measure#')) return null;
  try {
    return listMeasures(parseDoc(md)).length ? 'measure' : null;
  } catch (e) {
    if (!(e instanceof ArticleError)) throw e;
    return null;
  }
}
