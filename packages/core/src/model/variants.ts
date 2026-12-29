// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Which variants of a group print (format 1.0, section 4.6), for every model that
// holds them: that of the export, that of the edits and the document of an editor.

/** Groups of variants that follow each other in `items`. What does not print as text (`isBetween`) does not part them. */
export function variantGroups<T>(items: readonly T[], isVariant: (x: T) => boolean, isBetween: (x: T) => boolean): T[][] {
  const groups: T[][] = [];
  let open = false;
  for (const it of items) {
    if (isBetween(it)) continue;
    const variant = isVariant(it);
    if (variant && open) groups.at(-1)!.push(it);
    else if (variant) groups.push([it]);
    open = variant;
  }
  return groups;
}

/** Block kinds that do not part two variants of one group. */
export const BETWEEN_VARIANTS: ReadonlySet<string> = new Set(['comment', 'linkdef', 'rule']);

/** What a project prints of a group: the selected variants, else the defaults. */
export function shownOf<T>(group: readonly T[], has: (x: T, flag: 'sel' | 'default') => boolean): T[] {
  const selected = group.filter((x) => has(x, 'sel'));
  return selected.length ? selected : group.filter((x) => has(x, 'default'));
}
