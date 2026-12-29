// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The numbers of the articles of a project (format, section 11.2): every node counts
// among its siblings (lot `1`, its children `1.1`, `1.2`), with or without text; an article takes
// its node's number. A manual number (`project_number_manual: true`) replaces the positional one
// of its own article only. An id listed twice gets the number of its last place.
import type { ArticleIndex } from './index-articles.ts';
import { flatNodes } from './nodes.ts';
import type { Tree } from './outline.ts';

export function computeNumbers(p: Tree, manual: ReadonlyMap<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of flatNodes(p)) if (f.node.article) out.set(f.node.article, f.number);
  for (const [id, number] of manual) if (out.has(id)) out.set(id, number);
  return out;
}

/** The manual numbers of an index: id → the number of the articles marked `project_number_manual` in any of their files. */
export function manualNumbers(index: ArticleIndex): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of index.byId.values()) if (e.numberManual && e.number !== undefined) out.set(e.id, e.number);
  return out;
}
