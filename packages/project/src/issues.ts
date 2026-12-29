// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a check or an export reports about a project. A code has one level; the README lists them.

export type IssueLevel = 'error' | 'warning' | 'info';

/** The codes that this library and the exports of a project give, with their level. */
export const LEVELS = {
  'E-PROJECT': 'error', 'E-PROJECT-DEPTH': 'error', 'E-PROJECT-FORMAT': 'error', 'E-PROJECT-LEVEL1': 'error',
  'E-RUBRIC': 'error', 'E-MEASURE': 'error', 'E-MEASURE-LANG': 'error', 'W-MEASURE-OPEN': 'warning',
  'E-QTY-ORPHAN': 'error', 'E-QTY-WHEN': 'error', 'E-QTY-UNIT': 'error', 'W-QTY-MISSING': 'warning', 'I-QTY-UNSELECTED': 'info',
  'E-ARTICLE-MISSING': 'error', 'W-LANG-MISSING': 'warning', 'W-PROP-UNFILLED': 'warning', 'W-VARIANT-UNSELECTED': 'warning',
  'E-FRONT': 'error', 'E-FORMAT': 'error', 'W-ARTICLE-UNLISTED': 'warning', 'W-ARTICLE-DUPLICATE': 'warning',
  'W-REF-NOTFOUND': 'warning', 'W-REF-CONFLICT': 'warning', 'W-FIGURE-MISSING': 'warning',
  'W-EPROC-NOMEASURE': 'warning', 'E-EPROC-NATURE': 'error', 'E-EPROC-UNIT': 'error',
} as const satisfies Record<string, IssueLevel>;

export type IssueCode = keyof typeof LEVELS;

export interface Issue {
  code: IssueCode;
  level: IssueLevel;
  /** In English, for a person. */
  message: string;
  /** The `id` of the article it is about. */
  article?: string;
  /** The file it is about, relative to the project folder. */
  file?: string;
}

/** An issue with the level of its code. */
export const issue = (code: IssueCode, message: string, place: Pick<Issue, 'article' | 'file'> = {}): Issue => ({ code, level: LEVELS[code], message, ...place });
