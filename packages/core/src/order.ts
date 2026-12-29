// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.


// The order of article codes ('31', '31.12', '31.12.1a', 'A1', BBW '31.01.100'), OpenSpecs 1.0, section 11.

const RUNS = /\d+|\D+/g;

function compareRuns(p: string, q: string): number {
  const pd = /^\d/.test(p);
  if (pd !== /^\d/.test(q)) return pd ? -1 : 1; // digits before letters
  if (!pd) return p < q ? -1 : p > q ? 1 : 0; // text: by code unit
  const x = p.replace(/^0+/, '');
  const y = q.replace(/^0+/, '');
  if (x.length !== y.length) return x.length - y.length;
  if (x !== y) return x < y ? -1 : 1;
  return p.length - q.length; // same value: fewer leading zeros first ('0' < '00')
}

function compareParts(p: string, q: string): number {
  if (p === q) return 0;
  const x = p.match(RUNS) ?? [];
  const y = q.match(RUNS) ?? [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = compareRuns(x[i]!, y[i]!);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/**
 * A total order on codes. The parts between dots compare in turn; inside a part, runs of digits compare
 * by value and other runs by code unit, digits before letters. A code that starts another comes first:
 * `37.11.1` < `37.11.1a` < `37.11.2` < `37.11.10`.
 */
export function compareCodes(a: string, b: string): number {
  const x = a.split('.');
  const y = b.split('.');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = compareParts(x[i]!, y[i]!);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/**
 * The order of the codes of the top level: those of `order`, the list in a `_scheme.yaml`, as they stand
 * there, then the others in code order.
 */
export function inOrder(order: readonly string[]): (a: string, b: string) => number {
  const rank = new Map(order.map((code, i) => [code, i]));
  const at = (code: string): number => rank.get(code) ?? order.length;
  return (a, b) => at(a) - at(b) || compareCodes(a, b);
}
