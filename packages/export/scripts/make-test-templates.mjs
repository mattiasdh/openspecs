// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Makes the two templates of the export tests, tests/fixtures/templates/:
//
//   node scripts/make-test-templates.mjs
//
// Run by hand when they change; the output is committed. The XML is as Word writes it: style ids
// translated by a French (bureau-a) or a Dutch Word (atelier-b), only some of the heading styles,
// fields in pieces, the last contents list of an older document still in place.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';

const NS = [
  ['w', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'],
  ['r', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'],
  ['wp', 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'],
].map(([k, v]) => `xmlns:${k}="${v}"`).join(' ');
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml';

/** A plain logo: a coloured square with a white bar, as PNG. */
function logo([red, green, blue], size = 96) {
  const rows = [];
  for (let y = 0; y < size; y += 1) {
    rows.push(0);
    for (let x = 0; x < size; x += 1) rows.push(...(y > size * 0.6 && y < size * 0.75 && x > size * 0.2 ? [255, 255, 255] : [red, green, blue]));
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
}

const r = (text, rPr = '') => `<w:r>${rPr && `<w:rPr>${rPr}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const p = (pPr, ...runs) => `<w:p>${pPr && `<w:pPr>${pPr}</w:pPr>`}${runs.join('')}</w:p>`;
const styled = (id) => `<w:pStyle w:val="${id}"/>`;
const char = (type) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const code = (text) => `<w:r><w:instrText xml:space="preserve">${text}</w:instrText></w:r>`;
const field = (text, result) => char('begin') + code(text) + char('separate') + r(result, '<w:noProof/>') + char('end');
const LOGO = (cm) => {
  const emu = Math.round(cm * 360000);
  return '<w:r><w:rPr><w:noProof/></w:rPr><w:drawing>'
    + `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu}" cy="${emu}"/><wp:docPr id="1" name="Logo"/>`
    + '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="Logo"/><pic:cNvPicPr/></pic:nvPicPr>'
    + '<pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu}" cy="${emu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
};

const size = (pt) => `<w:sz w:val="${pt * 2}"/><w:szCs w:val="${pt * 2}"/>`;
const space = (before, after, line) => `<w:spacing w:before="${before * 20}" w:after="${after * 20}"${line ? ` w:line="${line * 240}" w:lineRule="auto"` : ''}/>`;
const right = (pos, leader) => `<w:tabs><w:tab w:val="right"${leader ? ` w:leader="${leader}"` : ''} w:pos="${pos}"/></w:tabs>`;

/** `ids`: Word's English name of a style to its id. */
function styles({ font, lang, normal, ids, looks }) {
  const [N, F, T, L] = ['Normal', 'Default Paragraph Font', 'Normal Table', 'No List'].map((n) => ids[n]);
  const custom = Object.entries(looks).map(([name, [pPr, rPr = '', type = 'paragraph']]) =>
    `<w:style w:type="${type}"${name.startsWith('SPEC') ? ' w:customStyle="1"' : ''} w:styleId="${ids[name]}"><w:name w:val="${name}"/><w:basedOn w:val="${type === 'table' ? T : type === 'character' ? F : N}"/>`
    + `${name.startsWith('heading') ? `<w:next w:val="${N}"/>` : ''}<w:uiPriority w:val="9"/><w:unhideWhenUsed/><w:qFormat/>${type === 'table' ? '' : pPr && `<w:pPr>${pPr}</w:pPr>`}${rPr && `<w:rPr>${rPr}</w:rPr>`}${type === 'table' ? pPr : ''}</w:style>`).join('');
  return `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:eastAsia="${font}" w:hAnsi="${font}" w:cs="${font}"/>${size(10)}${lang ? `<w:lang w:val="${lang}" w:eastAsia="en-US" w:bidi="ar-SA"/>` : ''}</w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>`
    + '<w:latentStyles w:defLockedState="0" w:defUIPriority="99" w:defSemiHidden="0" w:defUnhideWhenUsed="0" w:defQFormat="0" w:count="376"><w:lsdException w:name="heading 6" w:semiHidden="1" w:uiPriority="9" w:unhideWhenUsed="1" w:qFormat="1"/></w:latentStyles>'
    + `<w:style w:type="paragraph" w:default="1" w:styleId="${N}"><w:name w:val="Normal"/><w:qFormat/><w:pPr>${normal}</w:pPr></w:style>`
    + `<w:style w:type="character" w:default="1" w:styleId="${F}"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>`
    + `<w:style w:type="table" w:default="1" w:styleId="${T}"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>`
    + `<w:style w:type="numbering" w:default="1" w:styleId="${L}"><w:name w:val="No List"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/></w:style>${custom}</w:styles>`;
}

const grid = (color) => `<w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="${color}"/>`).join('')}</w:tblBorders></w:tblPr>`;
const numbering = (style, sign) => `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:pStyle w:val="${style}"/><w:lvlText w:val="${sign}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
const BULLET = '<w:numPr><w:numId w:val="1"/></w:numPr><w:contextualSpacing/>';

function write(name, { body, header, footer, firstFooter, stylesXml, numberingXml, color }) {
  const relationships = (list) => `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('')}</Relationships>`;
  const override = (part, type) => `<Override PartName="/word/${part}.xml" ContentType="${WORD}.${type}+xml"/>`;
  const parts = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>`
      + `${override('document', 'document.main')}${override('styles', 'styles')}${override('settings', 'settings')}${override('numbering', 'numbering')}${override('header1', 'header')}${override('footer1', 'footer')}${override('footer2', 'footer')}</Types>`,
    '_rels/.rels': relationships([['rId1', `${OFFICE}/officeDocument`, 'word/document.xml']]),
    'word/document.xml': `${HEAD}<w:document ${NS}><w:body>${body}</w:body></w:document>`,
    'word/_rels/document.xml.rels': relationships([
      ['rId1', `${OFFICE}/styles`, 'styles.xml'], ['rId2', `${OFFICE}/settings`, 'settings.xml'], ['rId3', `${OFFICE}/numbering`, 'numbering.xml'],
      ['rId4', `${OFFICE}/header`, 'header1.xml'], ['rId5', `${OFFICE}/footer`, 'footer1.xml'], ['rId6', `${OFFICE}/footer`, 'footer2.xml'],
    ]),
    'word/styles.xml': stylesXml,
    'word/settings.xml': `${HEAD}<w:settings ${NS}><w:zoom w:percent="100"/><w:proofState w:spelling="clean" w:grammar="clean"/><w:defaultTabStop w:val="708"/><w:hyphenationZone w:val="425"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat><w:decimalSymbol w:val=","/><w:listSeparator w:val=";"/></w:settings>`,
    'word/numbering.xml': numberingXml,
    'word/header1.xml': `${HEAD}<w:hdr ${NS}>${header}</w:hdr>`,
    'word/_rels/header1.xml.rels': relationships([['rId1', `${OFFICE}/image`, 'media/image1.png']]),
    'word/footer1.xml': `${HEAD}<w:ftr ${NS}>${footer}</w:ftr>`,
    'word/footer2.xml': `${HEAD}<w:ftr ${NS}>${firstFooter}</w:ftr>`,
  };
  const files = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)]));
  const folder = fileURLToPath(new URL('../tests/fixtures/templates/', import.meta.url));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), zipSync({ ...files, 'word/media/image1.png': new Uint8Array(logo(color)) }, { mtime: new Date(2026, 0, 1) }));
}

/** An entry as Word leaves it in the file: tab in the paragraph, link, page number. */
const oldEntry = (style, pos, text, page, before = '') =>
  p(styled(style) + right(pos, 'dot') + '<w:rPr><w:noProof/></w:rPr>', before, `<w:hyperlink w:anchor="_Toc200000001" w:history="1">${r(text)}<w:r><w:tab/></w:r>${field(' PAGEREF _Toc200000001 \\h ', page)}</w:hyperlink>`);

// ------------------------------------------------------------------ bureau-a: French Word, Arial, blue

const A = {
  Normal: 'Normal', 'Default Paragraph Font': 'Policepardfaut', 'Normal Table': 'TableauNormal', 'No List': 'Aucuneliste',
  'heading 1': 'Titre1', 'heading 2': 'Titre2', 'heading 3': 'Titre3', 'heading 4': 'Titre4', Title: 'Titre', 'List Bullet': 'Listepuces', caption: 'Lgende',
  header: 'En-tte', footer: 'Pieddepage', 'TOC Heading': 'En-ttedetabledesmatires', 'toc 1': 'TM1', 'toc 2': 'TM2', Hyperlink: 'Lienhypertexte', 'Table Grid': 'Grilledutableau',
};
const BLUE = '1F3A5F';
const blue = (pt, bold = true) => `${bold ? '<w:b/><w:bCs/>' : ''}<w:color w:val="${BLUE}"/>${size(pt)}`;
const A_WIDTH = 11906 - 1417 - 1134;
const heading = (before, after, level) => `<w:keepNext/><w:keepLines/>${space(before, after)}<w:outlineLvl w:val="${level}"/>`;
write('bureau-a.docx', {
  color: [0x1f, 0x3a, 0x5f],
  stylesXml: styles({
    font: 'Arial', lang: 'fr-FR', normal: space(0, 6, 1.15), ids: A,
    looks: {
      'heading 1': [heading(24, 8, 0), blue(18)], 'heading 2': [heading(18, 6, 1), blue(14)], 'heading 3': [heading(14, 4, 2), blue(11.5)], 'heading 4': [heading(10, 3, 3), blue(10)],
      Title: [space(160, 12), blue(30)], 'List Bullet': [BULLET], caption: [space(3, 10), `<w:i/><w:iCs/>${size(8.5)}`],
      header: [`${right(A_WIDTH)}${space(0, 0)}`, size(8)], footer: [`${right(A_WIDTH)}${space(0, 0)}`, size(8)],
      'TOC Heading': [space(0, 12), blue(16)], 'toc 1': [space(6, 3), '<w:b/>'], 'toc 2': ['<w:spacing w:after="60"/><w:ind w:left="200"/>'],
      Hyperlink: ['', '<w:color w:val="0563C1"/><w:u w:val="single"/>', 'character'], 'Table Grid': [grid('8496B0'), '', 'table'],
    },
  }),
  numberingXml: numbering(A['List Bullet'], '–'),
  header: p(styled(A.header), LOGO(1), r('  Bureau A, architectes'), '<w:r><w:tab/></w:r>', r('{{project'), r('.code}}')),
  footer: p(styled(A.footer), r('{{document.title}}, {{date}}'), '<w:r><w:tab/></w:r>', field(' PAGE ', '2'), r(' / '), field(' NUMPAGES ', '9')),
  firstFooter: p(styled(A.footer), r('Bureau A sprl, rue Haute 1, 1000 Bruxelles')),
  body: [
    p(styled(A.Title), r('{{document.title}}')),
    p('', r('{{project.title}}', size(16))),
    p('', r('Dossier {{project.code}}, {{date}}')),
    `<w:sdt><w:sdtPr><w:id w:val="-1204713573"/><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>${[
      p(`${styled(A['TOC Heading'])}<w:pageBreakBefore/>`, r('Table des matières')),
      oldEntry(A['toc 1'], A_WIDTH, '1 Gros œuvre', '2', char('begin') + code(' TOC \\o "1-3" \\h ') + code('\\z \\u ') + char('separate')),
      oldEntry(A['toc 2'], A_WIDTH, '1.1 Terrassements', '2'),
      p('', `<w:r><w:rPr><w:b/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>`),
    ].join('')}</w:sdtContent></w:sdt>`,
    p('', '<w:r><w:br w:type="page"/></w:r>'),
    p('', r('{{'), '<w:proofErr w:type="spellStart"/>', r('content', '<w:lang w:val="en-US"/>'), '<w:proofErr w:type="spellEnd"/>', r('}}')),
    p('<w:keepLines/><w:spacing w:before="480"/>', r('Fait à Bruxelles, le {{date}}')),
    `<w:sectPr><w:headerReference w:type="default" r:id="rId4"/><w:footerReference w:type="default" r:id="rId5"/><w:footerReference w:type="first" r:id="rId6"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1701" w:right="1134" w:bottom="1134" w:left="1417" w:header="567" w:footer="567" w:gutter="0"/><w:cols w:space="708"/><w:titlePg/><w:docGrid w:linePitch="360"/></w:sectPr>`,
  ].join(''),
});

// ------------------------------------------------------------------ atelier-b: Dutch Word, Times New Roman, rust, wide left margin

const B = {
  Normal: 'Standaard', 'Default Paragraph Font': 'Standaardalinea-lettertype', 'Normal Table': 'Standaardtabel', 'No List': 'Geenlijst',
  'heading 1': 'Kop1', 'heading 2': 'Kop2', 'heading 3': 'Kop3', 'heading 4': 'Kop4', 'heading 5': 'Kop5', Title: 'Titel', 'List Bullet': 'Lijstopsomming-teken', caption: 'Bijschrift',
  header: 'Koptekst', footer: 'Voettekst', 'toc 1': 'Inhopg1', 'toc 2': 'Inhopg2', 'Table Grid': 'Tabelraster', 'SPEC Callout': 'SPECCallout',
};
const rust = (pt) => `<w:color w:val="9A3B1B"/>${size(pt)}`;
const B_WIDTH = 11906 - 2835 - 1134;
const margins = '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1134" w:bottom="1134" w:left="2835" w:header="567" w:footer="567" w:gutter="0"/>';
const columns = '<w:cols w:space="708"/>';
const under = '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="2" w:color="9A3B1B"/></w:pBdr>';
write('atelier-b.docx', {
  color: [0x9a, 0x3b, 0x1b],
  stylesXml: styles({
    font: 'Times New Roman', normal: `${space(0, 7, 1.2)}<w:jc w:val="both"/>`, ids: B,
    looks: {
      'heading 1': [`<w:keepNext/><w:keepLines/>${under}${space(26, 10)}<w:jc w:val="left"/><w:outlineLvl w:val="0"/>`, rust(20)],
      'heading 2': [`<w:keepNext/>${space(18, 6)}<w:jc w:val="left"/><w:outlineLvl w:val="1"/>`, rust(15)],
      'heading 3': [`<w:keepNext/>${space(14, 4)}<w:jc w:val="left"/><w:outlineLvl w:val="2"/>`, rust(12)],
      'heading 4': [`<w:keepNext/>${space(10, 3)}<w:jc w:val="left"/><w:outlineLvl w:val="3"/>`, `<w:i/><w:iCs/>${rust(11)}`],
      'heading 5': [`<w:keepNext/>${space(8, 2)}<w:jc w:val="left"/><w:outlineLvl w:val="4"/>`, `<w:i/><w:iCs/>${size(10)}`],
      Title: [`${space(200, 14)}<w:jc w:val="left"/>`, rust(34)], 'List Bullet': [BULLET], caption: [space(3, 10), size(9)],
      header: [`${right(B_WIDTH)}${space(0, 0)}`, size(8.5)], footer: [`${right(B_WIDTH)}${space(0, 0)}`, size(8.5)],
      'toc 1': [`${right(B_WIDTH, 'dot')}${space(6, 2)}`], 'toc 2': [`${right(B_WIDTH, 'dot')}${space(0, 2)}<w:ind w:left="240"/>`],
      'Table Grid': [grid('BFA79E'), '', 'table'],
      'SPEC Callout': [`<w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="9A3B1B"/></w:pBdr>${space(0, 4)}<w:ind w:left="240"/>`],
    },
  }),
  numberingXml: numbering(B['List Bullet'], '•'),
  header: p(styled(B.header), r('ATELIER B', '<w:spacing w:val="40"/>'), '<w:r><w:tab/></w:r>', r('{{project.title}}  '), LOGO(0.8)),
  footer: p(styled(B.footer), r('{{project.code}}'), '<w:r><w:tab/></w:r>', field(' PAGE ', '1')),
  firstFooter: p(styled(B.footer), r('Atelier B bv, Hoogstraat 1, 9000 Gent')),
  body: [
    p(styled(B.Title), r('{{document.title}}')),
    p('', r('{{project.title}}', size(16))),
    // the cover is a section of its own
    p(`<w:sectPr><w:footerReference w:type="default" r:id="rId6"/>${margins}${columns}</w:sectPr>`, r('{{project.code}}, {{date}}')),
    p('', r('Inhoud', rust(15))),
    p('', '<w:fldSimple w:instr=" TOC \\o &quot;1-2&quot; \\h ">', r('Werk de velden bij'), '</w:fldSimple>'),
    p('<w:pageBreakBefore/>', r('{{content}}')),
    `<w:sectPr><w:headerReference w:type="default" r:id="rId4"/><w:footerReference w:type="default" r:id="rId5"/>${margins}<w:pgNumType w:start="1"/>${columns}</w:sectPr>`,
  ].join(''),
});
