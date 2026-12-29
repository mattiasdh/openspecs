// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { writeDocx } from '../src/export/docx.ts';
import type { ExportDoc } from '../src/render/document.ts';
import { checkTemplate, type TemplateIssue } from '../src/template/check.ts';
import { FIELDS, fieldValues } from '../src/template/fields.ts';

// the names the writer asks the styles of a template for, there or not
const asked = vi.hoisted(() => new Set<string>());
vi.mock('../src/export/docx-styles.ts', async (original) => {
  const real = await original<typeof import('../src/export/docx-styles.ts')>();
  return {
    ...real,
    readStyles: (xml: string) => {
      const styles = real.readStyles(xml);
      const note = (name: string): string => { asked.add(name.toLowerCase()); return name; };
      return { id: (name: string) => styles.id(note(name)), inherited: <T>(name: string, find: Parameters<typeof styles.inherited<T>>[1]) => styles.inherited(note(name), find) };
    },
  };
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const MAIN = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const STYLES = ['Normal', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `heading ${n}`), 'List Bullet', 'caption', 'Table Grid'];

const r = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const p = (...runs: string[]) => `<w:p>${runs.join('')}</w:p>`;
const CONTENT = p(r('{{content}}'));
const box = (inner: string) => `<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx><w:txbxContent>${inner}</w:txbxContent></wps:txbx></w:drawing></mc:Choice>`
  + `<mc:Fallback><w:pict><v:textbox><w:txbxContent>${inner}</w:txbxContent></v:textbox></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`;

function word(body: string, o: { styles?: string[]; type?: string; parts?: Record<string, string> } = {}): Uint8Array {
  const styles = (o.styles ?? STYLES).map((name, i) => `<w:style w:type="paragraph" w:styleId="S${i}"><w:name w:val="${name}"/></w:style>`).join('');
  const parts = {
    '[Content_Types].xml': `<Types><Override PartName="/word/document.xml" ContentType="${o.type ?? MAIN}"/></Types>`,
    'word/document.xml': `<?xml version="1.0"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    'word/styles.xml': `<w:styles ${W}>${styles}</w:styles>`,
    ...o.parts,
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])));
}
const header = (inner: string) => `<w:hdr ${W}>${inner}</w:hdr>`;
const issues = (file: Uint8Array) => checkTemplate(file).map((i) => [i.code, i.detail]);
const ROOT = join(import.meta.dirname, '..');
const neutral = () => new Uint8Array(readFileSync(join(ROOT, 'templates', 'Neutral.docx')));

describe('checkTemplate', () => {
  it('accepts a file with {{content}}, the known fields and the styles', () => {
    const fields = FIELDS.filter((f) => f !== 'content').map((f) => p(r(`x {{${f}}} y`))).join('');
    expect(issues(word(fields + CONTENT))).toEqual([]);
  });

  it('an unknown field {{projet.code}} is named', () => {
    const file = word(p(r('{{projet.code}} {{projet.code}}')) + CONTENT);
    expect(checkTemplate(file)).toEqual([{ code: 'UNKNOWN_FIELD', detail: '{{projet.code}}', blocking: true }]);
  });

  it('a field with spaces, or left open, would be printed as typed: named', () => {
    expect(issues(word(p(r('{{ date }}')) + p(r('Code {{projet.code} ici')) + CONTENT))).toEqual([
      ['UNKNOWN_FIELD', '{{ date }}'], ['UNKNOWN_FIELD', 'Code {{projet.code} ici'],
    ]);
  });

  it('a known field between single or uneven braces would be printed as typed: named, also split over runs', () => {
    for (const typed of ['{date}', '{date}}', '{{date}', '{{date}}}', '{{{date}}', '{{{date}}}', '{project.code}}', '{ lang }', '{content}']) {
      expect(issues(word(p(r(`Le ${typed} ici`)) + CONTENT)), typed).toEqual([['UNKNOWN_FIELD', typed]]);
      const runs = [...typed].map(r);
      expect(issues(word(p(r('Le '), ...runs) + CONTENT)), `${typed} in runs`).toEqual([['UNKNOWN_FIELD', typed]]);
    }
    expect(issues(word(p(r('{date}} {{lang}} {date}')) + CONTENT)).map((i) => i[1])).toEqual(['{date}}', '{date}']);
    expect(issues(word(CONTENT, { parts: { 'word/header1.xml': header(p(r('{project'), r('.title}}'))) } }))).toEqual([['UNKNOWN_FIELD', '{project.title}}']]);
    expect(issues(word(p(r('{content}}'))))).toEqual([['CONTENT_MISSING', ''], ['UNKNOWN_FIELD', '{content}}']]);
    // where the writer does not look
    expect(issues(word(`${r('{lang}}')}${CONTENT}`))).toEqual([['UNKNOWN_FIELD', '{lang}}']]);
  });

  it('other braces are text of the office', () => {
    for (const text of ['{a}', 'a}} b', '{la date}', '{date du jour}', '{Date}', '{}', 'date}}', '{ {{date}} }', '{{date}}{{lang}}', '}{']) {
      expect(issues(word(p(r(text)) + CONTENT)), text).toEqual([]);
    }
  });

  it('a very long row of braces is read at once', () => {
    const start = performance.now();
    checkTemplate(word(p(r('{'.repeat(300_000)), r(' '.repeat(300_000)), r('{'.repeat(300_000))) + CONTENT));
    checkTemplate(word(p(r('}'.repeat(300_000)), r(`{date${' '.repeat(300_000)}`)) + CONTENT));
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it('no {{content}}, or two, is an issue', () => {
    expect(checkTemplate(word(p(r('Texte'))))).toEqual([{ code: 'CONTENT_MISSING', detail: '', blocking: true }]);
    expect(issues(word(CONTENT + CONTENT))).toEqual([['CONTENT_TWICE', 'word/document.xml']]);
    expect(issues(word(p(r('{{content}}{{content}}'))))).toEqual([['CONTENT_TWICE', 'word/document.xml']]);
  });

  it('{{content}} split over three Word runs is found', () => {
    const split = p('<w:pPr><w:rPr><w:b/></w:rPr></w:pPr>', r('{{con'), '<w:proofErr w:type="spellStart"/>', '<w:r><w:rPr><w:i/></w:rPr><w:t>te</w:t></w:r>', r('nt}}'));
    expect(issues(word(split))).toEqual([]);
  });

  it('{{content}} must stand alone in its paragraph', () => {
    expect(issues(word(p(r('Voir {{content}}'))))).toEqual([['CONTENT_NOT_ALONE', 'Voir {{content}}']]);
    // what the paragraph holds beside it would be lost with it
    expect(issues(word(p(r('{{content}}'), '<w:r><w:br w:type="page"/></w:r>')))).toEqual([['CONTENT_NOT_ALONE', '{{content}}']]);
    expect(issues(word(p(r('{{content}}'), '<w:r><w:tab/></w:r>')))).toEqual([['CONTENT_NOT_ALONE', '{{content}}']]);
    // a tab stop of the paragraph is no tab
    expect(issues(word(p('<w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>', r(' {{content}} '))))).toEqual([]);
  });

  it('{{content}} outside the running text is refused: a header, a text box', () => {
    expect(issues(word(p(r('x')), { parts: { 'word/header1.xml': header(CONTENT) } }))).toEqual([['CONTENT_NOT_ALONE', 'word/header1.xml']]);
    expect(issues(word(box(CONTENT)))).toEqual([['CONTENT_NOT_ALONE', '{{content}}']]);
    // in the text and in a header: one too many
    expect(issues(word(CONTENT, { parts: { 'word/header1.xml': header(CONTENT) } }))).toEqual([['CONTENT_TWICE', 'word/document.xml, word/header1.xml']]);
  });

  it('fields in header, footer and text boxes are found', () => {
    const parts = { 'word/header1.xml': header(p(r('{{aa}}'))), 'word/footer2.xml': `<w:ftr ${W}>${p(r('{{bb}}'))}</w:ftr>` };
    expect(issues(word(box(p(r('{{c'), r('c}}'))) + CONTENT, { parts })).map((i) => i[1]).sort()).toEqual(['{{aa}}', '{{bb}}', '{{cc}}']);
  });

  it('a field where the writer does not look is reported: it would be printed as typed', () => {
    const choice = (inner: string) => `<mc:AlternateContent><mc:Choice Requires="w14">${inner}</mc:Choice><mc:Fallback>${inner}</mc:Fallback></mc:AlternateContent>`;
    expect(issues(word(p(choice(r('{{date}}'))) + CONTENT))).toEqual([['UNKNOWN_FIELD', '{{date}}']]);
    expect(issues(word(p(choice(r('{{da') + r('te}}') + r('x'))) + CONTENT)).map((i) => i[0])).toEqual(['UNKNOWN_FIELD']);
    expect(issues(word(`${r('{{lang}}')}${CONTENT}`))).toEqual([['UNKNOWN_FIELD', '{{lang}}']]);
    expect(issues(word(p(choice(r('texte'))) + CONTENT))).toEqual([]);
  });

  it('text deleted with tracked changes, comments of the XML and attributes are no fields', () => {
    const del = p('<w:del w:id="1"><w:r><w:delText>{{x}}</w:delText></w:r></w:del>', r('a'));
    expect(issues(word(`${del}<!-- <w:p><w:r><w:t>{{y}}</w:t></w:r></w:p> --><w:p w:rsid="a>b"/>${CONTENT}`))).toEqual([]);
  });

  it('a file with vbaProject.bin is refused, whatever its name or type', () => {
    expect(checkTemplate(word(CONTENT, { parts: { 'word/vbaProject.bin': 'x' } }))).toEqual([{ code: 'MACROS', detail: 'word/vbaProject.bin', blocking: true }]);
    const type = 'application/vnd.ms-word.document.macroEnabled.main+xml';
    expect(issues(word(CONTENT, { type }))).toEqual([['MACROS', type]]);
    const types = (inner: string) => ({ '[Content_Types].xml': `<Types>${inner}<Override PartName="/word/document.xml" ContentType="${MAIN}"/></Types>`, 'word/data.bin': 'x' });
    const vba = 'ContentType="application/vnd.ms-office.vbaProject"';
    expect(issues(word(CONTENT, { parts: types(`<Override PartName="/word/data.bin" ${vba}/>`) }))).toEqual([['MACROS', 'word/data.bin']]);
    expect(issues(word(CONTENT, { parts: types(`<Default Extension="BIN" ${vba}/>`) }))).toEqual([['MACROS', 'word/data.bin']]);
    expect(issues(word(CONTENT, { parts: types(`<Default Extension="vba" ${vba}/>`) }))).toEqual([]);
    // a part with a type of its own is not of the type its extension has
    const own = '<Override PartName="/WORD/data.bin" ContentType="application/vnd.ms-office.activeX"/>';
    expect(issues(word(CONTENT, { parts: types(`<Default Extension="bin" ${vba}/>${own}`) }))).toEqual([]);
    expect(issues(word(CONTENT, { parts: { ...types(`<Default Extension="bin" ${vba}/>${own}`), 'word/more.bin': 'x' } }))).toEqual([['MACROS', 'word/more.bin']]);
  });

  it('{{content}} in a contents list is refused: Word would replace the text when it updates the list', () => {
    const mark = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
    const code = (...parts: string[]) => parts.map((c) => `<w:r><w:instrText xml:space="preserve">${c}</w:instrText></w:r>`).join('');
    const page = mark('begin') + code(' PAGEREF _Toc1 ') + mark('separate') + r('1') + mark('end');
    const list = (inner: string) => p(mark('begin'), code(' TO', 'C \\o &quot;1-3&quot; '), mark('separate'), r('Un'), page) + inner + p(mark('end'));
    expect(checkTemplate(word(list(CONTENT)))).toEqual([{ code: 'CONTENT_NOT_ALONE', detail: 'TOC \\o "1-3"', blocking: true }]);
    expect(issues(word(list(p(r('Deux'))) + CONTENT))).toEqual([]);
    expect(issues(word(CONTENT + list('')))).toEqual([]);
  });

  it('a .dotx is accepted', () => {
    expect(issues(word(CONTENT, { type: MAIN.replace('document.main', 'template.main') }))).toEqual([]);
  });

  it('a file that is no Word file is refused', () => {
    expect(checkTemplate(strToU8('%PDF-1.7'))).toMatchObject([{ code: 'NOT_WORD', blocking: true }]);
    expect(checkTemplate(new Uint8Array())).toMatchObject([{ code: 'NOT_WORD' }]);
    expect(checkTemplate(zipSync({ 'xl/workbook.xml': strToU8('<workbook/>') }))).toMatchObject([{ code: 'NOT_WORD', detail: 'word/document.xml' }]);
  });

  it('a file too large once unpacked, or of too many parts, is refused before it is unpacked', async () => {
    const zeros = (path: string, mb: number) => zipSync({ [path]: new Uint8Array(mb * 1024 * 1024) }, { level: 1 });
    const many = word(CONTENT, { parts: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`word/media/${i}.txt`, 'x'])) });
    for (const file of [zeros('word/media/a.bmp', 61), zeros('word/document.xml', 11), many]) {
      expect(checkTemplate(file)).toEqual([{ code: 'TOO_LARGE', detail: expect.stringContaining('too large') as string, blocking: true }]);
      await expect(writeDocx({ code: '', title: '', lang: 'fr', blocks: [], gaps: [] }, file, new Map(), { date: '2026-12-23', askUpdate: false })).rejects.toThrow('too large');
    }
  });

  it('a stored part counts for the bytes it holds, whatever size the file declares', () => {
    const size = 11 * 1024 * 1024;
    const file = zipSync({ 'word/document.xml': [new Uint8Array(size), { level: 0 }] });
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    const directory = view.getUint32(file.length - 6, true);
    expect(view.getUint32(directory + 24, true)).toBe(size);
    view.setUint32(directory + 24, 0, true);
    expect(checkTemplate(file)).toEqual([{ code: 'TOO_LARGE', detail: expect.stringContaining('too large') as string, blocking: true }]);
  });

  it('XML that is left open, or nested very deep, is a broken file, found at once', () => {
    const n = 500_000;
    const start = performance.now();
    for (const bad of ['<!-- a '.repeat(n), '<b>'.repeat(n), '<b '.repeat(n), `<${'b'.repeat(n)}`, '<b a="'.repeat(n + 1), '<?a '.repeat(n), '<![CDATA['.repeat(n), '<b>', '</b>', '<b></i>',
      '<b>'.repeat(1000) + '</b>'.repeat(1000)]) {
      expect(issues(word(CONTENT + bad)), bad.slice(0, 20)).toEqual([['NOT_WORD', expect.stringMatching(/^word\/document\.xml: /)]]);
    }
    expect(issues(word(CONTENT, { parts: { '[Content_Types].xml': `<Types a="${'a'.repeat(n)}"/>` } }))).toEqual([]);
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it('a missing style is named and does not block', () => {
    expect(checkTemplate(word(CONTENT, { styles: STYLES.filter((s) => s !== 'heading 9' && s !== 'caption') }))).toEqual([
      { code: 'STYLE_MISSING', detail: 'heading 9', blocking: false }, { code: 'STYLE_MISSING', detail: 'Caption', blocking: false },
    ]);
  });
});

/** The text of the paragraphs of a part, as printed. */
const printed = (file: Uint8Array, part: string) =>
  [...strFromU8(unzipSync(file)[part]!).matchAll(/<w:p[ >].*?<\/w:p>/gs)].map((m) => [...m[0].matchAll(/<w:t[ >][^<]*|<w:t>[^<]*/g)].map((t) => t[0].replace(/^[^>]*>/, '')).join(''));

describe('the neutral template', () => {
  it('the neutral template has no issue', () => {
    expect(checkTemplate(neutral())).toEqual([]);
  });

  it('holds the fields of the cover and the footer', () => {
    expect(printed(neutral(), 'word/document.xml').filter(Boolean)).toEqual(['{{document.title}}', '{{project.title}}', '{{project.code}}', '{{date}}', '{{content}}']);
    expect(printed(neutral(), 'word/footer1.xml')).toEqual(['{{project.code}} / ']);
  });

  it('embeds the four Inter faces as they were published', async () => {
    const zip = unzipSync(neutral());
    const text = (path: string) => strFromU8(zip[path]!);
    expect(text('word/settings.xml')).toContain('<w:embedTrueTypeFonts');
    expect(text('word/settings.xml')).not.toContain('saveSubsetFonts');
    expect(text('[Content_Types].xml')).toMatch(/Extension="odttf"/);
    const rels = new Map([...text('word/_rels/fontTable.xml.rels').matchAll(/<Relationship [^>]*>/g)].map(([x]) => [/ Id="([^"]*)"/.exec(x)![1]!, / Target="([^"]*)"/.exec(x)![1]!]));
    const script = readFileSync(join(ROOT, 'scripts', 'make-neutral-docx.mjs'), 'utf8');
    for (const [face, file] of [['Regular', 'Regular'], ['Bold', 'Bold'], ['Italic', 'Italic'], ['BoldItalic', 'BoldItalic']]) {
      const el = new RegExp(`<w:embed${face} [^>]*>`).exec(text('word/fontTable.xml'))![0];
      const key = /w:fontKey="\{([^}]*)\}"/.exec(el)![1]!.replaceAll('-', '').match(/../g)!.map((h) => parseInt(h, 16)).reverse();
      const font = zip[`word/${rels.get(/r:id="([^"]*)"/.exec(el)![1]!)}`]!.slice();
      for (let i = 0; i < 32; i += 1) font[i]! ^= key[i % 16]!;
      const sha = Buffer.from(await crypto.subtle.digest('SHA-256', font)).toString('hex');
      expect(script).toContain(`'Inter-${file}.ttf': '${sha}'`);
    }
    expect(readFileSync(join(ROOT, 'templates', 'inter', 'LICENSE.txt'), 'utf8')).toMatch(/The Inter Project Authors[\s\S]*SIL Open Font License, Version 1\.1/);
  });
});

describe('fieldValues', () => {
  const doc = (lang: string): ExportDoc => ({ code: 'P1', title: 'Projet', lang, blocks: [], gaps: [] });

  it('gives every field but content, in the language of the document', () => {
    expect(fieldValues(doc('fr'), '2026-12-23')).toEqual({
      'project.code': 'P1', 'project.title': 'Projet', 'document.title': 'Cahier des charges', date: '23 décembre 2026', lang: 'fr',
    });
    expect(Object.keys(fieldValues(doc('fr'), '2026-12-23')).sort()).toEqual(FIELDS.filter((f) => f !== 'content').sort());
    expect(fieldValues(doc('nl'), '2026-12-23')).toMatchObject({ 'document.title': 'Bestek', date: '23 december 2026', lang: 'nl' });
    expect(fieldValues(doc('en'), '2026-12-03')).toMatchObject({ 'document.title': 'Specification', date: '3 December 2026', lang: 'en' });
  });

  it('writes the first of the month as French does', () => {
    expect(fieldValues(doc('fr'), '2027-01-01').date).toBe('1er janvier 2027');
    expect(fieldValues(doc('nl'), '2027-01-01').date).toBe('1 januari 2027');
  });
});

describe('the README', () => {
  const guide = readFileSync(join(ROOT, 'README.md'), 'utf8');
  /** The first cells of the table rows under the heading `title`, without the two header rows. */
  const firstCells = (title: string) => guide.split(`\n## ${title}\n`)[1]!.split('\n## ')[0]!
    .split(/\n(?!\|)/).flatMap((block) => block.split('\n').filter((l) => l.startsWith('|')).slice(2))
    .map((row) => row.split('|')[1]!.trim());

  it('every field and style named in the README exists in the code, and the other way round', async () => {
    const fields = new Set([...guide.matchAll(/\{\{([^{}]*)\}\}/g)].map((m) => m[1]!));
    expect([...fields].sort()).toEqual([...FIELDS].sort());

    // a text with every kind of block, in a contents list of all nine levels
    const zip = unzipSync(neutral());
    zip['word/document.xml'] = strToU8(strFromU8(zip['word/document.xml']!).replace('1-3', '1-9'));
    const run = { text: 'x', bold: false, italic: false, script: '' as const, address: '' };
    const runs = [run];
    const at = { article: null, number: null };
    const blocks: ExportDoc['blocks'] = [
      ...Array.from({ length: 10 }, (_, i) => ({ ...at, kind: 'heading' as const, level: i + 1, rubric: null, runs })),
      { ...at, kind: 'para', runs: [{ ...run, address: 'https://example.org' }] },
      { ...at, kind: 'item', runs, label: '', task: null },
      { ...at, kind: 'title', level: 1, runs },
      { ...at, kind: 'code', text: 'x' },
      { ...at, kind: 'rule' },
      { ...at, kind: 'callout', runs, frames: [{ callout: 'note' }] },
      { ...at, kind: 'figure', src: 'a.png', alt: 'Plan' },
      { ...at, kind: 'table', header: [runs], rows: [[runs]] },
    ];
    const image = { bytes: new Uint8Array(8), type: 'png' as const, width: 10, height: 10 };
    asked.clear();
    await writeDocx({ code: '', title: '', lang: 'fr', blocks, gaps: [] }, zipSync(zip), new Map([['a.png', image]]), { date: '2026-12-23', askUpdate: false });
    const warned = checkTemplate(word(CONTENT, { styles: [] })).map((i) => i.detail.toLowerCase());

    const named = new Set(firstCells('Word styles').flatMap((cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.toLowerCase())));
    expect([...named].sort()).toEqual([...new Set([...asked, ...warned])].sort());
  });

});
