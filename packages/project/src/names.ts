// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

const LANG_FILE = /^(.+)\.([a-z]{2,3})\.md$/;

/** The parts of the name of a file in one language, `<stem>.<lang>.md`: the files of an article share the stem. Null for another name. */
export function languageFile(name: string): { stem: string; lang: string } | null {
  const [, stem, lang] = LANG_FILE.exec(name) ?? [];
  return stem && lang ? { stem, lang } : null;
}
