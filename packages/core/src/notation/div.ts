// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Attributes of ":::kind#ID[+] attrs" ... ":::" containers (variant, optional): pure parse and write helpers.

const ATTR = /\s+(?:([A-Za-z][A-Za-z0-9_-]*)="((?:[^"\\]|\\.)*)"|([A-Za-z][A-Za-z0-9_-]*)=(\S+)|([A-Za-z][A-Za-z0-9_-]*))/y;

export type DivAttr = [string, string | true];

export function parseDivAttrs(rest: string): DivAttr[] | null {
  const out: DivAttr[] = [];
  const s = rest.replace(/\s+$/, '');
  let pos = 0;
  while (pos < s.length) {
    ATTR.lastIndex = pos;
    const m = ATTR.exec(s);
    if (!m) return null;
    if (m[1]) out.push([m[1], m[2]!.replace(/\\(.)/g, '$1')]);
    else if (m[3]) out.push([m[3], m[4]!]);
    else out.push([m[5]!, true]);
    pos = ATTR.lastIndex;
  }
  return out;
}

/** openspecs-import `_write_div_open`: label always quoted, other values quoted when needed. */
export function writeDivAttrs(attrs: DivAttr[]): string {
  return attrs
    .map(([k, v]) => {
      if (v === true) return ` ${k}`;
      if (k === 'label' || !/^[^\s"\\]+$/.test(v)) return ` ${k}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
      return ` ${k}=${v}`;
    })
    .join('');
}

/** Optional part attributes: any openspecs-import attributes (e.g. `label="…"`), at most one keep / drop flag. */
export function optionalAttrsOk(attrs: DivAttr[]): boolean {
  return attrs.filter(([k, v]) => v === true && (k === 'keep' || k === 'drop')).length <= 1;
}
export const optionalState = (attrs: DivAttr[]): 'keep' | 'drop' | null =>
  (attrs.find(([k, v]) => v === true && (k === 'keep' || k === 'drop'))?.[0] as 'keep' | 'drop' | undefined) ?? null;
/** The attributes of an optional part with its current state: the keep / drop flag stays where it was (else last). */
export function optionalAttrs(attrs: DivAttr[], state: 'keep' | 'drop' | null): DivAttr[] {
  const at = attrs.findIndex(([k, v]) => v === true && (k === 'keep' || k === 'drop'));
  const rest = attrs.filter(([k, v]) => !(v === true && (k === 'keep' || k === 'drop')));
  if (!state) return rest;
  const i = at >= 0 ? at : rest.length;
  return [...rest.slice(0, i), [state, true], ...rest.slice(i)];
}
