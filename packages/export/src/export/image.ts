// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The kind and size of an image, from its header (the content says what it is, not the file name).
import type { Image } from './docx.ts';

/** The size of a JPEG: in its frame header, behind the other segments. */
function jpgSize(view: DataView): [number, number] | null {
  let at = 2;
  while (at + 9 <= view.byteLength) {
    if (view.getUint8(at) !== 0xff) return null;
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) {
      at += 1; // padding
      continue;
    }
    // the frame headers, less three other markers in their range
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [view.getUint16(at + 7), view.getUint16(at + 5)];
    const length = view.getUint16(at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

function bmpSize(view: DataView): [number, number] {
  if (view.getUint32(14, true) === 12) return [view.getUint16(18, true), view.getUint16(20, true)];
  return [view.getInt32(18, true), Math.abs(view.getInt32(22, true))];
}

/** `bytes` as an image Word shows; null for another kind (svg, webp) and for a damaged header. */
export function readImage(bytes: Uint8Array): Image | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const starts = (text: string): boolean => [...text].every((c, i) => bytes[i] === c.charCodeAt(0));
  let type: Image['type'];
  let size: [number, number] | null;
  try {
    if (starts('\x89PNG\r\n\x1a\n')) [type, size] = ['png', [view.getUint32(16), view.getUint32(20)]];
    else if (starts('\xff\xd8\xff')) [type, size] = ['jpg', jpgSize(view)];
    else if (starts('GIF87a') || starts('GIF89a')) [type, size] = ['gif', [view.getUint16(6, true), view.getUint16(8, true)]];
    else if (starts('BM')) [type, size] = ['bmp', bmpSize(view)];
    else return null;
  } catch (e) {
    if (e instanceof RangeError) return null; // cut off in its header
    throw e;
  }
  return size && size[0] > 0 && size[1] > 0 ? { bytes, type, width: size[0], height: size[1] } : null;
}
