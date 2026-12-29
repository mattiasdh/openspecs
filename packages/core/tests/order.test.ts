// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.


import { describe, expect, it } from 'vitest';
import { compareCodes, inOrder } from '../src/order.ts';

const sorted = (codes: readonly string[]) => [...codes].sort(compareCodes);

describe('compareCodes', () => {
  it('part by part, numbers by value, the shorter code first', () => {
    expect(sorted(['31.10', '31.2.1', '31.2', '4'])).toEqual(['4', '31.2', '31.2.1', '31.10']);
    expect(sorted(['37.11.10', '37.11.2', '37.11.1a', '37.11.1'])).toEqual(['37.11.1', '37.11.1a', '37.11.2', '37.11.10']);
  });

  it('digits before letters, fewer leading zeros first', () => {
    expect(sorted(['A1', '1', 'b', 'a'])).toEqual(['1', 'A1', 'a', 'b']);
    expect(sorted(['00.1', '00', '0', '1', '0.1'])).toEqual(['0', '0.1', '00', '00.1', '1']);
    expect(compareCodes('1a', '1a')).toBe(0);
  });

  it('sorts every shuffle of a mixed list the same way', () => {
    const list = ['1', '1a', '1b', '2', '10', '10a', 'A1', 'a1', 'B', '0', '00', '0.1', '31', '31-12', '31.12', '31.12.1', '31.12.1a',
      '31.01.100', '37.11.2', '37.11.10', '37.11.1'];
    const expected = sorted(list);
    let seed = 12345;
    const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    for (let k = 0; k < 200; k++) {
      const shuffled = [...list];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
      }
      expect(sorted(shuffled)).toEqual(expected);
    }
    for (const a of list) for (const b of list) expect(Math.sign(compareCodes(a, b)) + Math.sign(compareCodes(b, a))).toBe(0);
  });
});

describe('inOrder', () => {
  it('codes of the list first, the others in code order', () => {
    expect(['0', '10', 'B', '2', 'A'].sort(inOrder(['A', '0']))).toEqual(['A', '0', '2', '10', 'B']);
  });

  it('without a list, code order', () => {
    expect(['B', '10', '2'].sort(inOrder([]))).toEqual(['2', '10', 'B']);
  });
});
