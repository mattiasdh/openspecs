// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A block YAML writer that emits what PyYAML emits, so that openspecs-import (Python) and a program
// that uses this library write identical bytes:
//   - `project` style: yaml.safe_dump(sort_keys=False, allow_unicode=True, width=10**6), for a
//     project file (_project.yaml), but for a text with U+0085, U+2028 or U+2029: see `yamlString`;
//   - `meta` style: article front matter as openspecs-import writes it (`_MetaDumper`), which also
//     quotes every string a YAML 1.2 tool would read as a number or y/n (`'1.9'`, `'1e3'`).
// It is a port of PyYAML's Emitter.analyze_scalar / choose_scalar_style / write_*_quoted and of
// the YAML 1.1 implicit resolvers, limited to what specification files need: block mappings with
// simple keys, block sequences (not indented under their key), `[]` / `{}` for empty collections,
// strings, booleans, null, finite numbers. Width is never reached (no folding). Conformance:
// tests/fixtures/pyyaml/cases.json, generated with PyYAML itself.
export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };
export type YamlStyle = 'project' | 'meta';

// YAML 1.1 implicit resolvers of PyYAML (resolver.py). Python's `$` also matches before a final
// newline, hence `\n?`. The reader's schema (schema.ts) uses the first three.
export const PY_BOOL = /^(?:yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)\n?$/;
export const PY_FLOAT =
  /^(?:[-+]?(?:[0-9][0-9_]*)\.[0-9_]*(?:[eE][-+][0-9]+)?|\.[0-9][0-9_]*(?:[eE][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))\n?$/;
export const PY_INT = /^(?:[-+]?0b[0-1_]+|[-+]?0[0-7_]+|[-+]?(?:0|[1-9][0-9_]*)|[-+]?0x[0-9a-fA-F_]+|[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+)\n?$/;
const RESOLVERS: RegExp[] = [
  PY_BOOL,
  PY_FLOAT,
  PY_INT,
  /^(?:<<)\n?$/,
  /^(?:~|null|Null|NULL|)\n?$/,
  /^(?:[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]|[0-9][0-9][0-9][0-9]-[0-9][0-9]?-[0-9][0-9]?(?:[Tt]|[ \t]+)[0-9][0-9]?:[0-9][0-9]:[0-9][0-9](?:\.[0-9]*)?(?:[ \t]*(?:Z|[-+][0-9][0-9]?(?::[0-9][0-9])?))?)\n?$/,
  /^(?:=)\n?$/,
];
// openspecs-import `_MetaDumper`'s extra resolver (article.py).
const META_RESOLVER =
  /^(?:[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|[yYnN])\n?$/;

/** True when PyYAML would read `s`, written plain, as a string (the scalar's `implicit[0]`). */
function plainIsString(s: string, style: YamlStyle): boolean {
  if (s === '') return false; // the null resolver
  if (RESOLVERS.some((r) => r.test(s))) return false;
  return !(style === 'meta' && META_RESOLVER.test(s));
}

const WS = '\0 \t\r\n\x85  ';
const BREAKS = '\n\x85  ';

function isPrintableUnicode(cp: number): boolean {
  return cp === 0x85 || (cp >= 0xa0 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp < 0x10ffff);
}

interface Analysis {
  empty: boolean;
  multiline: boolean;
  allowBlockPlain: boolean;
  allowSingleQuoted: boolean;
}

/** PyYAML Emitter.analyze_scalar with allow_unicode=True (only what block style needs). */
function analyze(s: string): Analysis {
  if (s === '') return { empty: true, multiline: false, allowBlockPlain: true, allowSingleQuoted: true };
  const c = Array.from(s);
  let blockIndicators = s.startsWith('---') || s.startsWith('...');
  let lineBreaks = false;
  let special = false;
  let leadingSpace = false;
  let leadingBreak = false;
  let trailingSpace = false;
  let trailingBreak = false;
  let breakSpace = false;
  let spaceBreak = false;
  let precededByWs = true;
  let followedByWs = c.length === 1 || WS.includes(c[1]!);
  let previousSpace = false;
  let previousBreak = false;
  for (let i = 0; i < c.length; i += 1) {
    const ch = c[i]!;
    if (i === 0) {
      if ('#,[]{}&*!|>\'"%@`'.includes(ch)) blockIndicators = true;
      if ('?:'.includes(ch) && followedByWs) blockIndicators = true;
      if (ch === '-' && followedByWs) blockIndicators = true;
    } else {
      if (ch === ':' && followedByWs) blockIndicators = true;
      if (ch === '#' && precededByWs) blockIndicators = true;
    }
    if (BREAKS.includes(ch)) lineBreaks = true;
    const cp = ch.codePointAt(0)!;
    if (!(ch === '\n' || (cp >= 0x20 && cp <= 0x7e)) && !(isPrintableUnicode(cp) && ch !== '﻿')) special = true;
    if (ch === ' ') {
      if (i === 0) leadingSpace = true;
      if (i === c.length - 1) trailingSpace = true;
      if (previousBreak) breakSpace = true;
      previousSpace = true;
      previousBreak = false;
    } else if (BREAKS.includes(ch)) {
      if (i === 0) leadingBreak = true;
      if (i === c.length - 1) trailingBreak = true;
      if (previousSpace) spaceBreak = true;
      previousSpace = false;
      previousBreak = true;
    } else {
      previousSpace = false;
      previousBreak = false;
    }
    precededByWs = WS.includes(ch);
    followedByWs = i + 2 >= c.length || WS.includes(c[i + 2]!);
  }
  let allowBlockPlain = true;
  let allowSingleQuoted = true;
  if (leadingSpace || leadingBreak || trailingSpace || trailingBreak) allowBlockPlain = false;
  if (breakSpace) allowBlockPlain = allowSingleQuoted = false;
  if (spaceBreak || special) allowBlockPlain = allowSingleQuoted = false;
  if (lineBreaks || blockIndicators) allowBlockPlain = false;
  return { empty: false, multiline: lineBreaks, allowBlockPlain, allowSingleQuoted };
}

/** Single-quoted scalar; continuation lines (after a line break) are indented by `indent`. */
function singleQuoted(s: string, indent: number): string {
  const c = Array.from(s);
  let out = "'";
  let spaces = false;
  let breaks = false;
  let start = 0;
  for (let end = 0; end <= c.length; end += 1) {
    const ch = end < c.length ? c[end]! : null;
    if (spaces) {
      if (ch === null || ch !== ' ') {
        out += c.slice(start, end).join('');
        start = end;
      }
    } else if (breaks) {
      if (ch === null || !BREAKS.includes(ch)) {
        if (c[start] === '\n') out += '\n';
        out += c.slice(start, end).join('');
        out += ' '.repeat(indent);
        start = end;
      }
    } else if (ch === null || ' \n\x85  '.includes(ch) || ch === "'") {
      out += c.slice(start, end).join('');
      start = end;
    }
    if (ch === "'") {
      out += "''";
      start = end + 1;
    }
    if (ch !== null) {
      spaces = ch === ' ';
      breaks = BREAKS.includes(ch);
    }
  }
  return `${out}'`;
}

const ESCAPES: Record<string, string> = {
  '\0': '0', '\x07': 'a', '\x08': 'b', '\t': 't', '\n': 'n', '\x0b': 'v', '\x0c': 'f', '\r': 'r',
  '\x1b': 'e', '"': '"', '\\': '\\', '\x85': 'N', '\xa0': '_', ' ': 'L', ' ': 'P',
};

function doubleQuoted(s: string): string {
  let out = '"';
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    const plain = !'"\\\x85  ﻿'.includes(ch) && ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd));
    if (plain) out += ch;
    else if (ESCAPES[ch] !== undefined) out += `\\${ESCAPES[ch]}`;
    else if (cp <= 0xff) out += `\\x${cp.toString(16).toUpperCase().padStart(2, '0')}`;
    else if (cp <= 0xffff) out += `\\u${cp.toString(16).toUpperCase().padStart(4, '0')}`;
    else out += `\\U${cp.toString(16).toUpperCase().padStart(8, '0')}`;
  }
  return `${out}"`;
}

/**
 * A string scalar as PyYAML writes it in block context: plain when it can, else single-quoted,
 * else double-quoted. `indent` is the column of its key or `-` (continuation lines get +2);
 * `simpleKey` for a mapping key.
 */
export function yamlString(s: string, style: YamlStyle, indent = 0, simpleKey = false): string {
  // PyYAML breaks the line at these and indents what follows; a YAML 1.2 reader takes that indentation as text.
  if (style === 'project' && /[\x85\u2028\u2029]/.test(s)) return doubleQuoted(s);
  const a = analyze(s);
  if (plainIsString(s, style) && !(simpleKey && (a.empty || a.multiline)) && a.allowBlockPlain) return s;
  if (a.allowSingleQuoted && !(simpleKey && a.multiline)) return singleQuoted(s, indent + 2);
  return doubleQuoted(s);
}

/** Python float repr as PyYAML's represent_float writes it (finite values; NaN and inf spelled). */
function pyFloat(n: number): string {
  if (Number.isNaN(n)) return '.nan';
  if (!Number.isFinite(n)) return n > 0 ? '.inf' : '-.inf';
  let r = String(n).toLowerCase().replace(/e([-+])(\d)$/, 'e$10$2');
  if (!r.includes('.') && r.includes('e')) r = r.replace('e', '.0e');
  return r;
}

function scalar(v: string | number | boolean | null, style: YamlStyle, indent: number, simpleKey = false): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : pyFloat(v);
  return yamlString(v, style, indent, simpleKey);
}

const isMapping = (v: YamlValue): v is { [key: string]: YamlValue } => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One node starting after `- ` or `key: `, as lines (the first one without its prefix). */
function node(v: YamlValue, style: YamlStyle, column: number, inMapping: boolean): { inline: string | null; lines: string[] } {
  if (Array.isArray(v)) {
    if (v.length === 0) return { inline: '[]', lines: [] };
    // A sequence is not indented under its mapping key (PyYAML's indentless sequence).
    return { inline: null, lines: sequence(v, style, inMapping ? column : column + 2) };
  }
  if (isMapping(v)) {
    if (Object.keys(v).length === 0) return { inline: '{}', lines: [] };
    return { inline: null, lines: mapping(v, style, column + 2) };
  }
  return { inline: scalar(v, style, column), lines: [] };
}

/**
 * PyYAML Emitter.check_simple_key for a string key: not empty, one line, and with its tag (`!!str`,
 * counted even when not written) shorter than 128.
 */
const isSimpleKey = (k: string): boolean => k !== '' && Array.from(k).length + 5 < 128 && !analyze(k).multiline;

function mapping(m: { [key: string]: YamlValue }, style: YamlStyle, column: number): string[] {
  const pad = ' '.repeat(column);
  const out: string[] = [];
  for (const [k, v] of Object.entries(m)) {
    if (isSimpleKey(k)) {
      const head = `${pad}${yamlString(k, style, column, true)}:`;
      const n = node(v, style, column, true);
      out.push(n.inline === null ? head : `${head} ${n.inline}`, ...n.lines);
    } else {
      // PyYAML's complex key: `? key`, then the value laid out like a sequence item after `: `.
      out.push(`${pad}? ${yamlString(k, style, column)}`);
      const n = node(v, style, column, false);
      if (n.inline !== null) out.push(`${pad}: ${n.inline}`, ...n.lines);
      else {
        const [first = '', ...rest] = n.lines;
        out.push(`${pad}: ${first.slice(column + 2)}`, ...rest);
      }
    }
  }
  return out;
}

function sequence(items: YamlValue[], style: YamlStyle, column: number): string[] {
  const pad = ' '.repeat(column);
  const out: string[] = [];
  for (const item of items) {
    const n = node(item, style, column, false);
    if (n.inline !== null) {
      out.push(`${pad}- ${n.inline}`, ...n.lines);
    } else {
      // The first line of a nested block collection follows the `- ` on the same line.
      const [first = '', ...rest] = n.lines;
      out.push(`${pad}- ${first.slice(column + 2)}`, ...rest);
    }
  }
  return out;
}

/** A mapping or sequence document, LF line endings, final newline. */
export function dumpYaml(doc: { [key: string]: YamlValue } | YamlValue[], style: YamlStyle): string {
  const lines = Array.isArray(doc) ? (doc.length ? sequence(doc, style, 0) : ['[]']) : Object.keys(doc).length ? mapping(doc, style, 0) : ['{}'];
  return `${lines.join('\n')}\n`;
}
