// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Makes templates/Neutral.docx, the neutral template of the package:
//
//   node scripts/make-neutral-docx.mjs <folder with the four Inter files>
//
// Run by hand when the template changes; its output is committed. The fonts are the static TrueType
// files (`extras/ttf/`) of the Inter release at INTER.url. They are embedded whole, so a clause can
// use any sign Inter has, and obfuscated as ECMA-376 part 4 asks, which `docx` does.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, Footer, Packer, PageBreak, PageNumber, Paragraph, Tab, TableOfContents, TextRun } from 'docx';

const INTER = {
  url: 'https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip',
  sha256: {
    'Inter-Regular.ttf': '40d692fce188e4471e2b3cba937be967878f631ad3ebbbdcd587687c7ebe0c82',
    'Inter-Bold.ttf': '288316099b1e0a47a4716d159098005eef7c0066921f34e3200393dbdb01947f',
    'Inter-Italic.ttf': 'bbc051dd204b5019a1aa0bc0ae2aa8a05ab13e7a3f979fa357631dc7feb6833a',
    'Inter-BoldItalic.ttf': '948405a16cdc62701da5f4005ed068ca5f4d27061d98f7974ccfc37831d9581d',
  },
};
/** Signs the clauses use that a font may lack. */
const SIGNS = 'λμΔ≤≥₂₃€«';

/** The characters of `text` without a glyph in the TrueType file `font` (its Windows Unicode map, format 4). */
function missing(font, text) {
  const at = (o) => font.readUInt16BE(o);
  const tables = Array.from({ length: at(4) }, (_, i) => 12 + 16 * i);
  const cmap = font.readUInt32BE(tables.find((o) => font.toString('latin1', o, o + 4) === 'cmap') + 8);
  const map = Array.from({ length: at(cmap + 2) }, (_, i) => cmap + 4 + 8 * i)
    .filter((o) => at(o) === 3 && at(o + 2) === 1).map((o) => cmap + font.readUInt32BE(o + 4)).find((o) => at(o) === 4);
  if (map === undefined) throw new Error('no Unicode character map');
  const size = at(map + 6); // two bytes per segment
  const [ends, starts, deltas, offsets] = [14, 16 + size, 16 + 2 * size, 16 + 3 * size].map((o) => map + o);
  const glyph = (c) => {
    let i = 0;
    while (at(ends + i) < c) i += 2;
    if (at(starts + i) > c) return 0;
    const offset = at(offsets + i);
    const id = offset ? at(offsets + i + offset + 2 * (c - at(starts + i))) : c;
    return id && (id + at(deltas + i)) % 0x10000;
  };
  return [...text].filter((c) => !glyph(c.codePointAt(0)));
}

function readFont(folder, name) {
  const font = readFileSync(join(folder, name));
  const sha256 = createHash('sha256').update(font).digest('hex');
  if (sha256 !== INTER.sha256[name]) throw new Error(`${name}: sha256 ${sha256} is not that of ${INTER.url}`);
  const absent = missing(font, SIGNS);
  if (absent.length) throw new Error(`${name}: no ${absent.join(' ')}`);
  return font;
}

/** Millimetres in twentieths of a point. */
const mm = (n) => Math.round((n * 1440) / 25.4);
const TEXT_WIDTH = mm(210 - 25 - 20);
const LINE = 'A6A6A6';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** Sizes in points; spacing in points before and after; `line` in lines. */
const run = ({ size, bold, italic }) =>
  `${bold ? '<w:b/><w:bCs/>' : ''}${italic ? '<w:i/><w:iCs/>' : ''}${size ? `<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>` : ''}`;
const spacing = (before, after, line) => `<w:spacing w:before="${before * 20}" w:after="${after * 20}"${line ? ` w:line="${Math.round(line * 240)}" w:lineRule="auto"` : ''}/>`;
const paragraph = (id, name, { pPr = '', next, ...look }) =>
  `<w:style w:type="paragraph" ${name.startsWith('SPEC') ? 'w:customStyle="1" ' : ''}w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>`
  + `${next ? `<w:next w:val="${next}"/>` : ''}${/^(toc|header|footer)/.test(name) ? '' : '<w:qFormat/>'}<w:pPr>${pPr}</w:pPr><w:rPr>${run(look)}</w:rPr></w:style>`;
const border = (side, space, color = LINE) => `<w:${side} w:val="single" w:sz="4" w:space="${space}" w:color="${color}"/>`;
const sides = (names, space) => names.map((side) => border(side, space)).join('');
const rightTab = (leader) => `<w:tabs><w:tab w:val="right"${leader ? ` w:leader="${leader}"` : ''} w:pos="${TEXT_WIDTH}"/></w:tabs>`;

const HEADINGS = [
  { size: 16, bold: true, before: 24, after: 8 },
  { size: 13, bold: true, before: 20, after: 6 },
  { size: 11, bold: true, before: 16, after: 4 },
  { size: 10, bold: true, before: 12, after: 3 },
  { size: 9.5, bold: true, before: 10, after: 2 },
  { size: 9.5, bold: true, italic: true, before: 8, after: 2 },
  { size: 9.5, italic: true, before: 8, after: 2 },
  { size: 9, italic: true, before: 6, after: 2 },
  { size: 9, before: 6, after: 2 },
];

// The text of Normal is in the defaults, so that a table style can set its own spacing over it.
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Inter" w:hAnsi="Inter" w:eastAsia="Inter" w:cs="Inter"/><w:color w:val="000000"/>${run({ size: 9.5 })}</w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr>${spacing(0, 6, 1.3)}</w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/><w:uiPriority w:val="99"/><w:semiHidden/></w:style>
${paragraph('Title', 'Title', { size: 28, bold: true, next: 'Subtitle', pPr: spacing(110, 10, 1.1) })}
${paragraph('Subtitle', 'Subtitle', { size: 14, next: 'Normal', pPr: spacing(0, 22, 1.2) })}
${HEADINGS.map(({ before, after, ...look }, i) => paragraph(`Heading${i + 1}`, `heading ${i + 1}`, {
  ...look, next: 'Normal', pPr: `<w:keepNext/><w:keepLines/>${spacing(before, after, 1.15)}<w:outlineLvl w:val="${i}"/>`,
})).join('\n')}
${paragraph('ListBullet', 'List Bullet', { pPr: `<w:numPr><w:numId w:val="1"/></w:numPr>${spacing(0, 6)}<w:contextualSpacing/>` })}
${paragraph('Caption', 'caption', { size: 8.5, next: 'Normal', pPr: `<w:keepLines/>${spacing(4, 12)}` })}
${[1, 2, 3].map((n) => paragraph(`TOC${n}`, `toc ${n}`, {
  size: 9, bold: n === 1, next: 'Normal', pPr: `${rightTab('dot')}${spacing(n === 1 ? 8 : 0, 2, 1.15)}<w:ind w:left="${(n - 1) * 284}" w:right="567"/>`,
})).join('\n')}
${paragraph('Header', 'header', { size: 8, pPr: `${rightTab()}${spacing(0, 0, 1.15)}` })}
${paragraph('Footer', 'footer', { size: 8, pPr: `<w:pBdr>${border('top', 6)}</w:pBdr>${rightTab()}${spacing(0, 0, 1.15)}` })}
${paragraph('SPECCallout', 'SPEC Callout', {
  pPr: `<w:keepLines/><w:pBdr>${sides(['top', 'left', 'bottom', 'right'], 6)}</w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>${spacing(6, 6)}<w:ind w:left="142" w:right="142"/>`,
})}
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:pPr>${spacing(2, 2, 1.15)}</w:pPr><w:tblPr><w:tblBorders>${sides(['top', 'left', 'bottom', 'right', 'insideH', 'insideV'], 0)}</w:tblBorders></w:tblPr></w:style>
</w:styles>`;

const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:pStyle w:val="ListBullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="284" w:hanging="284"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

const line = (text, style, spacingAfter) => new Paragraph({ text, style, ...(spacingAfter !== undefined && { spacing: { after: spacingAfter * 20 } }) });

async function main(folder) {
  if (!folder) throw new Error(`usage: node scripts/make-neutral-docx.mjs <folder with the static TrueType files of ${INTER.url}>`);
  const [data, bold, italic, boldItalic] = ['Regular', 'Bold', 'Italic', 'BoldItalic'].map((face) => readFont(folder, `Inter-${face}.ttf`));
  const doc = new Document({
    creator: 'OpenSpecs',
    lastModifiedBy: 'OpenSpecs',
    fonts: [{ name: 'Inter', data, bold, italic, boldItalic }],
    sections: [{
      properties: {
        page: {
          size: { width: mm(210), height: mm(297) },
          margin: { left: mm(25), right: mm(20), top: mm(20), bottom: mm(20), header: mm(10), footer: mm(10) },
        },
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            style: 'Footer',
            children: [new TextRun('{{project.code}}'), new TextRun({ children: [new Tab(), PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES] })],
          })],
        }),
      },
      children: [
        line('{{document.title}}', 'Title'),
        line('{{project.title}}', 'Subtitle'),
        line('{{project.code}}', undefined, 0),
        line('{{date}}', undefined, 40),
        new TableOfContents(undefined, { hyperlink: true, headingStyleRange: '1-3', beginDirty: false }),
        new Paragraph({ children: [new PageBreak()] }),
        line('{{content}}'),
      ],
    }],
  });
  const target = fileURLToPath(new URL('../templates/', import.meta.url));
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, 'Neutral.docx'), await Packer.toBuffer(doc, undefined, [
    { path: 'word/styles.xml', data: STYLES },
    { path: 'word/numbering.xml', data: NUMBERING },
  ]));
}

await main(process.argv[2]);
