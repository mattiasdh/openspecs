// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Front matter is cut off before the engine and re-attached byte for byte.
// fm holds the opening fence through the closing fence and the blank line after it (if any).
// The fences are found as the article reader finds them: blanks after them count, a file may end at the second.
import { parse } from 'yaml';
import { META_SCHEMA } from './yaml/schema.ts';

const FM = /^\uFEFF?---[ \t]*\n([\s\S]*?\n)??---[ \t]*(?:\n\n?|$)/;

/**
 * Whether the text between two lines `---` at the start of a file is front matter: a mapping, valid
 * YAML or not, or nothing. Anything else (`---`, `Foo`, `---`) is ordinary Markdown.
 */
export function isFrontMatter(content: string): boolean {
  const lines = content.split('\n').filter((l) => l.trim() && !l.startsWith('#'));
  if (!lines.length) return !content.trim();
  if (/^[A-Za-z_][\w-]*:(?:\s|$)/.test(lines[0]!)) return true;
  try {
    const v: unknown = parse(content, { ...META_SCHEMA, logLevel: 'error' });
    return typeof v === 'object' && v !== null && !Array.isArray(v);
  } catch {
    return lines.some((l) => /^[^\s#>-][^:]*:(?:\s|$)/.test(l));
  }
}

export function splitFrontMatter(md: string): { fm: string; body: string } {
  const m = FM.exec(md);
  return m && isFrontMatter(m[1] ?? '') ? { fm: m[0], body: md.slice(m[0].length) } : { fm: '', body: md };
}

/** Article language from the front matter (`lang: fr|nl`), French by default. */
export function articleLang(fm: string): 'fr' | 'nl' {
  return /^lang: *'?nl'?\s*$/m.test(fm) ? 'nl' : 'fr';
}

/** Front matter `kind` (`article`, `general`), or '' when absent. */
export function articleKind(fm: string): string {
  const m = /^kind: *['"]?([\w-]+)['"]?\s*$/m.exec(fm);
  return m ? m[1]! : '';
}
