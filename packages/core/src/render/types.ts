// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The neutral blocks a project is exported from: text already rendered (no notation, no Markdown),
// no look. The Word writer is the one place that turns them into styles.
import type { ScriptKind } from '../notation/script.ts';

/**
 * Text of one style. `address`: the web link it stands in, '' elsewhere. `highlight`: `==text==`;
 * `code`: a code span.
 */
export interface Run {
  text: string; bold: boolean; italic: boolean; script: ScriptKind | ''; address: string;
  strike?: true; highlight?: true; code?: true;
}

/** A quote or callout around a block: one object for all its blocks. `callout`: its kind as written, null for a plain quote. */
export interface Frame { callout: string | null }

/** Where a block stands. Both are absent for one at the margin. */
export interface Place {
  /** List items around it. */
  depth?: number;
  /** The quotes and callouts around it, outside in. */
  frames?: readonly Frame[];
}

export type Block = Place & (
  /** The heading of a rubric. */
  | { kind: 'heading'; level: number; rubric: string | null; runs: Run[] }
  /** A heading within the text of a rubric: of level 1, 4, 5 or 6, or any in a quote. */
  | { kind: 'title'; level: number; runs: Run[] }
  | { kind: 'para' | 'footnote'; runs: Run[] }
  /** `label`: its number with its sign (« 3. »), '' for a bullet. `task`: the character in its box, null without one. */
  | { kind: 'item'; runs: Run[]; label: string; task: string | null }
  /** The opening line of a callout, the last of its `frames`: its title, else the label of its kind. */
  | { kind: 'callout'; runs: Run[] }
  /** Runs per cell, as written: a row can have fewer or more cells than the header. */
  | { kind: 'table'; header: Run[][]; rows: Run[][][] }
  /** `src` as written in the article; `width` in pixels, when the article says one. */
  | { kind: 'figure'; src: string; alt: string; width?: number }
  /** Lines of code, without the fences. */
  | { kind: 'code'; text: string }
  | { kind: 'rule' });

/** Something the document lacks, to report beside it. */
export interface Gap { code: string; article: string; detail: Record<string, string> }
