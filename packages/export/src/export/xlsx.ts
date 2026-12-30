// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One sheet as an Excel file, without an Excel library: texts and numbers in rows. A text is always
// text, also one that looks like a number or a formula. The same rows give the same bytes.
import { strToU8, zipSync } from 'fflate';
import { escapeXml } from '../template/xml.ts';

/** A text that is too long for a cell. */
export class CellTooLong extends RangeError {
  override name = 'CellTooLong';
  /** `article`: the id of the article in that row, `number` what its row is called by, in a bill. */
  constructor(readonly cell: string, readonly length: number, readonly number?: string, readonly article?: string) {
    super(`${number === undefined ? '' : `${[number, article].filter(Boolean).join(' ')}: `}cell ${cell}: a text of ${length} characters; a cell holds ${MAX_TEXT}`);
  }
}

/** Excel takes no longer text in a cell, and calls a file that has one damaged. */
const MAX_TEXT = 32767;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DOC_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

/** What XML 1.0 has no place for, such as the form feed of a PDF or half a character. */
const NOT_XML = /[^\t\n\r\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu;
const xmlText = (s: string): string => escapeXml(s.replace(NOT_XML, '').replace(/\r\n?/g, '\n'));
/** A text of a cell: there Excel reads `_x000D_` as a character, so its first sign is written as one. */
const cellXml = (s: string): string => xmlText(s.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_'));

/** `A`, `Z`, `AA` of 0, 25, 26. */
const column = (n: number): string => (n >= 26 ? column(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));

/**
 * The `rows` as an Excel file with one sheet, `name`. null and '' leave a cell empty. `numberFormat`: how Excel
 * shows the numbers, such as `0.00`. Throws RangeError for a name or a number that Excel refuses, CellTooLong for a text.
 */
export function writeSheet(name: string, rows: readonly (readonly (string | number | null)[])[], { numberFormat = 'General' }: { numberFormat?: string } = {}): Uint8Array {
  if (!name || name.length > 31 || /[\\/?*[\]:]|^'|'$/.test(name)) throw new RangeError(`not a name for a sheet: ${JSON.stringify(name)}`);
  const strings = new Map<string, number>();
  const cell = (value: string | number | null, row: number, col: number): string => {
    if (value === null || value === '') return '';
    const at = `${column(col)}${row + 1}`;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new RangeError(`cell ${at}: ${value} is no number that a sheet holds`);
      return `<c r="${at}" s="1"><v>${value}</v></c>`;
    }
    if (value.length > MAX_TEXT) throw new CellTooLong(at, value.length);
    const text = cellXml(value);
    if (!strings.has(text)) strings.set(text, strings.size);
    return `<c r="${at}" t="s"><v>${strings.get(text)}</v></c>`;
  };
  const data = rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(v, i, j)).join('')}</row>`).join('');

  const files = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${TYPE}.sharedStrings+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${DOC_RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${DOC_RELS}"><sheets><sheet name="${xmlText(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${DOC_RELS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${DOC_RELS}/styles" Target="styles.xml"/><Relationship Id="rId3" Type="${DOC_RELS}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${MAIN}"><sheetData>${data}</sheetData></worksheet>`,
    // the second format is that of the numbers
    'xl/styles.xml': `<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="${xmlText(numberFormat)}"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    'xl/sharedStrings.xml': `<sst xmlns="${MAIN}" uniqueCount="${strings.size}">${[...strings.keys()].map((t) => `<si><t xml:space="preserve">${t}</t></si>`).join('')}</sst>`,
  };
  const parts = Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(HEAD + xml)]));
  return zipSync(parts, { mtime: new Date(1980, 0, 1) });
}
