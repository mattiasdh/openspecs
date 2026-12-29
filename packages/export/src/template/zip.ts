// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A template comes from a shared folder: what it unpacks to is bounded before anything is unpacked.
// The check and the Word writer both open it here, so that neither takes a file the other refuses.
import { unzipSync } from 'fflate';

const MAX_MB = 60;
/** Of XML, which takes some hundred times its size in memory once `patchDocument` has read it. */
const MAX_XML_MB = 10;
const MAX_PARTS = 200;

/** A Word file larger than any template. */
export class TooLarge extends Error {}

/** The parts of the Word file `word`, by path. Throws `TooLarge`, or an error of `fflate` when it is no zip. */
export function openWord(word: Uint8Array): Record<string, Uint8Array> {
  let size = 0;
  let xml = 0;
  let parts = 0;
  return unzipSync(word, {
    filter: ({ name, size: stored, originalSize, compression }) => {
      // of a part that is not compressed `fflate` copies the bytes there are, not those declared
      const unpacked = compression === 0 ? Math.max(stored, originalSize) : originalSize;
      size += unpacked;
      if (/\.(?:xml|rels)$/i.test(name)) xml += unpacked;
      parts += 1;
      if (size > MAX_MB * 1024 * 1024) throw new TooLarge(`too large: more than ${MAX_MB} MB unpacked`);
      if (xml > MAX_XML_MB * 1024 * 1024) throw new TooLarge(`too large: more than ${MAX_XML_MB} MB of XML`);
      if (parts > MAX_PARTS) throw new TooLarge(`too large: more than ${MAX_PARTS} parts`);
      return true;
    },
  });
}
