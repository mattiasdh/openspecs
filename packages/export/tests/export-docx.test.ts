// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { writeDocx, type Image } from '../src/export/docx.ts';
import { completeStyles, readStyles, styleIds, withLanguage } from '../src/export/docx-styles.ts';
import type { DocBlock, ExportDoc } from '../src/render/document.ts';
import type { Frame, Place, Run } from 'openspecs-core/render/types';
import { checkTemplate } from '../src/template/check.ts';
import { attribute, child, descendants, edited, parseXml, type Element } from '../src/template/xml.ts';
import { wordProblems } from './word-problems.ts';

const ROOT = join(import.meta.dirname, '..');
const template = (name: string) => new Uint8Array(readFileSync(join(ROOT, 'tests/fixtures/templates', name)));
const A = template('bureau-a.docx');
const B = template('atelier-b.docx');
const NEUTRAL = new Uint8Array(readFileSync(join(ROOT, 'templates/Neutral.docx')));
const TEMPLATES = { A, B, NEUTRAL };

/** The file with `change` applied to its parts. */
function changed(file: Uint8Array, change: Record<string, (xml: string) => string>): Uint8Array {
  const zip = unzipSync(file);
  for (const [path, f] of Object.entries(change)) {
    const before = strFromU8(zip[path]!);
    const after = f(before);
    expect(after, path).not.toBe(before);
    zip[path] = strToU8(after);
  }
  return zipSync(zip, { level: 0 });
}

const run = (text: string, o: Partial<Run> = {}): Run => ({ text, bold: false, italic: false, script: '', address: '', ...o });
const at = { article: 'a:1', number: '1.1' };
const heading = (level: number, text: string | Run[]): DocBlock => ({ kind: 'heading', level, rubric: null, runs: typeof text === 'string' ? [run(text)] : text, ...at });
const para = (text: string | Run[], place: Place = {}): DocBlock => ({ kind: 'para', runs: typeof text === 'string' ? [run(text)] : text, ...place, ...at });
const item = (text: string, place: Place & { label?: string; task?: string } = {}): DocBlock => ({ kind: 'item', runs: [run(text)], label: '', task: null, ...place, ...at });
const head = (text: string, place: Place): DocBlock => ({ kind: 'callout', runs: [run(text)], ...place, ...at });
/** Two callouts and a plain quote. */
const [N, O, Q] = [{ callout: 'note' }, { callout: 'note' }, { callout: null }] satisfies Frame[] as [Frame, Frame, Frame];
const table = (...rows: (string | Run[])[][]): DocBlock => {
  const [header, ...rest] = rows.map((r) => r.map((c) => (typeof c === 'string' ? [run(c)] : c)));
  return { kind: 'table', header: header!, rows: rest, ...at };
};
const figure = (src: string, alt = '', place: Place & { width?: number } = {}): DocBlock => ({ kind: 'figure', src, alt, ...place, ...at });
const doc = (blocks: DocBlock[], o: Partial<ExportDoc> = {}): ExportDoc => ({ code: 'P1', title: 'Projet', lang: 'fr', blocks, gaps: [], ...o });

const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
const image = (width: number, height: number): Image => ({ bytes: PNG, type: 'png', width, height });

interface Result { zip: Record<string, Uint8Array>; part(path: string): string; body: Element; gaps: Awaited<ReturnType<typeof writeDocx>>['gaps']; bytes: Uint8Array }
async function write(d: ExportDoc, file: Uint8Array, images: Record<string, Image> = {}, askUpdate = false): Promise<Result> {
  const { bytes, gaps } = await writeDocx(d, file, new Map(Object.entries(images)), { date: '2026-12-23', askUpdate });
  const zip = unzipSync(bytes);
  const part = (path: string) => strFromU8(zip[path]!);
  return { zip, part, bytes, gaps, body: child(parseXml(part('word/document.xml')), 'w:document', 'w:body')! };
}

const styleOf = (p: Element) => attribute(child(p, 'w:pPr', 'w:pStyle'), 'w:val');
const text = (el: Element): string =>
  (el.name === 'w:t' ? el.text : el.name === 'w:tab' && el.parent!.name === 'w:r' ? '\t' : el.name === 'w:br' ? '\n' : '') + el.children.map(text).join('');
const paragraphs = (r: Result) => descendants(r.body, 'w:p').map((p) => ({ el: p, style: styleOf(p), text: text(p) }));
const find = (r: Result, t: string) => paragraphs(r).find((p) => p.text === t)!;
/** The paragraphs in place of {{content}}, those of the template around them left out. */
const content = (r: Result, first: string) => paragraphs(r).slice(paragraphs(r).findIndex((p) => p.text === first && !descendants(p.el, 'w:instrText').length));
const properties = (r: Result, t: string) => {
  const el = descendants(r.body, 'w:r').find((x) => text(x) === t)!;
  return child(el, 'w:rPr')?.children.map((c) => c.name) ?? [];
};

describe('styles', () => {
  it('are found by name in lower case, whatever their id', () => {
    const ids = styleIds(strFromU8(unzipSync(A)['word/styles.xml']!));
    expect([ids.get('heading 1'), ids.get('list bullet'), ids.get('table grid'), ids.get('normal')]).toEqual(['Titre1', 'Listepuces', 'Grilledutableau', 'Normal']);
    expect(styleIds(strFromU8(unzipSync(B)['word/styles.xml']!)).get('list bullet')).toBe('Lijstopsomming-teken');
  });

  const W = 'xmlns:w="x"';
  const normal = '<w:style w:type="paragraph" w:default="1" w:styleId="N"><w:name w:val="Normal"/></w:style>';

  it('one the file lacks is added: a heading looks like the one above it', () => {
    const xml = `<w:styles ${W}>${normal}<w:style w:type="paragraph" w:styleId="Kop2"><w:name w:val="heading 2"/></w:style></w:styles>`;
    const out = completeStyles(xml, ['heading 5', 'heading 3', 'heading 1', 'heading 2', 'caption']);
    const base = (name: string) => readStyles(out).inherited(name, (s) => attribute(child(s, 'w:basedOn'), 'w:val'));
    expect([base('heading 1'), base('heading 3'), base('heading 5'), base('caption')]).toEqual(['N', 'Kop2', 'Heading3', 'N']);
    expect(out.match(/<w:name w:val="heading 2"/g)).toHaveLength(1);
  });

  it('the language is set in the defaults, in place of theirs; that of a style stays', () => {
    const lang = '<w:lang w:val="nl-BE"/>';
    expect(withLanguage(`<w:styles ${W}>${normal}</w:styles>`, 'nl-BE')).toBe(`<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${lang}</w:rPr></w:rPrDefault></w:docDefaults>${normal}</w:styles>`);
    expect(withLanguage(`<w:styles><w:docDefaults><w:rPrDefault/><w:pPrDefault/></w:docDefaults></w:styles>`, 'nl-BE'))
      .toBe(`<w:styles><w:docDefaults><w:rPrDefault><w:rPr>${lang}</w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults></w:styles>`);
    expect(withLanguage(`<w:styles><w:docDefaults><w:rPrDefault><w:rPr><w:b/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>`, 'nl-BE')).toContain(`<w:b/>${lang}</w:rPr>`);
    const style = '<w:style><w:rPr><w:lang w:val="fr-FR"/></w:rPr></w:style>';
    const defaults = (l: string) => `<w:styles><w:docDefaults><w:rPrDefault><w:rPr><w:b/>${l}</w:rPr></w:rPrDefault></w:docDefaults>${style}</w:styles>`;
    expect(withLanguage(defaults(''), 'nl-BE')).toBe(defaults(lang));
    expect(withLanguage(defaults('<w:lang w:val="fr-FR" w:eastAsia="en-US" w:bidi="ar-SA"/>'), 'nl-BE')).toBe(defaults('<w:lang w:val="nl-BE" w:eastAsia="en-US" w:bidi="ar-SA"/>'));
    expect(withLanguage(defaults("<w:lang w:bidi='ar-SA' w:val='fr-FR'></w:lang>"), 'nl-BE')).toBe(defaults(`<w:lang w:val="nl-BE" w:bidi='ar-SA'></w:lang>`));
    expect(withLanguage(defaults('<w:lang w:eastAsia="ja-JP"/>'), 'nl-BE')).toBe(defaults('<w:lang w:val="nl-BE" w:eastAsia="ja-JP"/>'));
  });
});

describe('writeDocx', () => {
  it('the test templates are accepted', () => {
    expect(checkTemplate(A).filter((i) => i.blocking)).toEqual([]);
    expect(checkTemplate(B).filter((i) => i.blocking)).toEqual([]);
    expect(checkTemplate(A).map((i) => i.detail)).toContain('heading 5');
  });

  it('French ids: heading 1 gets w:pStyle Titre1, a list item Listepuces', async () => {
    const r = await write(doc([heading(1, '1 Lot'), item('point')]), A);
    expect(content(r, '1 Lot').slice(0, 2).map((p) => p.style)).toEqual(['Titre1', 'Listepuces']);
  });

  it('Dutch ids: Kop1', async () => {
    const r = await write(doc([heading(1, '1 Lot'), item('point'), para('texte')]), B);
    expect(content(r, '1 Lot').map((p) => p.style)).toEqual(['Kop1', 'Lijstopsomming-teken', undefined]);
  });

  it('a heading style the file lacks is added, in the look of the one above', async () => {
    const r = await write(doc([heading(1, 'L'), heading(6, 'six')]), A);
    expect(find(r, 'six').style).toBe('Heading6');
    expect(r.part('word/styles.xml')).toMatch(/<w:name w:val="heading 6"\/><w:basedOn w:val="Titre4"\/>/);
  });

  it('a rubric below level 9 is a bold paragraph', async () => {
    const r = await write(doc([heading(1, 'L'), heading(10, 'dix')]), NEUTRAL);
    expect(find(r, 'dix').style).toBeUndefined();
    expect(properties(r, 'dix')).toContain('w:b');
  });

  it('a heading keeps its scripts, not its bold or slant, and gets no second number', async () => {
    const numbered = changed(A, { 'word/styles.xml': (x) => x.replace('<w:outlineLvl w:val="0"/>', '<w:numPr><w:numId w:val="1"/></w:numPr>$&') });
    const r = await write(doc([heading(1, [run('1 m', { bold: true, italic: true }), run('2', { script: 'sup' })])]), numbered);
    expect([properties(r, '1 m'), properties(r, '2')]).toEqual([[], ['w:vertAlign']]);
    expect(attribute(child(content(r, '1 m2')[0]!.el, 'w:pPr', 'w:numPr', 'w:numId'), 'w:val')).toBe('0');
  });

  it('header, footer, margins and cover of the template are kept, their fields filled', async () => {
    const r = await write(doc([heading(1, 'L')], { code: 'P001', title: 'École « A & B »' }), A);
    const shown = (path: string) => text(parseXml(r.part(path)));
    expect(shown('word/header1.xml')).toBe('  Bureau A, architectes\tP001');
    expect(shown('word/footer1.xml')).toBe('Cahier des charges, 23 décembre 2026\t2 / 9');
    expect(shown('word/footer2.xml')).toBe('Bureau A sprl, rue Haute 1, 1000 Bruxelles');
    expect(paragraphs(r).slice(0, 3).map((p) => p.text)).toEqual(['Cahier des charges', 'École « A & B »', 'Dossier P001, 23 décembre 2026']);
    expect(paragraphs(r).at(-1)!.text).toBe('Fait à Bruxelles, le 23 décembre 2026');
    expect(r.zip['word/media/image1.png']).toEqual(unzipSync(A)['word/media/image1.png']);
    const section = (file: string) => /<w:sectPr>.*<\/w:sectPr>/s.exec(file)![0].match(/<w:pgMar[^>]*>/)![0];
    expect(section(r.part('word/document.xml'))).toBe(section(strFromU8(unzipSync(A)['word/document.xml']!)));
    // the cover of the other template is a section of its own
    expect(descendants((await write(doc([heading(1, 'L')]), B)).body, 'w:sectPr')).toHaveLength(2);
  });

  it('text {{project.code}} in an article, a table, a contents list or a title is printed as written', async () => {
    const t = '{{project.code}} {{content}} {{date}} {x}';
    const r = await write(doc([heading(1, t), para(t), table([t])], { title: t }), A, { '{{date}}.png': image(5, 5) });
    expect(paragraphs(r).filter((p) => p.text.replace('\t1', '') === t)).toHaveLength(5);
    expect(r.gaps).toEqual([]);
  });

  it('R < 0,24 & more is printed as written, a control character is dropped and reported', async () => {
    const r = await write(doc([heading(1, 'L'), para('R < 0,24 & "more" > \u0007x\uD800\uFFFFy'), para('é 𝛌'), figure('', 'a\u0001')]), A);
    expect(find(r, 'R < 0,24 & "more" > xy')).toBeDefined();
    expect(find(r, 'é 𝛌')).toBeDefined();
    expect(r.gaps).toEqual([{ code: 'CONTROL_CHAR', article: 'a:1', detail: { characters: 'U+0007, U+D800, U+FFFF, U+0001' } }]);
  });

  it('bold, italic, subscript, link, tab and line break', async () => {
    const link = { address: 'https://a.be/?x=1&y={2}' };
    const r = await write(doc([heading(1, 'L'), para([run('b', { bold: true }), run('i', { italic: true }), run('s', { script: 'sub' }), run('u', link), run('v', { ...link, bold: true }), run('m\tn\no')])]), A);
    expect([properties(r, 'b'), properties(r, 'i'), properties(r, 's')]).toEqual([['w:b', 'w:bCs'], ['w:i', 'w:iCs'], ['w:vertAlign']]);
    expect(find(r, 'bisuvm\tn\no')).toBeDefined();
    const [a, ...more] = descendants(r.body, 'w:hyperlink').filter((h) => attribute(h, 'r:id'));
    expect([text(a!), more]).toEqual(['uv', []]);
    expect(attribute(descendants(a!, 'w:rStyle')[0], 'w:val')).toBe('Lienhypertexte');
    const rel = descendants(parseXml(r.part('word/_rels/document.xml.rels')), 'Relationship').find((x) => attribute(x, 'Id') === attribute(a, 'r:id'));
    expect([attribute(rel, 'Target'), attribute(rel, 'TargetMode')]).toEqual([link.address, 'External']);
  });

  it('an address Word cannot open is printed without a link and reported', async () => {
    const bad = ['https://a.be:port/x', 'http://[bad', 'https://a.be/%zz', 'https://a.be/50%'];
    const good = ['https://a.be/%C3%A9?q=é', 'mailto:info@a.be', 'https://a.be/a b'];
    const r = await write(doc([heading(1, 'L'), ...[...bad, ...good].map((address) => para([run('voir '), run(address, { address })]))]), A);
    for (const address of [...bad, ...good]) expect(find(r, `voir ${address}`), address).toBeDefined();
    const links = descendants(parseXml(r.part('word/_rels/document.xml.rels')), 'Relationship').filter((x) => attribute(x, 'TargetMode') === 'External');
    expect(links.map((x) => attribute(x, 'Target'))).toEqual(good);
    expect(r.gaps).toEqual(bad.map((address) => ({ code: 'LINK_INVALID', article: 'a:1', detail: { address } })));
  });

  it('characters dropped from an address or the file name of a figure are reported too', async () => {
    const r = await write(doc([heading(1, 'L'), para([run('x', { address: 'https://a.be/\u0002y' })]), figure('m/p\u0003.png')]), A, { 'm/p\u0003.png': image(5, 5) });
    expect(r.part('word/_rels/document.xml.rels')).toContain('Target="https://a.be/y"');
    expect(r.gaps).toEqual([{ code: 'CONTROL_CHAR', article: 'a:1', detail: { characters: 'U+0002, U+0003' } }]);
  });

  it('text that looks like the id of a relationship is printed as written', async () => {
    const t = 'un r:id="rId7" Id="rId7"';
    const r = await write(doc([heading(1, 'L'), para(t), figure('a.png')]), A, { 'a.png': image(5, 5) });
    expect(find(r, t)).toBeDefined();
  });

  it('a link takes no id the template has', async () => {
    const taken = changed(A, { 'word/_rels/document.xml.rels': (x) => x.replace('</Relationships>', ['rIdLink1', 'rIdLink3'].map((id) =>
      `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://t.be/" TargetMode="External"/>`).join('') + '</Relationships>') });
    const r = await write(doc([heading(1, 'L'), para(['a', 'b'].map((x) => run(x, { address: `https://${x}.be/` })))]), taken);
    expect(descendants(r.body, 'w:hyperlink').map((h) => attribute(h, 'r:id')).filter(Boolean)).toEqual(['rIdLink2', 'rIdLink4']);
    expect(wordProblems(r.zip)).toEqual([]);
  });

  it('a bookmark around {{content}}, or from or to a place beside it, stays whole', async () => {
    const start = (n: number) => `<w:bookmarkStart w:id="${n}" w:name="b${n}"/>`;
    const end = (n: number) => `<w:bookmarkEnd w:id="${n}"/>`;
    const marked = changed(B, { 'word/document.xml': (x) => x.replace(/<w:p><w:pPr><w:pageBreakBefore\/><\/w:pPr>(<w:r><w:t[^>]*>\{\{content\}\}<\/w:t><\/w:r>)<\/w:p>/,
      `<w:p>${start(1)}<w:r><w:t>Avant</w:t></w:r></w:p><w:p><w:pPr><w:pageBreakBefore/></w:pPr>${end(1)}${start(2)}${start(3)}$1${end(3)}</w:p><w:p><w:r><w:t>Après</w:t></w:r>${end(2)}</w:p>`) });
    const r = await write(doc([heading(1, 'L'), para('x')]), marked);
    expect(wordProblems(r.zip)).toEqual([]);
    const flat = (el: Element): string[] => el.children.flatMap((c) =>
      (c.name === 'w:t' ? [c.text] : c.name === 'w:bookmarkStart' && attribute(c, 'w:name')!.startsWith('b') ? [attribute(c, 'w:name')!]
        : c.name === 'w:bookmarkEnd' && ['1', '2', '3'].includes(attribute(c, 'w:id')!) ? [`/b${attribute(c, 'w:id')}`] : flat(c)));
    const all = flat(r.body);
    expect(all.slice(all.indexOf('b1'))).toEqual(['b1', 'Avant', 'b2', 'b3', 'L', 'x', '/b1', '/b3', 'Après', '/b2']);
  });

  it('table: first row repeats on each page, cells keep bold, short rows are completed', async () => {
    const r = await write(doc([heading(1, 'L'), table(['A', 'B'], [[run('x', { bold: true })]]), table(['C'])]), A);
    const [t, second] = descendants(r.body, 'w:tbl');
    const rows = descendants(t!, 'w:tr');
    expect(rows.map((x) => !!child(x, 'w:trPr', 'w:tblHeader'))).toEqual([true, false]);
    expect(rows.map((x) => descendants(x, 'w:tc').length)).toEqual([2, 2]);
    expect(properties(r, 'x')).toContain('w:b');
    expect(attribute(child(t, 'w:tblPr', 'w:tblStyle'), 'w:val')).toBe('Grilledutableau');
    const widths = descendants(t!, 'w:gridCol').map((g) => Number(attribute(g, 'w:w')));
    expect(widths.reduce((a, b) => a + b)).toBeLessThanOrEqual(11906 - 1417 - 1134);
    // Word would make one table of two without a paragraph between them, and wants one after the last
    const around = r.body.children.slice(r.body.children.indexOf(t!), r.body.children.indexOf(second!) + 2).map((c) => c.name);
    expect(around).toEqual(['w:tbl', 'w:p', 'w:tbl', 'w:p']);
  });

  it('a justified template: text with a line break and table cells stand at the left, the rest as the office has it', async () => {
    const blocks = [heading(1, 'L'), para('a'), para('b\nc'), table(['d'])];
    const sides = async (t: Uint8Array) => content(await write(doc(blocks), t), 'L').slice(0, 4).map((p) => attribute(child(p.el, 'w:pPr', 'w:jc'), 'w:val'));
    expect(await sides(B)).toEqual([undefined, undefined, 'left', 'left']);
    expect(await sides(A)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('figure no wider than the text area of the template and no higher than 0,8 of it, with caption', async () => {
    const images = { 'm/wide.png': image(4000, 1000), 'm/high.png': image(100, 9000), 'm/small.png': image(96, 48) };
    const r = await write(doc([heading(1, 'L'), figure('m/wide.png', 'Coupe'), figure('m/high.png', 'photo.PNG'), figure('m/small.png')]), B, images);
    const size = descendants(r.body, 'wp:extent').map((e) => [attribute(e, 'cx'), attribute(e, 'cy')].map(Number));
    const [w, h] = [11906 - 2835 - 1134, 16838 - 1417 - 1134].map((twips) => twips * 635) as [number, number];
    expect(size[0]![0]! / w).toBeCloseTo(1, 3);
    expect(size[0]![0]! / size[0]![1]!).toBeCloseTo(4, 2);
    expect(size[1]![1]! / (0.8 * h)).toBeCloseTo(1, 3);
    expect(size[2]).toEqual([914400, 457200]); // natural size at 96 dpi
    expect(content(r, 'L').map((p) => p.text)).toEqual(['L', '', 'Coupe', '', '']);
    expect(find(r, 'Coupe').style).toBe('Bijschrift');
    expect(r.gaps).toEqual([]);
  });

  it.each([['fr', '[figure manquante\u00a0: Coupe]'], ['nl', '[afbeelding ontbreekt: Coupe]'], ['en', '[missing figure: Coupe]']])(
    'an absent figure gives a visible placeholder in %s and a gap FIGURE_MISSING', async (lang, shown) => {
      const r = await write(doc([heading(1, 'L'), figure('m/a.png', 'Coupe'), figure('m/b.png'), figure('', 'Plan')], { lang }), A);
      expect(find(r, shown)).toBeDefined();
      expect(find(r, shown.replace('Coupe', 'b.png'))).toBeDefined();
      expect(find(r, shown.replace('Coupe', 'Plan'))).toBeDefined();
      // the one without a path is already reported by buildDocument
      expect(r.gaps.map((g) => [g.code, g.article, g.detail.src])).toEqual([['FIGURE_MISSING', 'a:1', 'm/a.png'], ['FIGURE_MISSING', 'a:1', 'm/b.png']]);
    });

  it('callout uses the style SPEC Callout, else a framed paragraph; each callout is one frame', async () => {
    const blocks = [heading(1, 'L'), head('Note', { frames: [N] }), para('dans', { frames: [N] }), item('point', { frames: [N] }), head('Autre', { frames: [O] }), para('ici', { frames: [O] })];
    const frame = (p: { el: Element }) => {
      const pPr = child(p.el, 'w:pPr')!;
      return JSON.stringify([styleOf(p.el), ...['w:pBdr', 'w:ind'].map((n) => child(pPr, n)).map((x) => x && [x.attributes, x.children.map((c) => c.attributes)])]);
    };
    for (const file of [A, B]) {
      const [, ...framed] = content(await write(doc(blocks), file), 'L').slice(0, 6);
      expect(framed.map((p) => p.text)).toEqual(['Note', 'dans', '•\u00a0point', 'Autre', 'ici']);
      expect(framed.map((p) => p.style)).toEqual(Array(5).fill(file === B ? 'SPECCallout' : undefined));
      if (file === A) expect(descendants(framed[0]!.el, 'w:pBdr')[0]!.children).toHaveLength(4);
      const [a, b, c, d, e] = framed.map(frame);
      expect([b, c, e]).toEqual([a, a, d]);
      expect(d).not.toBe(a);
      expect(framed.map((p) => !!child(p.el, 'w:pPr', 'w:keepNext'))).toEqual([true, false, false, true, false]);
    }
  });

  describe('lists, quotes, code and rules', () => {
    const ind = (p: { el: Element }) => {
      const el = child(p.el, 'w:pPr', 'w:ind');
      return el && [Number(attribute(el, 'w:left')), Number(attribute(el, 'w:hanging') ?? 0)];
    };
    const numId = (p: { el: Element }) => attribute(child(p.el, 'w:pPr', 'w:numPr', 'w:numId'), 'w:val');

    it.each([['A', 360], ['B', 360], ['NEUTRAL', 284]] as const)('template %s: a bullet keeps the one of the style, deeper ones stand further, a number is typed', async (name, step) => {
      const r = await write(doc([
        heading(1, 'L'), item('un'), item('deux', { depth: 1, label: '3.' }), item('trois', { depth: 2 }), para('suite', { depth: 1 }), item('dix', { label: '10)' }),
      ]), TEMPLATES[name]);
      const [, a, b, c, d, e] = content(r, 'L');
      const style = a!.style;
      expect([a, b, c, d, e].map((p) => [p!.text, p!.style, ind(p!), numId(p!)])).toEqual([
        ['un', style, undefined, undefined], ['3.\tdeux', style, [2 * step, step], '0'], ['trois', style, [3 * step, step], undefined],
        ['suite', undefined, [step, 0], undefined], ['10)\tdix', style, [step, step], '0'],
      ]);
    });

    it('a bullet with a wide indent: what continues an item stands under its text, on each level', async () => {
      const wide = changed(A, { 'word/styles.xml': (x) => x.replace('<w:numPr><w:numId w:val="1"/></w:numPr><w:contextualSpacing/>', '<w:numPr><w:numId w:val="1"/></w:numPr><w:ind w:left="720" w:hanging="360"/><w:contextualSpacing/>') });
      const r = await write(doc([
        heading(1, 'L'), item('un'), para('suite', { depth: 1 }), item('deux', { depth: 1 }), para('suite', { depth: 2 }), item('cité', { depth: 1, frames: [Q] }), para('suite', { depth: 2, frames: [Q] }),
      ]), wide);
      const [, , a, b, c, d, e] = content(r, 'L').map((p) => ind(p)?.[0]);
      expect([a, b, c, d, e]).toEqual([720, 1080, 1080, 1440, 1440]);
    });

    it('a task has its box, a plain quote stands to the right, a rule is a line below nothing', async () => {
      const r = await write(doc([heading(1, 'L'), item('fait', { task: 'x' }), item('à faire', { task: ' ' }), para('cité', { frames: [Q] }), { kind: 'rule', ...at }]), A);
      const [, done, open, quoted, rule] = content(r, 'L');
      expect([done!.text, open!.text, quoted!.text, rule!.text]).toEqual(['☒\u00a0fait', '☐\u00a0à faire', 'cité', '']);
      expect([ind(quoted!), descendants(quoted!.el, 'w:pBdr')]).toEqual([[360, 0], []]);
      expect(child(rule!.el, 'w:pPr', 'w:pBdr')!.children.map((c) => c.name)).toEqual(['w:bottom']);
    });

    it('code keeps its lines and blanks in a monospaced font; struck text is struck, highlighted text yellow', async () => {
      const code = 'a:\n  - b  {{date}}\n\n\tc';
      const r = await write(doc([heading(1, 'L'), { kind: 'code', text: code, ...at }, para([run('non', { strike: true }), run('vu', { highlight: true }), run('gras', { highlight: true, bold: true, italic: true }), run('x()', { code: true })])]), NEUTRAL);
      const [, block] = content(r, 'L');
      expect(block!.text).toBe(code);
      const fonts = descendants(block!.el, 'w:rFonts');
      expect([fonts.length, new Set(fonts.map((f) => attribute(f, 'w:ascii')))]).toEqual([descendants(block!.el, 'w:r').length, new Set(['Courier New'])]);
      expect([properties(r, 'non'), properties(r, 'vu'), properties(r, 'gras'), properties(r, 'x()')]).toEqual([['w:strike'], ['w:highlight'], ['w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:highlight'], ['w:rFonts']]);
      expect(descendants(r.body, 'w:highlight').map((h) => attribute(h, 'w:val'))).toEqual(['yellow', 'yellow']);
    });

    it('all of a callout shares one frame: its lists, code, rule and what stands in a callout or quote in it', async () => {
      const inner: Frame = { callout: 'tip' };
      const r = await write(doc([
        heading(1, 'L'), item('avant'), head('Titre', { depth: 1, frames: [N] }), item('a', { depth: 1, frames: [N], label: '2.' }), item('b', { depth: 2, frames: [N] }),
        { kind: 'code', text: 'x\ny', depth: 2, frames: [N], ...at }, { kind: 'rule', depth: 1, frames: [N], ...at },
        head('Astuce', { depth: 1, frames: [N, inner] }), para('c', { depth: 1, frames: [N, inner] }), para('d', { depth: 1, frames: [N, Q] }),
      ]), A);
      const boxed = content(r, 'L').slice(2, 10);
      const in1 = '\u00a0'.repeat(3);
      expect(boxed.map((p) => p.text)).toEqual(['Titre', '2.\u00a0a', `${in1}•\u00a0b`, `${in1}x\n${in1}y`, '', `${in1}Astuce`, `${in1}c`, `${in1}d`]);
      expect(new Set(boxed.map((p) => JSON.stringify([ind(p), descendants(p.el, 'w:pBdr').length]))).size).toBe(1);
      expect(ind(boxed[0]!)![0]).toBeGreaterThan(360);
    });

    it('a table and a figure in a list stand in it, and stay within the text', async () => {
      const cells = table(['a'], ['b']);
      const wide = image(4000, 100);
      const at1 = async (depth: number) => {
        const r = await write(doc([heading(1, 'L'), { ...cells, depth }, figure('a.png', '', { depth })]), A, { 'a.png': wide });
        return [attribute(descendants(r.body, 'w:tblInd')[0], 'w:w'), attribute(descendants(r.body, 'w:tblW')[0], 'w:w'), attribute(descendants(r.body, 'wp:extent')[0], 'cx')].map(Number);
      };
      const [plain, inList] = [await at1(0), await at1(1)];
      expect([inList[0], plain[1]! - inList[1]!, Math.round((plain[2]! - inList[2]!) / 635)]).toEqual([360, 360, 360]);
    });

    it('a figure has the width the article gives it', async () => {
      const r = await write(doc([heading(1, 'L'), figure('a.png', '', { width: 100 })]), A, { 'a.png': image(400, 200) });
      expect(['cx', 'cy'].map((n) => Number(attribute(descendants(r.body, 'wp:extent')[0], n)) / 9525)).toEqual([100, 50]);
    });

    it('a heading in a list is a bold line; a paragraph of which nothing prints leaves none', async () => {
      const r = await write(doc([heading(1, 'L'), { kind: 'title', level: 5, runs: [run('t')], depth: 1, ...at }, para([]), para('fin')]), A);
      expect(content(r, 'L').slice(1, 3).map((p) => [p.text, p.style])).toEqual([['t', undefined], ['fin', undefined]]);
      expect(properties(r, 't')).toEqual(['w:b', 'w:bCs']);
    });
  });

  it('fonts embedded in the template are still embedded', async () => {
    const r = await write(doc([heading(1, 'L')]), NEUTRAL);
    const before = unzipSync(NEUTRAL);
    const fonts = Object.keys(before).filter((p) => p.endsWith('.odttf'));
    expect(fonts).toHaveLength(4);
    for (const f of [...fonts, 'word/fontTable.xml', 'word/_rels/fontTable.xml.rels']) {
      const attributes = (x: Uint8Array) => strFromU8(x).match(/[\w:]+="[^"]*"/g)!.sort();
      if (f.endsWith('.odttf')) expect(Buffer.from(r.zip[f]!).equals(before[f]!)).toBe(true);
      else expect(attributes(r.zip[f]!)).toEqual(attributes(before[f]!));
    }
    expect(r.part('word/settings.xml')).toContain('<w:embedTrueTypeFonts');
    expect(r.part('[Content_Types].xml')).toContain('odttf');
  });

  it('one project, two templates: same paragraph texts', async () => {
    const blocks = [heading(1, '1 Lot'), heading(5, 'cinq'), para('a'), item('b'), table(['c', 'd']), head('e', { frames: [N] }), item('f', { frames: [N] }), figure('x.png', 'g')];
    const texts = await Promise.all([B, NEUTRAL].map(async (t) => content(await write(doc(blocks), t), '1 Lot').map((p) => p.text)));
    expect(texts[0]).toEqual(texts[1]);
    const withEnd = content(await write(doc(blocks), A), '1 Lot').map((p) => p.text);
    expect(withEnd.slice(0, -1)).toEqual(texts[0]);
  });

  it('{{content}} on a new page: the first block takes the break', async () => {
    const r = await write(doc([heading(1, 'L'), para('x')]), B);
    expect(content(r, 'L').map((p) => !!child(p.el, 'w:pPr', 'w:pageBreakBefore'))).toEqual([true, false]);
    expect(paragraphs(r).some((p) => p.text.includes('{{'))).toBe(false);
    expect(child(content(await write(doc([heading(1, 'L')]), A), 'L')[0]!.el, 'w:pPr', 'w:pageBreakBefore')).toBeUndefined();
  });

  it('a .dotx gives a normal document', async () => {
    const dotx = changed(A, { '[Content_Types].xml': (x) => x.replace('document.main+xml', 'template.main+xml') });
    const types = (await write(doc([heading(1, 'L')]), dotx)).part('[Content_Types].xml');
    expect(types).toContain('wordprocessingml.document.main+xml');
    expect(types).not.toContain('template');
  });

  it.each([['fr', 'fr-BE'], ['nl', 'nl-BE'], ['en', 'en-GB']])('text in %s is marked %s, whatever the language of the template', async (lang, tag) => {
    for (const t of Object.values(TEMPLATES)) {
      const styles = parseXml((await write(doc([heading(1, 'L')], { lang }), t)).part('word/styles.xml'));
      expect(descendants(styles, 'w:lang').map((l) => attribute(l, 'w:val'))).toEqual([tag]);
    }
  });

  it('has nothing Word refuses a file for, in any template', async () => {
    const link = { address: 'https://a.be/?x=1&y={2}' };
    const d = doc([
      heading(1, '1 Lot'), heading(2, [run('m'), run('2', { script: 'sup' }), run('u', link)]), heading(7, 'sept'), heading(10, 'dix'),
      para([run('b', { bold: true, italic: true }), run('s', { script: 'sub' }), run('u', link), run('v', { address: 'http://[bad' }), run('m\tn\no')]),
      item('x'), head('Note', { frames: [N] }), para('dans', { frames: [N] }), item('point', { frames: [N] }), head('Autre', { frames: [O] }), para('ici', { frames: [O] }),
      figure('a.png', 'c'), figure('a.png'), figure('none.png', 'd'), table(['A', 'B'], [[run('u', link)]]), table(['a\nb']),
    ]);
    for (const [name, t] of Object.entries(TEMPLATES)) {
      expect(wordProblems(unzipSync(t)), name).toEqual([]);
      for (const ask of [true, false]) expect(wordProblems((await write(d, t, { 'a.png': image(9, 9) }, ask)).zip), name).toEqual([]);
    }
  });

  it('that check sees each of them', async () => {
    const { zip } = await write(doc([heading(1, 'L'), para([run('u', { address: 'https://a.be/' })]), figure('a.png'), figure('a.png'), table(['x'])]), A, { 'a.png': image(9, 9) });
    const broken = (path: string, a: string | RegExp, b: string) => {
      const before = strFromU8(zip[path]!);
      const after = before.replace(a, b);
      expect(after).not.toBe(before);
      return wordProblems({ ...zip, [path]: strToU8(after) }).join('\n');
    };
    const D = 'word/document.xml';
    const R = 'word/_rels/document.xml.rels';
    expect(wordProblems(zip)).toEqual([]);
    expect(broken(D, /(<w:bookmarkStart[^>]*>)/, '$1$1')).toMatch(/bookmark id \S+ twice\n.*bookmark name \S+ twice/);
    expect(broken(D, /<w:bookmarkEnd[^>]*>/, '')).toContain('has no end');
    expect(broken(D, /<w:bookmarkStart[^>]*>/, '')).toContain('has no start');
    expect(broken(D, /(<wp:docPr [^>]*?\bid=")[^"]*(".*?<wp:docPr [^>]*?\bid=")[^"]*"/s, '$17$27"')).toContain('docPr 7 twice');
    expect(broken(D, /r:id="rIdLink\d+"/, 'r:id="rId99"')).toContain('relationship rId99 missing');
    expect(broken(R, /(<Relationship [^>]*>)/, '$1$1')).toContain('relationship rId1 twice');
    expect(broken(R, 'styles.xml', 'style.xml')).toContain('no part style.xml');
    expect(broken(R, 'https://a.be/', 'https://a.be/%zz')).toContain('address https://a.be/%zz');
    expect(broken('[Content_Types].xml', /<Default Extension="png"[^>]*>/, '')).toContain('image1.png: no content type');
    expect(broken(D, /<w:fldChar [^>]*"end"[^>]*>/, '')).toContain('field left open');
    expect(broken(D, /<w:fldChar [^>]*"begin"[^>]*>/, '')).toContain('without its begin');
    expect(broken(D, '</w:p></w:tc>', '</w:p><w:tbl/></w:tc>')).toContain('does not end in a paragraph');
    expect(broken(D, '<w:cols w:space="708"/><w:titlePg/>', '<w:titlePg/><w:cols w:space="708"/>')).toContain('w:sectPr: ');
    expect(broken(D, /(<w:pStyle [^>]*>)(<w:pageBreakBefore\/>)/, '$2$1')).toContain('w:pPr: ');
    expect(broken(D, /(<w:tblStyle [^>]*>)(<w:tblW [^>]*>)/, '$2$1')).toContain('w:tblPr: ');
    expect(broken(D, /<w:tcPr>/, '<w:tcPr><w:vAlign w:val="top"/>')).toContain('w:tcPr: ');
    expect(broken('word/styles.xml', '<w:b/><w:bCs/>', '<w:bCs/><w:b/>')).toContain('w:rPr: ');
  });

  it('a template without lists: the bullets are added, with the same bytes each time', async () => {
    const zip = unzipSync(NEUTRAL);
    delete zip['word/numbering.xml'];
    const bare = changed(zipSync(zip), {
      'word/_rels/document.xml.rels': (x) => x.replace(/<Relationship [^>]*numbering\.xml"[^>]*>/, ''),
      '[Content_Types].xml': (x) => x.replace(/<Override [^>]*numbering\.xml"[^>]*>/, ''),
      'word/styles.xml': (x) => x.replace(/<w:numPr>.*?<\/w:numPr>/s, ''),
    });
    const d = doc([heading(1, 'L'), item('x'), para([run('a', { address: 'https://a.be' })]), figure('a.png')]);
    const [one, two] = await Promise.all([0, 1].map(() => write(d, bare, { 'a.png': image(9, 9) })));
    expect(one!.zip['word/numbering.xml']).toBeDefined();
    expect(wordProblems(one!.zip)).toEqual([]);
    for (const path of Object.keys(one!.zip)) expect(strFromU8(two!.zip[path]!), path).toBe(one!.part(path));
    expect(Buffer.from(one!.bytes).equals(two!.bytes)).toBe(true);
  });

  it('the same input gives the same bytes, and every id once', async () => {
    const d = doc([heading(1, 'L'), para([run('a', { address: 'https://a.be' })]), item('x'), figure('a.png', 'c'), figure('a.png'), heading(2, 'M')]);
    for (const t of Object.values(TEMPLATES)) {
      const [one, two] = await Promise.all([write(d, t, { 'a.png': image(9, 9) }), write(d, t, { 'a.png': image(9, 9) })]);
      expect(Buffer.from(one.bytes).equals(two.bytes)).toBe(true);
      for (const [name, id] of [['wp:docPr', 'id'], ['w:bookmarkStart', 'w:id'], ['w:bookmarkStart', 'w:name']] as const) {
        const ids = descendants(one.body, name).map((e) => attribute(e, id));
        expect(ids.length).toBeGreaterThan(0);
        expect(new Set(ids).size).toBe(ids.length);
      }
    }
  });
});

describe('contents list', () => {
  const blocks = [heading(1, '1 Lot'), heading(2, [run('1.1 m'), run('2', { script: 'sup' })]), heading(4, 'Description'), para('x'), heading(3, '1.1.1 A & B')];
  /** The field: the nested structure of its marks, and its entries. */
  const read = (r: Result) => {
    const list = paragraphs(r).filter((p) => descendants(p.el, 'w:instrText').some((i) => /PAGEREF/.test(i.text)));
    let depth = 0;
    const depths = descendants(r.body, 'w:fldChar').map((c) => {
      const type = attribute(c, 'w:fldCharType');
      depth += type === 'begin' ? 1 : type === 'end' ? -1 : 0;
      return depth;
    });
    return { list, depth, max: Math.max(...depths), codes: descendants(r.body, 'w:instrText').map((i) => i.text.trim()) };
  };

  it.each([['A', 3], ['B', 2], ['NEUTRAL', 3]] as const)('in template %s gets one entry per heading of its levels, linked to a bookmark on the heading', async (name, deepest) => {
    const r = await write(doc(blocks), TEMPLATES[name]);
    const { list, depth, max, codes } = read(r);
    expect(list.map((p) => p.text)).toEqual(['1 Lot\t1', '1.1 m2\t1', '1.1.1 A & B\t1'].slice(0, deepest));
    // entries of the older document and the text of the empty field are gone
    expect(paragraphs(r).some((p) => /Terrassements|Werk de velden/.test(p.text))).toBe(false);
    expect([depth, max]).toEqual([0, 2]); // PAGEREF inside TOC, all closed
    expect(codes.filter((c) => c.startsWith('TOC'))).toHaveLength(1);
    const ids = styleIds(r.part('word/styles.xml'));
    expect(list.map((p) => p.style)).toEqual([1, 2, 3].slice(0, deepest).map((n) => ids.get(`toc ${n}`)));
    const names = new Map(descendants(r.body, 'w:bookmarkStart').map((b) => [attribute(b, 'w:name'), text(b.parent!)]));
    for (const p of list) {
      const anchor = attribute(descendants(p.el, 'w:hyperlink')[0], 'w:anchor')!;
      expect(names.get(anchor)).toBe(p.text.replace(/\t1$/, ''));
      expect(descendants(p.el, 'w:instrText').at(-1)!.text).toBe(` PAGEREF ${anchor} \\h `);
      // the page number stands at the right: by the style or by the paragraph
      const tab = child(p.el, 'w:pPr', 'w:tabs', 'w:tab') ?? readStyles(r.part('word/styles.xml')).inherited(`toc ${list.indexOf(p) + 1}`, (s) => child(s, 'w:pPr', 'w:tabs', 'w:tab'));
      expect([attribute(tab, 'w:val'), attribute(tab, 'w:leader')]).toEqual(['right', 'dot']);
    }
    expect(r.gaps).toEqual([]);
  });

  it('keeps what stands beside the field: its title, a page break before it, text around it, a section end', async () => {
    const toc = '<w:fldSimple w:instr="TOC \\o &quot;1-1&quot;"/>';
    const place = (p: string) => changed(B, { 'word/document.xml': (x) => x.replace(/<w:p><w:fldSimple.*?<\/w:p>/s, p) });
    const near = async (p: string) => {
      const all = paragraphs(await write(doc(blocks), place(p)));
      const i = all.findIndex((x) => x.text === 'Inhoud');
      return all.slice(i + 1, all.findIndex((x, k) => k > i && x.text === '1 Lot'))
        .map((x) => [x.text, ...(child(x.el, 'w:pPr')?.children ?? []).map((c) => c.name).filter((n) => /Break|sectPr/.test(n))]);
    };
    expect(await near(`<w:p><w:pPr><w:pageBreakBefore/></w:pPr>${toc}</w:p>`)).toEqual([['1 Lot\t1', 'w:pageBreakBefore']]);
    expect(await near(`<w:p><w:r><w:t>Avant</w:t></w:r>${toc}<w:r><w:t>Après</w:t></w:r></w:p>`)).toEqual([['Avant'], ['1 Lot\t1'], ['Après']]);
    expect(await near(`<w:p><w:pPr><w:pageBreakBefore/><w:sectPr/></w:pPr>${toc}</w:p>`)).toEqual([['1 Lot\t1', 'w:pageBreakBefore'], ['', 'w:sectPr']]);
    expect(await near(`<w:p><w:pPr><w:pageBreakBefore/><w:sectPr/></w:pPr><w:r><w:t>Avant</w:t></w:r>${toc}</w:p>`)).toEqual([['Avant', 'w:pageBreakBefore'], ['1 Lot\t1'], ['', 'w:sectPr']]);
  });

  it('two lists in one paragraph: the first is filled, the other reported', async () => {
    const field = (levels: string) => `${['begin', 'separate', 'end'].map((t) => `<w:r><w:fldChar w:fldCharType="${t}"/></w:r>`).join('|').replace('|', `<w:r><w:instrText>TOC \\o "${levels}"</w:instrText></w:r>`).replace('|', '')}`;
    const two = changed(B, { 'word/document.xml': (x) => x.replace(/<w:p><w:fldSimple.*?<\/w:p>/s, `<w:p>${field('1-1')}${field('2-2')}</w:p>`) });
    const r = await write(doc(blocks), two);
    expect(read(r).list.map((p) => p.text)).toEqual(['1 Lot\t1']);
    expect(r.gaps).toEqual([{ code: 'CONTENTS_NOT_FILLED', article: '', detail: { field: 'TOC \\o "2-2"' } }]);
    expect(wordProblems(r.zip)).toEqual([]);
  });

  it('{{content}} among the old entries of a list: the text is written, the list reported', async () => {
    const inside = changed(A, { 'word/document.xml': (x) => {
      const place = /<w:p>(?:(?!<w:p>).)*content(?:(?!<\/w:p>).)*<\/w:p>/s.exec(x)![0];
      return x.replace(place, '').replace('<w:p><w:r><w:rPr><w:b/></w:rPr><w:fldChar w:fldCharType="end"/>', `${place}$&`);
    } });
    const r = await write(doc(blocks), inside);
    expect(find(r, 'Description')).toBeDefined();
    expect(r.gaps.map((g) => g.code)).toEqual(['CONTENTS_NOT_FILLED']);
    expect(wordProblems(r.zip)).toEqual([]);
  });

  it('a bookmark that starts or ends among the old entries stays whole', async () => {
    const marked = changed(A, { 'word/document.xml': (x) => x
      .replace('1.1 Terrassements</w:t></w:r>', '$&<w:bookmarkStart w:id="7" w:name="ici"/>')
      .replace(/<w:br w:type="page"\/><\/w:r>/, '$&<w:bookmarkEnd w:id="7"/>') });
    const r = await write(doc(blocks), marked);
    expect(wordProblems(r.zip)).toEqual([]);
    expect(r.part('word/document.xml')).toContain('w:name="ici"');
  });

  it('a list of figures is left to Word; one that cannot be filled is reported', async () => {
    const code = (c: string) => changed(B, { 'word/document.xml': (x) => x.replace(' TOC \\o &quot;1-2&quot; \\h ', c) });
    const figures = await write(doc(blocks), code(' TOC \\h \\c &quot;Figure&quot; '));
    expect([read(figures).list, figures.gaps]).toEqual([[], []]);
    const other = await write(doc(blocks), code(' TOC \\t &quot;Annexe;1&quot; '));
    expect([read(other).list, other.gaps]).toEqual([[], [{ code: 'CONTENTS_NOT_FILLED', article: '', detail: { field: 'TOC \\t "Annexe;1"' } }]]);
    expect(read(await write(doc(blocks), code(' TOC \\h '))).list).toHaveLength(4); // every level
  });

  it('the link to the template the office file was made from is left out, with its server path', async () => {
    const type = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
    const rels = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${type}attachedTemplate" Target="file:///\\\\serveur\\bureau\\Papier.dotm" TargetMode="External"/><Relationship Id="rId2" Type="${type}image" Target="media/x.png"/></Relationships>`;
    const zip = unzipSync(changed(A, { 'word/settings.xml': (x) => x.replace(/(<w:settings[^>]*>)/, `$1<w:attachedTemplate xmlns:r="${type.slice(0, -1)}" r:id="rId1"/>`) }));
    zip['word/_rels/settings.xml.rels'] = strToU8(rels);
    const linked = zipSync(zip);
    expect(checkTemplate(linked).filter((i) => i.blocking)).toEqual([]);
    for (const ask of [true, false]) {
      const r = await write(doc(blocks), linked, {}, ask);
      expect(r.part('word/settings.xml')).not.toContain('attachedTemplate');
      expect(r.part('word/_rels/settings.xml.rels')).toBe(rels.replace(/<Relationship Id="rId1".*?\/>/, ''));
      for (const [path, bytes] of Object.entries(r.zip)) expect(strFromU8(bytes, true), path).not.toContain('serveur');
      expect(child(parseXml(r.part('word/settings.xml')), 'w:settings')!.children.length).toBeGreaterThan(0);
    }
  });

  it('askUpdate makes Word ask to update, in the place the settings keep for it', async () => {
    const order = async (t: Uint8Array, ask: boolean) => child(parseXml((await write(doc(blocks), t, {}, ask)).part('word/settings.xml')), 'w:settings')!.children.map((c) => c.name);
    const asked = await order(A, true);
    expect(asked.indexOf('w:updateFields')).toBe(asked.indexOf('w:compat') - 1);
    expect(await order(A, false)).not.toContain('w:updateFields');
    // a template that asks would stop the making of a PDF
    const asks = changed(A, { 'word/settings.xml': (x) => x.replace('<w:compat>', '<w:updateFields w:val="true"/><w:compat>') });
    expect(await order(asks, false)).not.toContain('w:updateFields');
    expect((await order(asks, true)).filter((n) => n === 'w:updateFields')).toHaveLength(1);
    // nothing to update without a list
    const none = changed(B, { 'word/document.xml': (x) => x.replace(/<w:fldSimple.*?<\/w:fldSimple>/s, '') });
    expect(await order(none, true)).not.toContain('w:updateFields');
  });
});

describe('reading XML', () => {
  it('knows where an element stands, empty or not', () => {
    const xml = '<?xml version="1.0"?><a x="1>2"><b/><!-- <c/> --><b y=\'q\'>t&amp;<c/></b></a>';
    const [first, second] = descendants(parseXml(xml), 'b') as [Element, Element];
    expect([xml.slice(first.start, first.end), xml.slice(second.innerStart, second.innerEnd), second.text]).toEqual(['<b/>', 't&amp;<c/>', 't&']);
    expect([attribute(second, 'y'), attribute(second.parent!, 'x')]).toEqual(['q', '1>2']);
    expect(edited(xml, [{ start: first.start, end: first.end, text: '1' }, { start: second.innerStart, end: second.innerEnd, text: '2' }])).toBe('<?xml version="1.0"?><a x="1>2">1<!-- <c/> --><b y=\'q\'>2</b></a>');
  });
});
