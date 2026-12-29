// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

/** The neutral template of openspecs-export, which the build puts in the program. */
declare module 'openspecs-export-template' {
  const bytes: Uint8Array;
  export default bytes;
}
