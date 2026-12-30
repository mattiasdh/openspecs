// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The cells of an Excel file with one sheet, by their place, for the tests.
import { strFromU8, unzipSync } from 'fflate';
import { attribute, child, descendants, parseXml, unescapeXml, type Element } from '../src/template/xml.ts';

export function cellsOf(bytes: Uint8Array): Record<string, string | number> {
  const files = unzipSync(bytes);
  const read = (path: string) => strFromU8(files[path]!);
  const inside = (xml: string, el: Element): string => unescapeXml(xml.slice(el.innerStart, el.innerEnd));
  const shared = read('xl/sharedStrings.xml');
  const strings = descendants(parseXml(shared), 't').map((t) => inside(shared, t));
  const sheet = read('xl/worksheets/sheet1.xml');
  return Object.fromEntries(descendants(parseXml(sheet), 'c').map((c) => {
    const value = inside(sheet, child(c, 'v')!);
    return [attribute(c, 'r')!, attribute(c, 't') === 's' ? strings[Number(value)]! : Number(value)];
  }));
}
