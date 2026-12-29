// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { describe, expect, it } from 'vitest';
import { readImage } from '../src/export/image.ts';

const bytes = (...parts: (string | number[])[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const zeros = (n: number): number[] => Array.from({ length: n }, () => 0);

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];

describe('readImage', () => {
  it('png, gif and bmp: kind and size from the header', () => {
    expect(readImage(bytes(PNG, 'IHDR', [0, 0, 1, 44, 0, 0, 0, 200]))).toMatchObject({ type: 'png', width: 300, height: 200 });
    expect(readImage(bytes('GIF89a', [44, 1, 200, 0]))).toMatchObject({ type: 'gif', width: 300, height: 200 });
    // a height below 0: the rows run from the top
    expect(readImage(bytes('BM', zeros(12), [40, 0, 0, 0, 44, 1, 0, 0, 0x38, 0xff, 0xff, 0xff]))).toMatchObject({ type: 'bmp', width: 300, height: 200 });
    // the old header with 16 bit sizes
    expect(readImage(bytes('BM', zeros(12), [12, 0, 0, 0, 44, 1, 200, 0]))).toMatchObject({ type: 'bmp', width: 300, height: 200 });
  });

  const frame = [0xff, 0xc2, 0, 17, 8, 0, 200, 1, 44, 3];

  it('jpg: the size is in the frame, after the segments before it, not in a thumbnail', () => {
    const thumbnail = [0xff, 0xe1, 0, 14, 0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 9, 0, 9, 3];
    const img = readImage(bytes([0xff, 0xd8], thumbnail, [0xff, 0xff, 0xc4, 0, 3, 0], frame));
    expect(img).toMatchObject({ type: 'jpg', width: 300, height: 200 });
  });

  it('nothing else, and nothing without a size', () => {
    expect(readImage(bytes('<svg width="3" height="2"/>'))).toBeNull();
    expect(readImage(bytes('RIFF', zeros(4), 'WEBP'))).toBeNull();
    expect(readImage(new Uint8Array())).toBeNull();
    expect(readImage(bytes(PNG))).toBeNull();
    expect(readImage(bytes(PNG, 'IHDR', zeros(8)))).toBeNull();
    expect(readImage(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4]))).toBeNull();
    expect(readImage(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0], frame))).toBeNull();
  });
});
