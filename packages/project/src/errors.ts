// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The errors of the outline and its operations, told apart by class. None of them leaves a
// half-changed project behind: every operation returns a new value.

/** The codes of an outline that is not read (format, section 11.2). */
export type OutlineCode = 'E-PROJECT' | 'E-PROJECT-DEPTH' | 'E-PROJECT-FORMAT';

/** An outline that is not read. */
export class OutlineError extends Error {
  override name = 'OutlineError';
  /** `where`: the place in the file, as `lots[0].children[2].title`, or `line 3` for text that is no YAML; '' for the file as a whole. */
  constructor(readonly code: OutlineCode, readonly where: string, what: string) {
    super(`_project.yaml: ${where ? `${where} ` : ''}${what}`);
  }
}

/** Removing a node that still holds text or children. */
export class NotEmpty extends Error {
  override name = 'NotEmpty';
}

/** An operation names a lot, node or article that the project does not hold. */
export class NotFound extends Error {
  override name = 'NotFound';
}

/** A node deeper than level 8 (the lot is level 1). */
export class TooDeep extends Error {
  override name = 'TooDeep';
}
