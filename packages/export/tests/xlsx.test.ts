// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A sheet as Excel reads it: which cells there are, and that a text stays text.
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { writeSheet } from '../src/export/xlsx.ts';
import { cellsOf } from './sheet.ts';

describe('writeSheet', () => {
  it('writes texts and numbers, and leaves out what is empty', () => {
    expect(cellsOf(writeSheet('Blad', [['a', 1.5, null], ['', -2, 'a']]))).toEqual({ A1: 'a', B1: 1.5, B2: -2, C2: 'a' });
  });
  it.each(['=SUM(A1:A9)', '1.10', '007', '+5 %', '-', '@x', "'x", '1E5', 'TRUE', '2026-01-01'])('%s is text and no formula', (text) => {
    const bytes = writeSheet('B', [[text]]);
    expect(cellsOf(bytes)).toEqual({ A1: text });
    expect(strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']!)).not.toContain('<f');
  });
  it('keeps blanks at both ends, line ends and signs of XML', () => {
    expect(cellsOf(writeSheet('B', [['  a ', 'a\r\nb', '<b> & "c"', '😀']]))).toEqual({ A1: '  a ', B1: 'a\nb', C1: '<b> & "c"', D1: '😀' });
  });
  it('leaves out what XML does not allow, and writes what looks like an escape of Excel as text', () => {
    expect(cellsOf(writeSheet('B', [['a\f\u0000b\uFFFE', 'x\uD800y', '_x000D_']]))).toEqual({ A1: 'ab', B1: 'xy', C1: '_x005F_x000D_' });
  });
  it('names columns past Z', () => {
    expect(Object.keys(cellsOf(writeSheet('B', [Array.from({ length: 703 }, (_, i) => i)])))).toEqual(expect.arrayContaining(['Z1', 'AA1', 'AZ1', 'BA1', 'ZZ1', 'AAA1']));
  });
  it('gives the same bytes for the same rows', () => {
    expect(writeSheet('B', [['a', 1]])).toEqual(writeSheet('B', [['a', 1]]));
  });
  it('refuses what Excel refuses, and says where', () => {
    expect(() => writeSheet('B', [['a'], ['b', 'x'.repeat(32768)]])).toThrow('cell B2: a text of 32768 characters');
    expect(() => writeSheet('B', [[Infinity]])).toThrow(RangeError);
    for (const name of ['', 'a/b', 'x'.repeat(32), "'a"]) expect(() => writeSheet(name, [])).toThrow(RangeError);
  });
});
