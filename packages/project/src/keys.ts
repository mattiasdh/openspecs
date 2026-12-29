// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The place of a key among others: of a program's own key in an outline, and of a new entry in front matter.

/** Own enumerable property, also for a key named `__proto__`. */
export function setOwn<T>(o: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * Where a new `key` goes among `keys`: behind the nearest one that comes before it in `order`, else
 * before the first one that comes after it, else, and when `order` does not name it, at the end.
 */
export function placeOf(keys: readonly string[], key: string, order: readonly string[]): number {
  const rank = order.indexOf(key);
  if (rank < 0) return keys.length;
  const before = order.slice(0, rank).findLast((k) => keys.includes(k));
  if (before !== undefined) return keys.indexOf(before) + 1;
  const after = order.slice(rank + 1).map((k) => keys.indexOf(k)).filter((i) => i >= 0);
  return after.length ? Math.min(...after) : keys.length;
}

/** `values` with its keys as they stand in `keys`, and those that `keys` lacks where `placeOf` puts them. */
export function arranged<T>(values: Record<string, T>, keys: readonly string[], order: readonly string[]): Record<string, T> {
  const at = keys.filter((k) => Object.hasOwn(values, k));
  const missing = new Set(Object.keys(values));
  for (const k of at) missing.delete(k);
  for (const k of [...order.filter((k) => missing.has(k)), ...[...missing].filter((k) => !order.includes(k))]) at.splice(placeOf(at, k, order), 0, k);
  const out: Record<string, T> = {};
  for (const k of at) setOwn(out, k, values[k]!);
  return out;
}
