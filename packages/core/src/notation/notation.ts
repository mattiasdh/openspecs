// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Counterpart of the parts of openspecs_import/inline.py that the inline nodes need: scanning a
// construct, splitting head/fields, unescaping, and the canonical writer.
// Grammar and writer rules: format/openspecs-1.0.md, section 4.

export interface OptionModel {
  key: string; // option id, e.g. 'o1'
  label: string;
  isDefault: boolean; // trailing unescaped '*'
  manual: boolean; // '+' after the option id
}

const FIELD_ESCAPES = '\\|{}*:=';
const SEP = ' | ';
const ID = /^[^\s=:{}|#\\]+$/;
const OPTION_KEY = /^o\d+\+?$/;
const ATTR_KEY = /^[A-Za-z_][A-Za-z0-9_-]*$/;

export class NotationError extends Error {}

/** Index of the unescaped '}' closing the '{' at `start`, or -1. */
export function findClose(s: string, start: number): number {
  let i = start + 1;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) {
      i += 2;
      continue;
    }
    if (c === '{' || c === '\n') return -1;
    if (c === '}') return i;
    i += 1;
  }
  return -1;
}

/** End index (exclusive) of a `[[target]]` link starting at `start`, or -1. */
export function findLinkEnd(s: string, start: number): number {
  let i = start + 2;
  while (i < s.length) {
    if (s[i] === '\\' && i + 1 < s.length && '\\]'.includes(s[i + 1]!)) {
      i += 2;
      continue;
    }
    if (s[i] === '\n') return -1;
    if (s.startsWith(']]', i)) return i + 2;
    i += 1;
  }
  return -1;
}

/** `findLinkEnd` for the openings of one text, asked from left to right: one that is not closed says so for the rest of its line. */
export function linkScanner(s: string): (i: number) => number {
  let none = 0;
  return (i) => {
    if (i < none || !s.startsWith('[[', i)) return -1;
    const end = findLinkEnd(s, i);
    if (end < 0) none = s.indexOf('\n', i) < 0 ? s.length : s.indexOf('\n', i);
    return end;
  };
}

function findUnescaped(s: string, needle: string, start = 0): number {
  let i = start;
  while (i < s.length) {
    if (s[i] === '\\' && i + 1 < s.length) {
      i += 2;
      continue;
    }
    if (s.startsWith(needle, i)) return i;
    i += 1;
  }
  return -1;
}

/** Split `kind#rest` body after the '#': returns [head, body, hasBody]. */
export function splitHead(rest: string): [string, string, boolean] {
  const k = findUnescaped(rest, ': ');
  if (k >= 0) return [rest.slice(0, k), rest.slice(k + 2), true];
  if (rest.endsWith(':')) {
    const stripped = rest.slice(0, -1);
    const trailing = stripped.length - stripped.replace(/\\+$/, '').length;
    if (trailing % 2 === 0) return [stripped, '', true];
  }
  return [rest, '', false];
}

export function splitFields(body: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (;;) {
    const k = findUnescaped(body, SEP, start);
    if (k < 0) {
      out.push(body.slice(start));
      return out;
    }
    out.push(body.slice(start, k));
    start = k + SEP.length;
  }
}

function tokens(s: string): [string, boolean][] {
  const out: [string, boolean][] = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\\' && i + 1 < s.length && FIELD_ESCAPES.includes(s[i + 1]!)) {
      out.push([s[i + 1]!, true]);
      i += 2;
    } else {
      out.push([s[i]!, false]);
      i += 1;
    }
  }
  return out;
}

export function unescapeField(s: string): string {
  return tokens(s).map(([c]) => c).join('');
}

export function checkId(id: string): string {
  if (!ID.test(id)) throw new NotationError(`bad identifier ${JSON.stringify(id)}`);
  return id;
}

export function parseSel(token: string): string[] {
  const v = token.slice('sel='.length);
  return v ? v.split(',') : [];
}

export function isOptionField(f: string): boolean {
  const eq = f.indexOf('=');
  return eq >= 0 && OPTION_KEY.test(f.slice(0, eq));
}

export function parseOption(f: string): OptionModel {
  const eq = f.indexOf('=');
  const key = eq >= 0 ? f.slice(0, eq) : f;
  if (eq < 0 || !OPTION_KEY.test(key)) throw new NotationError(`bad option ${JSON.stringify(f)}`);
  const toks = tokens(f.slice(eq + 1));
  const last = toks[toks.length - 1];
  const isDefault = !!last && last[0] === '*' && !last[1];
  if (isDefault) toks.pop();
  return {
    key: key.replace(/\+$/, ''),
    label: toks.map(([c]) => c).join(''),
    isDefault,
    manual: key.endsWith('+'),
  };
}

export function parseAttr(f: string): [string, string] {
  const eq = f.indexOf('=');
  const key = eq >= 0 ? f.slice(0, eq) : f;
  if (eq < 0 || !ATTR_KEY.test(key)) throw new NotationError(`expected key=value, got ${JSON.stringify(f)}`);
  return [key, unescapeField(f.slice(eq + 1))];
}

// ------------------------------------------------------------------ writing

function esc(s: string, escapes: string, always: string, atEnd = ''): string {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i]!;
    const nxt = i + 1 < s.length ? s[i + 1]! : null;
    let e: boolean;
    if (c === '\\') e = nxt === null || escapes.includes(nxt);
    else if (always.includes(c)) e = true;
    else e = atEnd.includes(c) && nxt === null;
    out += e ? '\\' + c : c;
  }
  return out;
}

export const escField = (s: string) => esc(s, FIELD_ESCAPES, '|{}');
export const escHead = (s: string) => esc(s, FIELD_ESCAPES, '|{}:=');
const escLabel = (s: string) => esc(s, FIELD_ESCAPES, '|{}', '*');
export const escLink = (s: string) => esc(s, '\\]', ']');

export function writeOption(o: OptionModel): string {
  return `${o.key}${o.manual ? '+' : ''}=${escLabel(o.label)}${o.isDefault ? '*' : ''}`;
}

export function writeSel(sel: string[] | null): string {
  return sel === null ? '' : ' sel=' + sel.join(',');
}

export function writeAttrs(attrs: [string, string][]): string[] {
  return attrs.map(([k, v]) => `${k}=${escField(v)}`);
}

/** Deep equality on plain JSON-like values (used for "model unchanged since parse"). */
export function sameModel(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
