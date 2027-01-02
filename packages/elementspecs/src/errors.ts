// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The errors of the package, told apart by class.

/** `E-ELEM-FORMAT`: no `spec_format` 1.x. `E-ELEM`: anything else that keeps the file from being read. */
export type ElementsCode = 'E-ELEM' | 'E-ELEM-FORMAT';

/** An `_elements.yaml` that is not read. */
export class ElementsError extends Error {
  override name = 'ElementsError';
  /** Whose file it is, where rules go from a mother to a project. */
  of: 'mother' | 'project' | null = null;
  /**
   * `where`: the place in the file, as `links[2].split[0]`, or `line 3` for text that is no YAML; '' for the file as a
   * whole. `line`: where that place stands, if it can be told. `shown`: the place as the message names it.
   */
  constructor(readonly code: ElementsCode, readonly where: string, what: string, readonly line: number | null = null, shown: string = where) {
    super(`_elements.yaml: ${shown ? `${shown} ` : ''}${what}`);
  }
}

/** A list of model elements that is not read. */
export class ElementListError extends Error {
  override name = 'ElementListError';
}
