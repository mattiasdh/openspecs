// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The front matter of an article (format 1.0, section 3), read only.
import { isFrontMatter } from 'openspecs-core/frontmatter';
import { META_SCHEMA } from 'openspecs-core/yaml/schema';
import { parse, YAMLParseError } from 'yaml';

/** Front matter that is no YAML mapping. */
export class ArticleMetaError extends Error {
  override name = 'ArticleMetaError';
  /** `line`: 1-based, in the file. */
  constructor(message: string, readonly line = 1) {
    super(message);
  }
}

/**
 * The front matter as data, `null` when there is none: the first line is not `---`, nothing closes
 * it, or what stands between is no mapping (the lines are then rules, as in Markdown). Throws
 * ArticleMetaError when it is broken.
 */
export function readFrontMatter(text: string): Record<string, unknown> | null {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const isFence = (l: string | undefined): boolean => l?.replace(/^\uFEFF/, '').trimEnd() === '---';
  const close = isFence(lines[0]) ? lines.findIndex((l, i) => i > 0 && isFence(l)) : -1;
  const source = lines.slice(1, close).join('\n');
  if (close <= 0 || !isFrontMatter(source)) return null;
  let meta: unknown;
  try {
    meta = parse(source, META_SCHEMA);
  } catch (e) {
    const line = e instanceof YAMLParseError ? e.linePos?.[0].line ?? 0 : 0;
    throw new ArticleMetaError(`front matter is not valid YAML: ${(e as Error).message}`, line + 1);
  }
  if (meta == null) return {};
  if (typeof meta !== 'object' || Array.isArray(meta)) throw new ArticleMetaError('front matter must be a mapping');
  return meta as Record<string, unknown>;
}

/** A front matter entry as text; '' when it is missing, a list, or the front matter cannot be read. */
export function frontText(text: string, key: string): string {
  try {
    const v = readFrontMatter(text)?.[key];
    return v === undefined || v === null || typeof v === 'object' ? '' : String(v);
  } catch {
    return '';
  }
}

const isMapping = (v: unknown): boolean => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whether front matter holds what format 1.0 refuses (section 14): nested links, a `measure` key, classifications as mappings. */
export function isOldFormat(meta: Record<string, unknown> | null): boolean {
  if (!meta) return false;
  return ['project', 'base', 'translates', 'source'].some((k) => isMapping(meta[k]))
    || 'measure' in meta
    || (Array.isArray(meta.classifications) && meta.classifications.some(isMapping));
}

/** Whether front matter names a major version of the format other than 1. */
export const unknownMajor = (meta: Record<string, unknown> | null): boolean =>
  !!meta && meta.spec_format !== undefined && !/^1(?:\.\d+)*$/.test(String(meta.spec_format));
