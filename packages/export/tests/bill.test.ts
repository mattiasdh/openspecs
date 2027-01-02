// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The bill of quantities of a project, and its e-Procurement layout.
import { indexArticles, parseOutline, readQuantityFile, type QtyLine } from 'openspecs-project';
import { codesWith, type Codes } from 'openspecs-core/office';
import { describe, expect, it } from 'vitest';
import { billOfQuantities } from '../src/bill.ts';
import { EPROCUREMENT_HEADER, eprocurementRows, eprocurementXlsx } from '../src/export/eprocurement.ts';
import { CellTooLong } from '../src/export/xlsx.ts';
import { OpenMarkError } from '../src/render/article.ts';
import { cellsOf } from './sheet.ts';

const M = '- {measure#m1: Surface nette | unit=m2 | nature=QF} ^b19';
const ARTICLE = `---
spec_format: '1.0'
id: demo:1
title: Béton de pente
lang: fr
main_lang: fr
base_code: 26.41
---

## Matériaux {#materials}

Des granulats {choice#c1 sel=o3: o1=d'argile* | o2=de chanvre | o3+=de liège}. ^b2

:::variant#v1 label="Argile" default

Classe {choice#c2: o1=LAC 2* | o2=LAC 4}. ^b5

:::

:::variant#v2 label="Chanvre"

Chanvre. ^b6

:::

:::variant#v3+ label="Liège" sel

Liège. ^b17

:::

### Prescriptions {#materials.extra}

- {prop#p3: Conductivité | op=<= | value=0.25 | unit=W/(m.K) | std=EN 12667} ^b10
- {prop#p4 sel=o2: Réaction au feu | o1=A1* | o2=B<sub>fl</sub>-s1} ^b11

## Mesurage {#measure}

${M}
`;
type Edit = (text: string) => string;
type Quantity = [quantity: number, unit: string, measure?: string];
interface Project { edit?: Edit; nl?: Edit; langs?: string; quantities?: Quantity[]; outline?: string; codes?: Codes }

const OUTLINE = `spec_format: '1.0'
code: P1
languages: [LANGS]
lots:
- key: lot-01
  title: {fr: Gros œuvre, nl: Ruwbouw}
  children:
  - title: {fr: Toitures, nl: Daken}
    children:
    - article: demo:1
`;
const quantity = ([q, unit, measure]: Quantity, i: number): QtyLine =>
  ({ articleId: 'demo:1', line: i + 1, label: '', quantity: q, unit, measure: measure ?? null, source: 'manual', elementRef: '', date: '', post: null, postLabel: '' });

function bill({ edit = (t) => t, nl, langs = 'fr', quantities = [[1, 'm2']], outline = OUTLINE, codes }: Project = {}) {
  const text = edit(ARTICLE);
  const files = [{ rel: 'lot-01/1.fr.md', text }, ...(nl ? [{ rel: 'lot-01/1.nl.md', text: nl(text.replace('\nlang: fr', '\nlang: nl')) }] : [])];
  const out = billOfQuantities(parseOutline(outline.replace('LANGS', langs)), indexArticles(files), (rel) => files.find((f) => f.rel === rel)?.text ?? null, quantities.map(quantity), codes);
  return { ...out, article: out.rows[2]!, codes: out.issues.map((i) => i.code), cells: eprocurementRows(out, 'fr') };
}
const measured = (nature: string, unit = 'm2'): Edit => (t) => t.replace('unit=m2 | nature=QF', `unit=${unit} | nature=${nature}`);
const instead = (...lines: string[]): Edit => (t) => t.replace(M, lines.map((l, i) => `- {measure#${l}} ^b${19 + i}`).join('\n'));

describe('e-Procurement', () => {
  it('has 11 columns and a row for each lot, section and article', () => {
    const { cells } = bill({ langs: 'fr, nl', nl: (t) => t.replace('Béton de pente', 'Hellingsbeton'), quantities: [[10, 'm2']] });
    const more = 'Conductivité ≤ 0,25 W/(m.K) (EN 12667); Réaction au feu Bfl-s1; de liège';
    expect(cells).toEqual([
      ['Article', 'Référence', 'Récapitulatif NL', 'Descriptif NL', 'Récapitulatif FR', 'Descriptif FR', 'TVA', 'Nature', 'Unité', 'Quantité', 'Prix unitaire'],
      ['1', null, 'Ruwbouw', null, 'Gros œuvre', null, null, null, null, null, null],
      ['1.1', null, 'Daken', null, 'Toitures', null, null, null, null, null, null],
      ['1.1.1', '26.41', 'Hellingsbeton', `Hellingsbeton; ${more}`, 'Béton de pente', `Béton de pente; ${more}`, null, 'QF', 'm²', 10, null],
    ]);
    expect(cells[0]).toEqual(EPROCUREMENT_HEADER);
  });
  it('reads no nested value as text', () => {
    const { cells, issues } = bill({ edit: (t) => t.replace('base_code: 26.41', 'base_code: {a: b}\nx-a: [{b: c}]\nproject: {code: P1}') });
    expect(cells[3]![1]).toBeNull();
    expect(cells[3]![4]).toBe('Béton de pente');
    expect(issues).toEqual([]);
  });
  it('PM has dashes', () => {
    const { cells, issues } = bill({ edit: measured('PM'), quantities: [] });
    expect(cells[3]!.slice(7)).toEqual(['PM', '-', '-', '-']);
    expect(issues).toEqual([]);
  });
  it.each(['EUR', 'm2', ''])('a sum to justify is in euro at a unit price of 1, with unit « %s »', (unit) => {
    const { cells, issues } = bill({ edit: (t) => t.replace('unit=m2 | nature=QF', `${unit && `unit=${unit} | `}nature=SAJ`), quantities: [[1500, 'EUR']] });
    expect(cells[3]!.slice(7)).toEqual(['SAJ', 'EUR', 1500, 1]);
    expect(issues).toEqual([]);
  });
  it('codes of natures and units follow the language', () => {
    const { rows } = bill({ edit: measured('QP', 'lm'), quantities: [[2, 'lm']] });
    expect(eprocurementRows({ rows }, 'nl')[3]!.slice(7, 9)).toEqual(['VH', 'lm']);
    expect(eprocurementRows({ rows }, 'fr')[3]!.slice(7, 9)).toEqual(['QP', 'mc']);
  });
  it('the file holds those cells: a code or title that looks like a number or a formula is text', () => {
    const outline = OUTLINE.replace('title: {fr: Gros œuvre, nl: Ruwbouw}', "code: '1.10'\n  title: {fr: '=SUM(A1:A9)', nl: '+5 %'}");
    const { rows, issues } = bill({ outline, edit: (t) => t.replace('base_code: 26.41', "base_code: '26.10'"), quantities: [[0.5, 'm2']] });
    expect(issues).toEqual([]);
    const cells = cellsOf(eprocurementXlsx({ rows }, 'fr'));
    expect([cells.A2, cells.C2, cells.E2, cells.B4, cells.J4]).toEqual(['1.10', '+5 %', '=SUM(A1:A9)', '26.10', 0.5]);
  });
});

it('a text that no cell holds: the error says of which article', () => {
  const { rows } = bill({ edit: (t) => t.replace('value=0.25', `value=${'x'.repeat(40_000)}`) });
  let error: unknown;
  try {
    eprocurementXlsx({ rows }, 'fr');
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(RangeError);
  expect(error).toBeInstanceOf(CellTooLong);
  expect(error).toMatchObject({ cell: 'F4', article: 'demo:1', message: expect.stringMatching(/^1\.1\.1 demo:1: cell F4: a text of 40\d+ characters; a cell holds 32767$/) });
  expect(() => eprocurementXlsx({ rows: [{ ...rows[0]!, title: { fr: 'x'.repeat(40_000) } }] }, 'fr')).toThrow(/^1: cell E2: /);
});

describe('titles and descriptions', () => {
  it('one line of plain text', () => {
    const { article } = bill({ edit: (t) => t.replace('title: Béton de pente', 'title: "**Béton** ==de==\\n\\fpente \\u0085(SKG\\\\*)"') });
    expect(article.title.fr).toBe('Béton de pente (SKG*)');
    expect(article.description.fr).toMatch(/^Béton de pente \(SKG\*\); Conductivité/);
  });
  it('an article without decisions is described by its title', () => {
    expect(bill({ edit: (t) => t.replace(/\{(?:prop|choice)#[^}]*\}/g, 'x') }).article.description).toEqual({ fr: 'Béton de pente' });
  });
  it('a language of the project that is missing, of an article or a title, is told', () => {
    const { article, issues } = bill({ langs: 'fr, nl', outline: OUTLINE.replace(', nl: Daken', '') });
    expect(Object.keys(article.title)).toEqual(['fr']);
    expect(issues).toEqual([
      { code: 'W-LANG-MISSING', level: 'warning', message: 'node 1.1: no nl title', file: '_project.yaml', lang: 'nl', lot: 'lot-01', node: '1.1' },
      { code: 'W-LANG-MISSING', level: 'warning', message: 'demo:1: no nl file', article: 'demo:1', file: 'lot-01/1.fr.md', lang: 'nl' },
    ]);
  });
  it('a third language of the project is in the rows too', () => {
    const { rows, issues } = bill({ langs: 'fr, en', outline: OUTLINE.replace('nl: Ruwbouw', 'en: Structure') });
    expect(rows[0]!.title).toEqual({ fr: 'Gros œuvre', en: 'Structure' });
    expect(issues.map((i) => i.message)).toEqual(['node 1.1: no en title', 'demo:1: no en file']);
  });
  it('what is undecided prints « … » and is told', () => {
    const { article, issues } = bill({ edit: (t) => t.replace(' | value=0.25', '').replace('LAC 2*', 'LAC 2') });
    expect(article.description.fr).toContain('Conductivité ≤ … W/(m.K)');
    // c2 stands in a variant that is not selected
    expect(issues).toMatchObject([{ code: 'W-PROP-UNFILLED', message: "demo:1 (fr): undecided, printed as '…': p3", ids: ['p3'], lang: 'fr' }]);
  });
  it('holds what the specification prints: nothing of another variant, a dropped part or a rubric that does not print', () => {
    const more = (part: string): Edit => (t) => t.replace('### Prescriptions', `${part}\n\n### Prescriptions`);
    const text = (edit: Edit) => bill({ edit }).article.description.fr;
    const prop = '- {prop#p9: Teinte | value=rouge} ^b50';
    expect(text(more(`:::optional#x1 keep\n\n${prop}\n\n:::`))).toContain('; Teinte rouge');
    expect(text(more(`:::optional#x1\n\n${prop}\n\n:::`))).toContain('; Teinte rouge');
    expect(text(more(`:::optional#x1 drop\n\n${prop}\n\n:::`))).not.toContain('Teinte');
    expect(text((t) => `${t}\n## Aide {#help .noprint}\n\n${prop}\n`)).not.toContain('Teinte');
    expect(text((t) => t)).not.toContain('LAC');
    expect(text((t) => t.replace(' sel\n\nLiège', '\n\nLiège'))).toContain('; LAC 2');
  });
  it('a group of variants without a choice is told; the default of another group is one', () => {
    const group = (mark: string): Edit => (t) => t.replace('### Prescriptions', `Entre. ^b40\n\n:::variant#v4 label="Collé"${mark}\n\nA. ^b41\n\n:::\n\n:::variant#v5 label="Fixé"\n\nB. ^b42\n\n:::\n\n### Prescriptions`);
    expect(bill({ edit: group(' default') }).codes).toEqual(['W-UNCONFIRMED']);
    expect(bill({ edit: group(' default') }).issues).toMatchObject([{ message: 'demo:1: printed as proposed, confirmed by nobody: variant v4', article: 'demo:1', unconfirmed: { variant: 'v4' } }]);
    expect(bill({ edit: group('') }).issues).toMatchObject([{ code: 'W-VARIANT-UNSELECTED', message: 'demo:1: no variant selected and no default among v4, v5', ids: ['v4', 'v5'] }]);
  });
  it('what nobody confirmed is told of every language, and of a measurement whose rubric does not print', () => {
    const told = (p: Project) => bill(p).issues.filter((i) => i.code === 'W-UNCONFIRMED').map((i) => i.unconfirmed);
    const other: Edit = (t) => t.replace('{choice#c1 sel=o3:', '{choice#c1:');
    expect(told({ nl: (t) => t })).toEqual([]);
    expect(told({ nl: other })).toEqual([{ choice: 'c1' }]);
    expect(told({ nl: other, edit: other })).toEqual([{ choice: 'c1' }]);
    const two = '- {measure#m1: A | unit=m2 | nature=QF | default}\n- {measure#m2: B | unit=m3 | nature=QF}';
    expect(told({ edit: (t) => `${t.slice(0, t.indexOf('## Mesurage'))}## Mesurage {#measure .noprint}\n\n${two}\n` })).toEqual([{ measure: 'm1' }]);
  });
  it('numbers: the code of a lot or section, else its position; of an article its position or its own number', () => {
    const outline = OUTLINE.replace('key: lot-01', 'key: lot-01\n  code: T3').replace('- title: {fr: Toitures', "- code: '43.5'\n    title: {fr: Toitures");
    expect(bill({ outline }).rows.map((r) => [r.number, r.level])).toEqual([['T3', 1], ['43.5', 2], ['1.1.1', 3]]);
    expect(bill({ edit: (t) => t.replace('main_lang: fr', "main_lang: fr\nproject_number: '1.10'\nproject_number_manual: true") }).article.number).toBe('1.10');
  });
});

describe('what cannot be read', () => {
  it('an article without a file', () => {
    const { article, issues } = bill({ edit: (t) => t.replace('id: demo:1', 'id: demo:2') });
    expect(article).toMatchObject({ number: '1.1.1', code: '', title: {}, quantity: null });
    expect(issues).toMatchObject([{ code: 'E-ARTICLE-MISSING', level: 'error', article: 'demo:1' }]);
  });
  it.each([
    ['without its main language', (t: string) => t.replace('main_lang: fr', 'main_lang: nl')],
    ['with a part that nothing closes', (t: string) => `${t}\n:::optional#x1\n\nA`],
    ['in another version of the format', (t: string) => t.replace("'1.0'", "'2.0'")],
  ])('an article %s', (_name, edit) => {
    const { article, codes } = bill({ edit, quantities: [[1, 'm2']] });
    expect(codes).toEqual(['E-ARTICLE-MISSING']);
    expect(article).toMatchObject({ nature: null, unit: null, quantity: null });
  });
  it('a translation that cannot be read leaves the article', () => {
    const { article, codes } = bill({ langs: 'fr, nl', nl: (t) => `${t}\n:::optional#x1\n\nA`, quantities: [[1, 'm2']] });
    expect(codes).toContain('W-LANG-MISSING');
    expect([Object.keys(article.title), article.quantity]).toEqual([['fr'], 1]);
  });
  it('a mark to review, in a text or a title, refuses the bill', () => {
    const owner = (p: Project) => {
      try {
        bill(p);
      } catch (e) {
        expect(e).toBeInstanceOf(OpenMarkError);
        return [(e as OpenMarkError).article, (e as OpenMarkError).title];
      }
    };
    expect(owner({ edit: (t) => t.replace('Chanvre.', '{++Chanvre++}.') })).toEqual(['demo:1', null]);
    expect(owner({ nl: (t) => t.replace('Liège.', '{--Kurk') })).toEqual(['demo:1', null]);
    expect(owner({ edit: (t) => t.replace('title: Béton', "title: '{++x++}' #") })).toEqual(['demo:1', null]);
    expect(owner({ outline: OUTLINE.replace('fr: Gros œuvre', "fr: '{++x++}'") })).toEqual(['', { kind: 'lot', key: 'lot-01' }]);
    expect(owner({ outline: OUTLINE.replace('fr: Toitures', "fr: '{++x++}'") })).toEqual(['', { kind: 'node', number: '1.1' }]);
  });
});

describe('quantities', () => {
  it('adds the lines for what is in use', () => {
    const { article, codes } = bill({ quantities: [[10, 'm2'], [2.5, 'm²'], [99, 'm3', 'v2'], [7, 'm2', 'v3'], [4, 'm2', 'o3'], [1, 'm2', 'm1']] });
    expect(article).toMatchObject({ nature: 'QF', unit: 'm2', quantity: 24.5, unitPrice: null });
    expect(codes).toEqual(['I-QTY-UNSELECTED']);
  });
  it('rounds the sum to 4 decimals', () => {
    expect(bill({ quantities: [[0.1, 'm2'], [0.2, 'm2'], [0.00004, 'm2']] }).article.quantity).toBe(0.3);
  });
  it.each([
    [[3, 'm3'], 'E-QTY-UNIT', 'error'], [[5, 'm2', 'zz'], 'E-QTY-WHEN', 'error'], [[5, 'm2', 'v2'], 'I-QTY-UNSELECTED', 'info'],
  ] as [Quantity, string, string][])('leaves out the line %j, and says so; with an error the quantity is empty', (line, code, level) => {
    const { article, issues } = bill({ quantities: [[10, 'm2'], line] });
    expect(article.quantity).toBe(level === 'error' ? null : 10); // never a part of a sum
    expect(issues).toMatchObject([{ code, level, article: 'demo:1', file: 'lot-01/1.fr.md' }]);
    expect(issues[0]!.message).toMatch(/^demo:1: quantity line \(manual line 2\) .*; excluded(?:, and the quantity is left empty)?$/);
    expect(bill({ quantities: [line] }).article.quantity).toBeNull();
  });
  it('a line of a file that counts twice (E-QTY-SOURCE) leaves the quantity empty, of a lump sum too', () => {
    const twice = (nature: string, unit: string) => {
      const files = [{ rel: 'lot-01/1.fr.md', text: measured(nature, unit)(ARTICLE) }];
      const lines = [quantity([10, unit], 0), { ...quantity([5, unit], 1), twice: true as const }];
      return billOfQuantities(parseOutline(OUTLINE.replace('LANGS', 'fr')), indexArticles(files), () => files[0]!.text, lines);
    };
    expect(twice('QF', 'm2').rows[2]!.quantity).toBeNull();
    expect(twice('PG', 'EUR').rows[2]!.quantity).toBeNull();
  });
  it('without a line the cell stays empty, with a warning', () => {
    expect(bill({ quantities: [] })).toMatchObject({ article: { quantity: null }, codes: ['W-QTY-MISSING'] });
    expect(bill({ edit: measured('QF', 'EUR'), quantities: [] })).toMatchObject({ article: { nature: 'QF', unit: 'EUR', quantity: null }, codes: ['W-QTY-MISSING'] });
  });
  it.each(['PG', 'GP'])('a lump sum (%s) counts as 1 without a line', (nature) => {
    expect(bill({ edit: measured(nature, 'EUR'), quantities: [] })).toMatchObject({ article: { nature: 'PG', unit: 'EUR', quantity: 1, unitPrice: null }, issues: [] });
  });
  it.each([
    [[3, 'EUR'], 3, []], [[0, 'EUR'], 0, []], [[3, 'm2'], null, ['E-QTY-UNIT']], [[3, 'EUR', 'v9'], null, ['E-QTY-WHEN']],
  ] as [Quantity, number | null, string[]][])('the line %j for a lump sum gives %j', (line, quantity, codes) => {
    expect(bill({ edit: measured('PG', 'EUR'), quantities: [line] })).toMatchObject({ article: { quantity }, codes });
  });
  it('a line for another measurement leaves the lump sum at 1', () => {
    const edit = instead('m2: | unit=m2 | nature=QF', 'm1 sel: | unit=EUR | nature=PG');
    expect(bill({ edit, quantities: [[12, 'm2', 'm2']] })).toMatchObject({ article: { nature: 'PG', quantity: 1 }, codes: ['I-QTY-UNSELECTED'] });
  });
  it('reads the names of units and natures of a project', () => {
    expect(bill({ edit: measured('vh', 'Stk'), codes: codesWith({ Stk: 'st' }, {}), quantities: [[5, 'p']] })).toMatchObject({ article: { nature: 'QP', unit: 'st', quantity: 5 }, issues: [] });
  });
  it('reads a quantity file', () => {
    const file = 'article_id,line,label,quantity,unit,measure,source,element_ref,date\ndemo:1,1,A,"1,5",m2,m1,manual,,\n';
    expect(readQuantityFile('a.csv', file)).toMatchObject([{ ...quantity([1.5, 'm2', 'm1'], 0), label: 'A' }]);
  });
});

describe('the measurement in use', () => {
  const QTY: Quantity[] = [[10, 'm2', 'm1'], [4, 'm3', 'm2'], [2, 'm3', 'v3'], [1, 'm2', 'v1'], [9, 'm3']];
  const two = (sel: string): Edit => instead(`m1${sel === 'm1' ? ' sel' : ''}: A | unit=m2 | nature=QF`, `m2${sel === 'm2' ? ' sel' : ''}: B | unit=m3 | nature=QP | when=v3`);

  it('none: empty cells, and lines are not dropped in silence', () => {
    expect(bill({ edit: (t) => t.replace(M, '- Compris. ^b19') })).toMatchObject({ article: { nature: null, unit: null, quantity: null }, issues: [{ code: 'W-EPROC-NOMEASURE', level: 'warning' }] });
    expect(bill({ edit: (t) => t.replace(M, '- Compris. ^b19'), quantities: [[1, 'm2']] }).issues[0]!.message).toContain('1 quantity line excluded');
    expect(bill({ edit: measured('PM'), quantities: [[1, 'm2'], [2, 'm2']] })).toMatchObject({ codes: ['I-QTY-UNSELECTED'], article: { quantity: null } });
  });
  it('the one that goes with the selected variant; a line has to say for which it is', () => {
    expect(bill({ edit: two(''), quantities: QTY })).toMatchObject({ article: { nature: 'QP', unit: 'm3', quantity: null }, codes: ['I-QTY-UNSELECTED', 'I-QTY-UNSELECTED', 'E-QTY-WHEN'] });
  });
  it('the selected one takes the lines that name none', () => {
    expect(bill({ edit: two('m2'), quantities: QTY })).toMatchObject({ article: { quantity: 15 }, codes: ['I-QTY-UNSELECTED', 'I-QTY-UNSELECTED'] });
    expect(bill({ edit: two('m1'), quantities: QTY })).toMatchObject({ article: { nature: 'QF', unit: 'm2', quantity: null }, codes: ['I-QTY-UNSELECTED', 'I-QTY-UNSELECTED', 'I-QTY-UNSELECTED', 'E-QTY-UNIT'] });
  });
  it('several, to which the selections lead: empty cells and an error', () => {
    const edit: Edit = (t) => instead('m1: A | unit=m2 | nature=QF | when=o1', 'm2: B | unit=m3 | nature=QF | when=o2')(t)
      .replace('## Mesurage', '{choice#c9 multi sel=o1,o2: o1=un | o2=deux} ^b90\n\n## Mesurage');
    const { article, issues } = bill({ edit, quantities: [[5, 'm2', 'm1'], [7, 'm3', 'm2']] });
    expect(article).toMatchObject({ nature: null, unit: null, quantity: null });
    expect(issues).toMatchObject([{ code: 'E-MEASURE', level: 'error', message: expect.stringMatching(/m1, m2: none is in use.*2 quantity lines excluded/) }]);
  });
  it('several, and nothing says which: the first counts, with a warning', () => {
    const edit = instead('m1: A | unit=m2 | nature=QF', 'm2: B | unit=m3 | nature=QF');
    expect(bill({ edit, quantities: [[5, 'm2', 'm1']] })).toMatchObject({ article: { unit: 'm2', quantity: 5 }, codes: ['W-MEASURE-OPEN'] });
  });
  it('a choice in a table counts', () => {
    const edit: Edit = (t) => instead('m1: A | unit=m2 | nature=QF | when=o1', 'm2: B | unit=m3 | nature=fh | when=o2')(t)
      .replace(/\{choice#c1[^}]*\}/, 'x').replace(/\{choice#c2[^}]*\}/, 'x').replace(/^.*\{prop#p4.*\n/m, '')
      .replace('## Mesurage', '| a | {choice#c9 sel=o2: o1=un \\| o2=deux} |\n| --- | --- |\n\n^b90\n\n## Mesurage');
    const { article, codes } = bill({ edit, quantities: [[5, 'm3', 'o2'], [7, 'm2', 'o1']] });
    expect(article).toMatchObject({ nature: 'QF', unit: 'm3', quantity: 5 });
    expect(article.description.fr).toContain('; deux');
    expect(codes).toEqual(['I-QTY-UNSELECTED']);
  });
  it('another one in another language is an error', () => {
    const { codes } = bill({ langs: 'fr, nl', edit: instead('m1 sel: A | unit=m2 | nature=QF', 'm2: B | unit=m3 | nature=QF'), nl: (t) => t.replace('m1 sel', 'm1').replace('measure#m2', 'measure#m2 sel') });
    expect(codes).toEqual(['E-MEASURE-LANG']);
  });
  it('a nature or unit that nobody knows, or none, is an error', () => {
    expect(bill({ edit: measured('ZZ'), quantities: [[1, 'm2']] })).toMatchObject({ article: { nature: null, unit: 'm2', quantity: 1 }, codes: ['E-EPROC-NATURE'] });
    expect(bill({ edit: measured('QF', 'fûts'), quantities: [[1, 'fûts']] })).toMatchObject({ article: { unit: 'fûts', quantity: 1 }, codes: ['E-EPROC-UNIT'] });
    expect(bill({ edit: (t) => t.replace(' | unit=m2 | nature=QF', ''), quantities: [] }).codes).toEqual(['E-EPROC-NATURE', 'E-EPROC-UNIT']);
    const unknown = (edit: Edit) => bill({ edit, quantities: [] }).issues.filter((i) => i.code.startsWith('E-EPROC')).map((i) => [i.unknown, i.measures![0]!.id]);
    expect(unknown(measured('ZZ', 'fûts'))).toEqual([['ZZ', 'm1'], ['fûts', 'm1']]);
    expect(unknown((t) => t.replace(' | unit=m2 | nature=QF', ''))).toEqual([[undefined, 'm1'], [undefined, 'm1']]);
  });
});

describe('all issues of the project, each once', () => {
  it('a file in a lot that is not named as an article is told', () => {
    const files = [{ rel: 'lot-01/1.fr.md', text: ARTICLE }, { rel: 'lot-01/1.fr (1).md', text: ARTICLE }];
    const { issues } = billOfQuantities(parseOutline(OUTLINE.replace('LANGS', 'fr')), indexArticles(files), () => ARTICLE, [quantity([1, 'm2'], 0)]);
    expect(issues.map((i) => [i.code, i.file])).toEqual([['W-ARTICLE-FILE', 'lot-01/1.fr (1).md']]);
  });
  const said = (p: Project) => bill(p).issues.map((i) => i.code);
  it('those of the outline and the quantity lines are among them', () => {
    const outline = OUTLINE.replace('children:\n  - title', 'article: demo:1\n  children:\n  - title').replace('\n    children:\n    - article: demo:1', '');
    expect(said({ outline, quantities: [[1, 'm2']] }).filter((c) => c === 'E-PROJECT-LEVEL1')).toEqual(['E-PROJECT-LEVEL1', 'E-PROJECT-LEVEL1']); // the text, and the line
    const orphan = billOfQuantities(parseOutline(OUTLINE.replace('LANGS', 'fr').replace('demo:1', 'demo:9')), indexArticles([]), () => null, [quantity([1, 'm2'], 0)]);
    expect(orphan.issues.map((i) => i.code)).toEqual(['E-QTY-ORPHAN', 'E-ARTICLE-MISSING']);
  });
  it('a line that the bill refuses is told once, and one that it counts not at all', () => {
    expect(said({ quantities: [[1, 'm3']] })).toEqual(['E-QTY-UNIT']);
    expect(said({ quantities: [[1, 'm2', 'zz']] })).toEqual(['E-QTY-WHEN']);
    expect(said({ quantities: [[1, 'm2', 'v2']] })).toEqual(['I-QTY-UNSELECTED']);
    expect(said({ quantities: [[1, 'm2', 'v3']] })).toEqual([]);
  });
  it('a line for another measurement in a wrong unit has both faults', () => {
    const edit = instead('m1 sel: A | unit=m2 | nature=QF', 'm2: B | unit=m3 | nature=QF');
    expect(said({ edit, quantities: [[1, 'm2'], [1, 'st', 'm2']] })).toEqual(['E-QTY-UNIT', 'I-QTY-UNSELECTED']);
  });
  it('a line for memory is told once, whatever its unit', () => {
    expect(said({ edit: measured('PM'), quantities: [[1, 'm3']] })).toEqual(['I-QTY-UNSELECTED']);
    expect(said({ edit: measured('PM', ''), quantities: [[1, 'm3'], [1, 'm2', 'zz']] })).toEqual(['I-QTY-UNSELECTED']);
  });
  it('an issue about a line or a measurement carries it, for a program that words it itself', () => {
    expect(bill({ quantities: [[1, 'm3']] }).issues[0]).toMatchObject({ quantity: { unit: 'm3' }, measures: [{ id: 'm1', unit: 'm2' }] });
  });
});

describe('sub-posts', () => {
  type Post = [post: string | null, quantity: number, label?: string, unit?: string, measure?: string];
  const lines = (given: Post[]): QtyLine[] => given.map(([post, q, postLabel = '', unit = 'm2', measure], i) => ({ ...quantity([q, unit, measure], i), post, postLabel }));
  function posted(given: QtyLine[], edit: Edit = (t) => t) {
    const text = edit(ARTICLE);
    const files = [{ rel: 'lot-01/1.fr.md', text }];
    const out = billOfQuantities(parseOutline(OUTLINE.replace('LANGS', 'fr')), indexArticles(files), () => text, given);
    return { ...out, subs: out.rows.slice(3), codes: out.issues.map((i) => i.code), cells: eprocurementRows(out, 'fr') };
  }
  const posts = (...given: Post[]) => posted(lines(given));
  const quantities = (out: ReturnType<typeof posted>) => out.subs.map((r) => [r.post, r.quantity]);
  const two: Edit = instead('m1 sel: A | unit=m2 | nature=QF', 'm2: B | unit=m3 | nature=QF');

  it('gives each sub-post its own row under the article', () => {
    const { rows, issues } = posts(['A', 12, 'EI₁ 30'], ['B', 4, 'EI₁ 60'], ['A', 3, '']);
    expect(rows.slice(2).map((r) => [r.number, r.post, r.title.fr, r.nature, r.unit, r.quantity])).toEqual([
      ['1.1.1', null, 'Béton de pente', null, null, null],
      ['1.1.1.A', 'A', 'Béton de pente (EI₁ 30)', 'QF', 'm2', 15],
      ['1.1.1.B', 'B', 'Béton de pente (EI₁ 60)', 'QF', 'm2', 4],
    ]);
    expect(rows[2]).toMatchObject({ code: '26.41', unitPrice: null, description: { fr: expect.stringMatching(/^Béton de pente; Conductivité/) } });
    expect(rows[3]).toMatchObject({ level: rows[2]!.level + 1, article: 'demo:1', code: '', unitPrice: null, description: { fr: 'Béton de pente (EI₁ 30)' } });
    expect(rows.slice(0, 2).map((r) => r.post)).toEqual([null, null]);
    expect(issues).toEqual([]);
  });
  it('are in the order of their letters, AA after Z; without a label the letter says which', () => {
    const { subs } = posts(['AA', 1, 'c'], ['Z', 1, 'b'], ['B', 2], ['A', 1, 'a']);
    expect(subs.map((r) => [r.number, r.title.fr])).toEqual([
      ['1.1.1.A', 'Béton de pente (a)'], ['1.1.1.B', 'Béton de pente (B)'], ['1.1.1.Z', 'Béton de pente (b)'], ['1.1.1.AA', 'Béton de pente (c)'],
    ]);
  });
  it('a label is one line, and two spellings of one are one', () => {
    const out = posts(['A', 1, 'EI₁ 30 ·\n930 mm'], ['A', 2, 'ei₁30 · 930 MM']);
    expect(out.subs.map((r) => [r.title.fr, r.quantity])).toEqual([['Béton de pente (EI₁ 30 · 930 mm)', 3]]);
  });
  it('a refused line empties its own sub-post only', () => {
    const out = posts(['A', 1], ['B', 2], ['B', 3, '', 'm3'], ['C', 4]);
    expect(quantities(out)).toEqual([['A', 1], ['B', null], ['C', 4]]);
  });
  it.each([
    ['lines with and without a letter', [['A', 1], ['B', 2], [null, 3]]],
    ['a refused line without a letter', [['A', 1], ['B', 2], [null, 3, '', 'm3']]],
    ['a letter with two labels', [['A', 1, 'x'], ['B', 2], ['A', 3, 'y']]],
  ] as [string, Post[]][])('%s: every sub-post is empty, and E-QTY-POST is told once', (_name, given) => {
    const out = posts(...given);
    expect(quantities(out)).toEqual([['A', null], ['B', null]]);
    expect(out.rows[2]!.quantity).toBeNull();
    expect(out.codes.filter((c) => c === 'E-QTY-POST')).toHaveLength(1);
  });
  it('lines of a file that counts twice empty every sub-post', () => {
    const given = lines([['A', 1], ['B', 2]]);
    given[1]!.twice = true;
    expect(quantities(posted(given))).toEqual([['A', null], ['B', null]]);
  });
  it('a line for a measurement that is not in use takes no part', () => {
    const unused = (post: string | null, label = ''): Post => [post, 9, label, 'm3', 'm2'];
    const mixed = posted(lines([['A', 1, 'x'], unused(null), unused('A', 'y'), unused('B')]), two);
    expect(quantities(mixed)).toEqual([['A', 1]]);
    expect(mixed.codes).toEqual(['I-QTY-UNSELECTED', 'I-QTY-UNSELECTED', 'I-QTY-UNSELECTED']);
    const none = posted(lines([[null, 5], unused('A')]), two);
    expect(none.rows).toHaveLength(3);
    expect(none.rows[2]).toMatchObject({ nature: 'QF', unit: 'm2', quantity: 5 });
  });
  it('a lump sum takes its lines; without lines of a letter it stays 1', () => {
    const lump = measured('PG', 'EUR');
    expect(quantities(posted(lines([['A', 300, '', 'EUR'], ['B', 0, '', 'EUR']]), lump))).toEqual([['A', 300], ['B', 0]]);
    expect(quantities(posted(lines([['A', 300, '', 'EUR'], ['B', 2]]), lump))).toEqual([['A', 300], ['B', null]]);
    const unused = posted(lines([['A', 9, '', 'm3', 'm2']]), instead('m1 sel: A | unit=EUR | nature=PG', 'm2: B | unit=m3 | nature=QF'));
    expect(unused.rows.slice(2).map((r) => r.quantity)).toEqual([1]);
  });
  it('an article for memory keeps its one row with dashes', () => {
    const out = posted(lines([['A', 1], ['B', 2]]), measured('PM'));
    expect(out.rows).toHaveLength(3);
    expect(out.cells[3]!.slice(7)).toEqual(['PM', '-', '-', '-']);
  });
  it('the cells of the Excel file: nothing to price in the row of the article', () => {
    const { cells, rows } = posts(['A', 12.5, 'EI₁ 30']);
    expect(cells[3]!.slice(0, 2)).toEqual(['1.1.1', '26.41']);
    expect(cells[3]!.slice(7)).toEqual([null, null, null, null]);
    expect(cells[4]).toEqual(['1.1.1.A', null, null, null, 'Béton de pente (EI₁ 30)', 'Béton de pente (EI₁ 30)', null, 'QF', 'm²', 12.5, null]);
    expect(cellsOf(eprocurementXlsx({ rows }, 'fr')).J5).toBe(12.5);
  });
  it('a label that no cell holds: the error names the row of the sub-post', () => {
    const { rows } = posts(['A', 1, 'x'.repeat(40_000)]);
    expect(() => eprocurementXlsx({ rows }, 'fr')).toThrow(/^1\.1\.1\.A demo:1: cell E5: /);
  });
});
