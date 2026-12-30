// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Quantity files, their check against the outline and the articles, and what a project says of its measurements.
import { describe, expect, it } from 'vitest';
import { parseDoc } from 'openspecs-core/model/doc';
import { codesWith } from 'openspecs-core/office';
import { projectChecks } from '../src/checks.ts';
import { indexArticles } from '../src/index-articles.ts';
import { parseOutline } from '../src/outline.ts';
import { checkQuantities, latestFiles, latestQuantities, QuantityFileError, readQuantityFile, whyExcluded, type QtyLine } from '../src/quantities.ts';

const HEADER = 'article_id,line,label,quantity,unit,measure,source,element_ref,date\n';
const OUTLINE = parseOutline(`spec_format: '1.0'
code: DEMO
languages: [fr, nl]
lots:
- key: lot-01
  title: {fr: Toitures}
  article: demo:0
  children:
  - title: {fr: Toitures plates}
    children:
    - article: demo:1
`);
const md = (id: string, lang: string, ...body: string[]): string => `---\nspec_format: '1.0'\nid: ${id}\ntitle: T\nlang: ${lang}\nmain_lang: fr\n---\n\n${body.join('\n\n')}\n`;
const measures = (...items: string[]): string => `## Mesurage {#measure}\n\n${items.map((x) => `- {measure#${x}}`).join('\n')}`;
const line = (fields: Partial<QtyLine> = {}): QtyLine => ({ articleId: 'demo:1', line: 1, label: '', quantity: 1, unit: 'm2', measure: null, source: 's', elementRef: '', date: '', ...fields });

/** A project with this body for `demo:1`, by language, and for the level 1 text. */
function project({ fr, nl, top = 'Texte.' }: { fr: string; nl?: string; top?: string }) {
  const files = [
    { rel: 'lot-01/0.fr.md', text: md('demo:0', 'fr', top) }, { rel: 'lot-01/1.fr.md', text: md('demo:1', 'fr', fr) },
    ...(nl === undefined ? [] : [{ rel: 'lot-01/1.nl.md', text: md('demo:1', 'nl', nl) }]),
  ];
  const index = indexArticles(files);
  const read = (rel: string) => files.find((f) => f.rel === rel)?.text ?? null;
  return {
    checks: (...lines: QtyLine[]) => projectChecks(OUTLINE, index, read, lines),
    quantities: (lines: QtyLine[], codes = codesWith({}, {})) => checkQuantities(OUTLINE, index, read, lines, codes),
  };
}
const codes = (issues: { code: string }[]): string[] => issues.map((i) => i.code);

describe('readQuantityFile', () => {
  it('reads either delimiter, quotes, a decimal comma, a byte order mark and blank lines', () => {
    expect(readQuantityFile('a.csv', `\uFEFF${HEADER.trim().replaceAll(',', ';')}\r\nx:1;1;"A; ""b""";"1,5";m2;;s;e;d\r\n\r\n`)).toEqual([
      { articleId: 'x:1', line: 1, label: 'A; "b"', quantity: 1.5, unit: 'm2', measure: null, source: 's', elementRef: 'e', date: 'd' },
    ]);
  });
  it('takes a quote within a cell as text', () => {
    const [a, b] = readQuantityFile('a.csv', `${HEADER}x:1,1,Tuyau 3",2,lm,m1,s,e,d\nx:1,2,"a\nb",3,lm,,s,e,d\n`);
    expect([a!.label, a!.quantity, a!.measure, b!.label, b!.quantity]).toEqual(['Tuyau 3"', 2, 'm1', 'a\nb', 3]);
  });
  it.each([
    ['another header', HEADER.replace('measure', 'what'), 'c.csv: header must be article_id,'],
    ['no header', '', 'c.csv: header must be'],
    ['no number', `${HEADER}x:1,1,B,1,m2,,s,e,d\nx:1,1,B,abc,m2,,s,e,d\n`, 'c.csv:3: bad quantity or line number'],
    ['no finite number', `${HEADER}x:1,1,B,1e999,m2,,s,e,d\n`, 'c.csv:2: bad'],
    ['no line number', `${HEADER}x:1,a,B,1,m2,,s,e,d\n`, 'c.csv:2: bad'],
    ['a row with too many cells', `${HEADER}x:1,1,B,12,5,m2,,s,e,d\n`, 'c.csv:2: more cells than the header'],
    ['a row that is cut short', `${HEADER}x:1,1\n`, 'c.csv:2: bad'],
  ])('refuses %s', (_what, text, message) => {
    expect(() => readQuantityFile('c.csv', text)).toThrow(QuantityFileError);
    expect(() => readQuantityFile('c.csv', text)).toThrow(message);
  });
});

it('readQuantityFile takes empty cells behind the last column', () => {
  expect(readQuantityFile('c.csv', `${HEADER.trim()},,\nx:1,1,B,1,m2,,s,e,d,, \n`)).toHaveLength(1);
});

describe('the files that count', () => {
  it('the latest of each source, as its name says; another name is told', () => {
    const { names, issues } = latestFiles(['2026-01-01_a.csv', '2026-02-01_A.CSV', '2026-02-01_b_2.csv', 'export.csv', '2026-13-01_c.csv', '2026-1-1_d.csv', '2026-02-01.csv', 'notes.txt', '._2026-01-01_a.csv']);
    expect(names).toEqual(['2026-02-01_A.CSV', '2026-02-01_b_2.csv']);
    expect(issues.map((i) => [i.code, i.level, i.file])).toEqual(['export.csv', '2026-13-01_c.csv', '2026-1-1_d.csv', '2026-02-01.csv'].map((n) => ['W-QTY-FILE', 'warning', `quantities/${n}`]));
    expect(issues[0]!.message).toBe('export.csv: the name is not <YYYY-MM-DD>_<source>.csv; its lines do not count');
  });
  it('a file replaces the older one whole, also when it holds nothing', () => {
    const file = (name: string, ...labels: string[]) => ({ name, lines: labels.map((label) => line({ label, source: 'x' })) });
    const files = [file('2026-02-01_a.csv', 'new'), file('2026-01-01_a.csv', 'old', 'old 2'), file('2026-01-01_c.csv', 'gone'), file('2026-03-01_c.csv'), file('x.csv', 'no')];
    expect(latestQuantities(files).lines.map((l) => l.label)).toEqual(['new']);
    expect(latestQuantities(files).issues.map((i) => i.code)).toEqual(['W-QTY-FILE']);
  });

  const of = (name: string, ...sources: string[]) => ({ name, lines: sources.map((source, i) => line({ line: i + 1, source })) });
  const clash = (...files: ReturnType<typeof of>[]) => latestQuantities(files).issues.map((i) => [i.code, i.level, i.source, i.files]);
  it('two that hold lines of one source are an error, and their lines are marked', () => {
    const [a, b, c] = [of('2026-12-01_exemple.csv', 'manual', 'other'), of('2026-12-15_manual.csv', ' Manual'), of('2026-12-15_model.csv', 'model')];
    const { lines, issues } = latestQuantities([a, b, c]);
    expect(issues).toEqual([{
      code: 'E-QTY-SOURCE', level: 'error', source: 'manual', files: [a.name, b.name], file: 'quantities/2026-12-01_exemple.csv',
      message: "2026-12-01_exemple.csv and 2026-12-15_manual.csv both hold lines of the source 'manual': they would count twice; one of the two has to go",
    }]);
    expect(lines.map((l) => l.twice ?? false)).toEqual([true, true, true, false]);
    // an older file of the same name does not count
    expect(clash(of('2026-11-01_manual.csv', 'manual'), b)).toEqual([]);
  });
  it('a cell without a source takes that of the file', () => {
    const { lines } = latestQuantities([of('2026-12-01_manual.csv', '')]);
    expect(lines[0]!.source).toBe('manual');
    expect(clash(of('2026-12-01_manual.csv', ''), of('2026-12-01_x.csv', 'manual'))).toHaveLength(1);
    expect(clash(of('2026-12-01_manual.csv', ''), of('2026-12-01_x.csv', ''))).toEqual([]);
  });
  it.each(['x (1)', 'x(2)', 'x - Copie', 'x - Copie (2)', 'x - Copy', 'x - Kopie', 'x copy 2', 'x copie', "x (Marie's conflicted copy 2026-12-30)", 'x (Copie en conflit de Marie 2026-12-30)', 'X - copie (1)'])(
    'a copy by its name: %s', (name) => {
      expect(clash(of('2026-12-01_x.csv', ''), of(`2026-12-02_${name}.csv`, ''))).toEqual([['E-QTY-SOURCE', 'error', 'x', ['2026-12-01_x.csv', `2026-12-02_${name}.csv`]]]);
      expect(clash(of('2026-12-01_x.csv', 'x'), of(`2026-12-02_${name}.csv`, 'x'))).toHaveLength(1); // told once
      expect(clash(of(`2026-12-02_${name}.csv`, ''))).toEqual([]); // the only one
      expect(clash(of('2026-12-01_x.csv', ''), of(`2026-12-02_${name}.csv`))).toEqual([]); // without lines
    });
  it('another name is no copy', () => {
    expect(clash(of('2026-12-01_x.csv', ''), of('2026-12-01_x-v2.csv', ''), of('2026-12-01_xerox copy shop.csv', ''), of('2026-12-01_zone (1).csv', ''), of('2026-12-01_zone (2).csv', ''))).toEqual([]);
  });
});

describe('checkQuantities', () => {
  const two = project({ fr: measures('m1: A | unit=m2 | nature=QF', 'm2: B | unit=m3 | nature=QF | when=v2') });

  it('a line for an article that is not in the project, or for a level 1 text', () => {
    const found = two.quantities([line({ articleId: 'demo:9', line: 3 }), line({ articleId: 'demo:0' }), line({ measure: 'm1' })]);
    expect(found.map(({ code, level, article, file }) => [code, level, article, file])).toEqual([
      ['E-QTY-ORPHAN', 'error', 'demo:9', '_project.yaml'], ['E-PROJECT-LEVEL1', 'error', 'demo:0', '_project.yaml'],
    ]);
    expect(found[0]!.message).toBe("quantity line (s line 3) refers to 'demo:9', not in the project");
    expect(found[0]!.quantity!.line).toBe(3);
    expect(found[1]!.lot).toBe('lot-01');
  });

  it('a line that does not say for which measurement it is, or names one that is not there', () => {
    const found = two.quantities([line(), line({ measure: 'zz' }), line({ measure: 'v2', unit: 'm3' })]);
    expect(codes(found)).toEqual(['E-QTY-WHEN', 'E-QTY-WHEN']);
    expect(found[0]).toMatchObject({ article: 'demo:1', file: 'lot-01/1.fr.md', message: "demo:1: quantity line (s line 1) has no 'measure' but the article has 2 measurements" });
    expect(found[1]!.message).toContain("names 'zz'");
  });

  it('a line in another unit, compared by key: an alias is the same unit, a sum to justify is in euro', () => {
    const wrong = (measure: string, unit: string, aliases = {}) =>
      project({ fr: measures(measure) }).quantities([line({ unit })], codesWith(aliases, {})).map((i) => `${i.code} ${i.measures![0]!.id}`);
    expect(wrong('m1: a | unit=pc | nature=FH', 'st')).toEqual([]);
    expect(wrong('m1: a | unit=st | nature=QF', 'P')).toEqual([]);
    expect(wrong('m1: a | unit=m² | nature=QF', 'm3')).toEqual(['E-QTY-UNIT m1']);
    expect(wrong('m1: a | unit=m2 | nature=TVS', 'EUR')).toEqual([]);
    expect(wrong('m1: a | unit=m2 | nature=TVS', 'm2')).toEqual(['E-QTY-UNIT m1']);
    expect(wrong('m1: a | nature=QF', '')).toEqual([]);
    expect(wrong('m1: a | nature=QF', 'm2')).toEqual(['E-QTY-UNIT m1']);
    expect(wrong('m1: a | unit=mc | nature=QF', 'm2', { mc: 'm2' })).toEqual([]);
  });

  it('a measured article without a line, except for memory and a lump sum', () => {
    const missing = (fr: string) => codes(project({ fr }).quantities([]));
    expect(missing(measures('m1: a | unit=m2 | nature=QF'))).toEqual(['W-QTY-MISSING']);
    expect(missing(measures('m1: a | unit=EUR | nature=QF'))).toEqual(['W-QTY-MISSING']);
    expect(missing(measures('m1: a | unit=m2 | nature=PG'))).toEqual(['W-QTY-MISSING']);
    expect(missing(measures('m1: a | unit=EUR | nature=GP'))).toEqual([]);
    expect(missing(measures('m1: | nature=PM'))).toEqual([]);
    expect(missing(measures('m1: a | unit=m2 | nature=XX'))).toEqual([]); // E-NATURE says it
    expect(missing('Texte.')).toEqual([]);
    expect(codes(project({ fr: 'Texte.', top: measures('m1: a | unit=m2 | nature=QF') }).quantities([]))).toEqual([]); // of level 1
  });

  it('a line for memory is left out, whatever its unit', () => {
    const [found, ...more] = project({ fr: measures('m1: | nature=PM') }).quantities([line({ unit: 'm2' })]);
    expect(found).toMatchObject({ code: 'I-QTY-UNSELECTED', article: 'demo:1', message: "demo:1: quantity line (s line 1) is for 'm1', which is for memory (PM)" });
    expect(more).toEqual([]);
  });

  it('leaves out an article that cannot be read', () => {
    expect(project({ fr: `:::variant#v1\n\n${measures('m1: a | unit=m2')}` }).quantities([line({ unit: 'm3' })])).toEqual([]);
  });
});

describe('projectChecks', () => {
  it('a measurement in a level 1 text', () => {
    const found = project({ fr: 'Texte.', top: measures('m1: Net | unit=m2') }).checks();
    expect(found.map((i) => [i.code, i.article, i.file, i.lot])).toEqual([['E-PROJECT-LEVEL1', 'demo:0', 'lot-01/0.fr.md', 'lot-01']]);
    // in two languages: once, for the main one that has it
    const files = ['nl', 'fr'].map((lang) => ({ rel: `lot-01/0.${lang}.md`, text: md('demo:0', lang, measures('m1: Net | unit=m2')) }));
    const both = (texts: typeof files) => projectChecks(OUTLINE, indexArticles(texts), (rel) => texts.find((f) => f.rel === rel)?.text ?? null, []).map((i) => i.file);
    expect(both(files)).toEqual(['lot-01/0.fr.md']);
    expect(both([files[0]!, { ...files[1]!, text: md('demo:0', 'fr', 'Texte.') }])).toEqual(['lot-01/0.nl.md']);
    expect(project({ fr: 'Texte.', top: '## Mesurage {#measure}\n\nSelon le code.' }).checks()).toEqual([]);
  });

  it('several measurements to which the selections lead, until one is selected', () => {
    const fr = `{choice#c1 multi sel=o1,o2: o1=A | o2=B}\n\n${measures('m1: a | unit=m2 | nature=QF | when=o1', 'm2: b | unit=m3 | nature=QF | when=o2')}`;
    const [found, ...more] = project({ fr }).checks(line({ measure: 'm1' }));
    expect(found).toMatchObject({ code: 'E-MEASURE', file: 'lot-01/1.fr.md', measures: [{ id: 'm1' }, { id: 'm2' }] });
    expect(more).toEqual([]);
    expect(project({ fr: fr.replace('#m1:', '#m1 sel:') }).checks(line({ measure: 'm1' }))).toEqual([]);
  });

  it('several measurements of which nothing says which counts: the first does, with a warning', () => {
    const fr = (more = '') => measures('m1: a | unit=m2 | nature=QF', `m2${more}: b | unit=m3 | nature=QF`);
    const open = (body: string) => project({ fr: body }).checks(line({ measure: 'm1' })).map((i) => [i.code, i.level, i.file]);
    expect(open(fr())).toEqual([['W-MEASURE-OPEN', 'warning', 'lot-01/1.fr.md']]);
    expect(project({ fr: fr() }).checks(line({ measure: 'm1' }))[0]).toMatchObject({ measures: [{ id: 'm1' }, { id: 'm2' }] });
    expect(open(fr(' sel'))).toEqual([]);
    expect(open(measures('m1: a | unit=m2 | nature=QF', 'm2 default: b | unit=m2 | nature=QF'))).toEqual([]);
    expect(open(measures('m1: a | unit=m2 | nature=QF'))).toEqual([]);
  });

  it('languages that lead to different measurements', () => {
    const check = (fr: string, nl: string) => project({ fr, nl }).checks(line({ unit: 'st' })).filter((i) => i.code === 'E-MEASURE-LANG').map((i) => i.message);
    const fr = measures('m1: a | unit=pc | nature=FH');
    expect(check(fr, measures('m1: b | unit=st | nature=QF'))).toEqual([]);
    expect(check(fr, measures('m1: b | unit=m2 | nature=QF'))).toEqual(['demo:1: the languages lead to different measurements in use (fr: m1 st QF; nl: m1 m2 QF)']);
    expect(check(fr, 'Niets.')).toEqual(['demo:1: the languages lead to different measurements in use (fr: m1 st QF; nl: none)']);
  });

  it('notation in the title of a rubric, with its line; in a heading within a rubric it is allowed', () => {
    const check = (fr: string) => project({ fr }).checks().map((i) => [i.code, i.file, i.line]);
    expect(check('## Dalle {fill#f1: ep} {#x-dalle}\n\nTexte.')).toEqual([['E-RUBRIC', 'lot-01/1.fr.md', 9]]);
    expect(check('## Dalle {#x-dalle}\n\n#### Selon {fill#f1: ep}\n\nTexte.')).toEqual([]);
  });
});

describe('whyExcluded', () => {
  const VARIANTS = '## M {#materials}\n\n:::variant#v1 label="A"\n\nA {choice#c1: o1=a* | o2=b}.\n\n:::\n\n:::variant#v3 label="B" sel\n\nB {choice#c2: o3=c* | o4=d}.\n\n:::\n';
  const why = (items: string[], measure: string | null, unit = 'm2') => {
    const found = whyExcluded(parseDoc(`${VARIANTS}\n${measures(...items)}\n`), { measure, unit });
    return found && `${found.code} ${found.why}`;
  };
  const A = 'm1: A | unit=m2 | nature=QF';

  it('with one measurement: what is selected or default counts', () => {
    expect([null, 'm1', 'v3', 'o3'].map((ref) => why([A], ref))).toEqual([null, null, null, null]);
    expect(why([A], 'v1')).toBe("I-QTY-UNSELECTED is for 'v1', which is not selected");
    expect(why([A], 'o1')).toBe("I-QTY-UNSELECTED is for 'o1', which is not selected"); // its variant does not print
    expect(why([A], 'zz')).toBe("E-QTY-WHEN names 'zz', which is no measurement, variant or option of the article");
    expect(why([A], null, 'm3')).toBe("E-QTY-UNIT has unit 'm3', measurement 'm1' has 'm2'");
  });

  it('with several: only what leads to the one in use', () => {
    const refs: [string | null, string][] = [['m1', 'm2'], ['m2', 'm3'], ['v3', 'm3'], ['v1', 'm2'], [null, 'm3']];
    const said = (...items: string[]) => refs.map(([ref, unit]) => why(items, ref, unit)?.split(' ')[0] ?? null);
    const B = (sel = '') => `m2${sel}: B | unit=m3 | nature=QP | when=v3`;
    expect(said(A, B())).toEqual(['I-QTY-UNSELECTED', null, null, 'I-QTY-UNSELECTED', 'E-QTY-WHEN']);
    expect(said(A, B(' sel'))).toEqual(['I-QTY-UNSELECTED', null, null, 'I-QTY-UNSELECTED', null]);
    expect(said(A.replace('m1', 'm1 sel'), B())).toEqual([null, 'I-QTY-UNSELECTED', 'I-QTY-UNSELECTED', 'I-QTY-UNSELECTED', 'E-QTY-UNIT']);
  });

  it('says nothing when no measurement is in use', () => expect(why([], 'zz')).toBeNull());
});
