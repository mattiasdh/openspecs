// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What an article answers, and how that compares with the values of the model.
import { describe, expect, it } from 'vitest';
import { answerOf, articleDoc, compareAnswer, differentValues, type Answer } from '../src/article.ts';
import { parseElements } from '../src/file.ts';
import type { ModelElement } from '../src/list.ts';
import { valueOf, type PropertyValue } from '../src/values.ts';

const F = parseElements(`spec_format: '1.0'
properties:
  fire:
    values:
      'EI₁ 30':
      - EI30
      - EI1 30
      - EI₁ 30min
      'EI₁ 60':
      - EI60
      - EI1 60
      - EI₁ 60min
    empty:
    - sans exigence
  fire_plain:
    values:
      'EI₁ 30':
      - EI30
      - EI₁ 30min
      'EI₁ 60':
      - EI60
      - EI₁ 60min
  u:
    unit: W/m²K
  u_other:
    unit: W/mK
  length:
    unit: mm
  length_cm:
    unit: cm
  wood:
  acoustic:
    unit: dB
  grade:
    unit: mm
    values:
      '01':
      '1':
  fire_two:
    values:
      'EI₁ 30':
      - EI30
    empty:
    - sans exigence
    - sans performance
`);

const values = (property: string, ...given: (string | number | null | undefined)[]): PropertyValue[] =>
  given.map((v) => {
    const held = new Map(v === undefined ? [] : [[property, v]]);
    const e: ModelElement = { guid: 'g', model: '', kind: 'door', values: held, notApplicable: new Set(), parts: null };
    return valueOf(F, e, property);
  });

const ARTICLE = `{choice#c1 sel=o2,o3: o1=sans exigence* | o2=EI₁ 30min | o3=EI₁ 60min}

{fill#f1=50: épaisseur | unit=mm}

{prop#p1: U | op=<= | value=0.24 | unit=W/m²K}
`;
const answer = (md: string, id: string): Answer => answerOf(articleDoc(md), id)!;
const choice = (sel: string): Answer => answer(ARTICLE.replace(' sel=o2,o3', sel), 'c1');

/** The verdict on the values that `given` are for the property. */
const compare = (a: Answer, property: string, ...given: (string | number | null | undefined)[]) => {
  const p = F.properties.get(property) ?? null;
  const unit = p ? p.unit : 'mm';
  return compareAnswer(a, p, unit, values(property, ...given));
};
const differs = (inArticle: string[], inModel: string[]) => ({ agrees: false, inArticle, inModel });
const AGREES = { agrees: true };
const NOTHING = { notComparable: 'the model gives no value to compare' };

describe('answerOf', () => {
  it('gives the labels that are selected, and those offered', () => {
    const offered = ['sans exigence', 'EI₁ 30min', 'EI₁ 60min'];
    expect(answer(ARTICLE, 'c1')).toEqual({ kind: 'options', selected: ['EI₁ 30min', 'EI₁ 60min'], offered, unit: null });
    // a default is no answer
    expect(choice('')).toEqual({ kind: 'open', offered });
    expect(choice(' sel=')).toEqual({ kind: 'open', offered });
  });
  it('gives the value of a fill or property, with its unit and op', () => {
    expect(answer(ARTICLE, 'f1')).toEqual({ kind: 'value', text: '50', unit: 'mm', op: '=' });
    expect(answer(ARTICLE, 'p1')).toEqual({ kind: 'value', text: '0.24', unit: 'W/m²K', op: '<=' });
    expect(answer('{prop#p2=12: T | op=&gt;= | fill}', 'p2')).toEqual({ kind: 'value', text: '12', unit: null, op: '>=' });
    expect(answer('{fill#f2: x}', 'f2')).toEqual({ kind: 'open', offered: [] });
    expect(answer('{prop#p2: T | unit=mm | fill}', 'p2')).toEqual({ kind: 'open', offered: [] });
    expect(answer('{prop#p3: R | o1=A1 | o2=B*}', 'p3')).toEqual({ kind: 'open', offered: ['A1', 'B'] });
    expect(answer('{prop#p3 sel=o2: R | o1=A1 | o2=B}', 'p3')).toEqual({ kind: 'options', selected: ['B'], offered: ['A1', 'B'], unit: null });
  });
  it('is null where the article has no such choice, fill or property', () => {
    expect(answerOf(articleDoc(ARTICLE), 'c9')).toBeNull();
    expect(answerOf(articleDoc('{measure#m1: a | unit=m2}\n\nsee {prop#p9}\n'), 'm1')).toBeNull();
    expect(answerOf(articleDoc('see {prop#p9}\n'), 'p9')).toBeNull();
  });
  it('is open in a part that does not print', () => {
    const parts = ':::variant#v1\n\n{choice#c1 sel=o1: o1=a | o2=b}\n\n:::\n\n:::variant#v2 sel\n\nDeux.\n\n:::\n';
    expect(answer(parts, 'c1')).toEqual({ kind: 'open', offered: ['a', 'b'] });
    expect(answer(':::optional#x1 drop\n\n{fill#f1=5: x}\n\n:::\n', 'f1')).toEqual({ kind: 'open', offered: [] });
  });
  it('reads a table, and an article with its marks rejected', () => {
    expect(answer('| a |\n|---|\n| {choice#c1 sel=o2: o1=x \\| o2=y} |\n', 'c1')).toMatchObject({ selected: ['y'] });
    expect(answer('{~~{fill#f1=EI30: x}~>{fill#f1=EI60: x}~~}\n', 'f1')).toMatchObject({ text: 'EI30' });
    expect(answer('{fill#f1={~~1~>2~~}: x}\n', 'f1')).toEqual({ kind: 'value', text: '1', unit: null, op: '=' });
  });
});

describe('compareAnswer, a choice', () => {
  it('agrees when the selected options are the values of the model', () => {
    expect(compare(answer(ARTICLE, 'c1'), 'fire', 'EI30', 'EI1 60')).toEqual(AGREES);
    expect(compare(answer(ARTICLE, 'c1'), 'fire', 'EI30')).toEqual(differs(['EI₁ 60'], []));
    expect(compare(choice(' sel=o2'), 'fire', 'EI60', 'EI30', 'EI1 60')).toEqual(differs([], ['EI₁ 60']));
  });
  it('is open without a selection, with the values of the model', () => {
    expect(compare(choice(''), 'fire', 'EI30')).toEqual({ open: ['EI₁ 30'] });
    expect(compare(choice(''), 'fire', 'EI60', undefined, 'EI30', 'EI30', null)).toEqual({ open: ['EI₁ 30', 'EI₁ 60', 'sans exigence'] });
    expect(compare(choice(''), 'fire', undefined)).toEqual({ open: [] });
  });
  it('takes no value for the option that says so, where the property has such texts', () => {
    expect(compare(choice(' sel=o1'), 'fire', null)).toEqual(AGREES);
    expect(compare(choice(' sel=o1'), 'fire', 'Sans exigence')).toEqual(AGREES);
    expect(compare(choice(' sel=o2'), 'fire', 'EI30', null)).toEqual(differs([], ['sans exigence']));
    expect(compare(choice(' sel=o2'), 'fire_plain', 'EI30', null)).toEqual(AGREES);
    expect(compare(choice(' sel=o2'), 'fire_plain', null)).toEqual(NOTHING);
  });
  it('leaves out a value that the list lacks, and what does not apply', () => {
    expect(compare(choice(' sel=o2'), 'fire', 'EI30', 'EI90')).toEqual(AGREES);
    expect(compare(choice(' sel=o2'), 'fire', 'EI90')).toEqual(NOTHING);
    expect(compareAnswer(choice(' sel=o2'), F.properties.get('fire')!, null, [{ state: 'none' }])).toEqual(NOTHING);
  });
  it('says nothing is missing in the model while an element is not readable', () => {
    expect(compare(answer(ARTICLE, 'c1'), 'fire', 'EI30', undefined)).toEqual(AGREES);
    expect(compare(choice(' sel=o3'), 'fire', 'EI30', undefined)).toEqual(differs([], ['EI₁ 30']));
    expect(compare(answer(ARTICLE, 'c1'), 'fire', undefined)).toEqual(NOTHING);
  });
  it('reports a value that the article does not offer', () => {
    const a = answer('{choice#c1 sel=o1: o1=chêne | o2=hêtre}', 'c1');
    expect(compare(a, 'wood', 'Frêne', 'CHÊNE', 'aulne')).toEqual(differs([], ['Frêne', 'aulne']));
  });
  it('compares numbers as numbers', () => {
    const a = answer('{choice#c1 sel=o1,o2: o1=35 dB | o2=40 dB}', 'c1');
    expect(compare(a, 'acoustic', 35, '40 dB')).toEqual(AGREES);
    expect(compare(a, 'acoustic', 45, '35', 9)).toEqual(differs(['40 dB'], ['9 dB', '45 dB']));
  });
});

describe('compareAnswer, a fill or property', () => {
  const f1 = answer(ARTICLE, 'f1');
  const p1 = answer(ARTICLE, 'p1');
  it('converts lengths', () => {
    expect(compare(f1, 'length', 50, '50 mm')).toEqual(AGREES);
    expect(compare(f1, 'length_cm', '5 cm', 5)).toEqual(AGREES);
    expect(compare(f1, 'length', 50.000000001)).toEqual(AGREES);
    expect(compare(f1, 'width', 50)).toEqual(AGREES);
    expect(compare(f1, 'length', 60)).toEqual(differs(['50 mm'], ['60 mm']));
    expect(compare(f1, 'length', 70, 50, 60, 70)).toEqual(differs([], ['60 mm', '70 mm']));
    expect(compare(f1, 'length_cm', 6)).toEqual(differs(['50 mm'], ['6 cm']));
    expect(compare(f1, 'length', 60, undefined)).toEqual(differs([], ['60 mm']));
    expect(compare(f1, 'length', null)).toEqual(NOTHING);
  });
  it('holds every value against a limit', () => {
    expect(compare(p1, 'u', '0,20', 0.24)).toEqual(AGREES);
    expect(compare(p1, 'u', 0.3, '0,20', 0.25)).toEqual(differs(['≤ 0.24 W/m²K'], ['0.25 W/m²K', '0.3 W/m²K']));
    expect(compare(p1, 'u', 0.3, undefined)).toEqual(differs(['≤ 0.24 W/m²K'], ['0.3 W/m²K']));
    const least = answer('{prop#p1: U | op=>= | value=5 | unit=cm}', 'p1');
    expect(compare(least, 'length', 50, 60)).toEqual(AGREES);
    expect(compare(least, 'length', 40)).toEqual(differs(['≥ 5 cm'], ['40 mm']));
  });
  it('compares no other units', () => {
    expect(compare(p1, 'u_other', 0.2)).toEqual({ notComparable: 'the article is in W/m²K and the model in W/mK' });
    expect(compare(answer('{fill#f1=35: Rw}', 'f1'), 'acoustic', 35)).toEqual({ notComparable: 'the article is in no unit and the model in dB' });
  });
  it('compares no number with a text that holds none', () => {
    expect(compare(p1, 'u', '1.000')).toEqual({ notComparable: "the article says '0.24' and the model '1.000': one is a number, the other is not" });
    expect(compare(answer('{fill#f1=épais: x}', 'f1'), 'length', 50)).toHaveProperty('notComparable');
  });
  it('reads a number of the article as the format says', () => {
    expect(compare(answer('{fill#f1=1,125: x | unit=m}', 'f1'), 'length', 1125)).toEqual(AGREES);
    for (const thousand of ['1.000', '1 000', '1000', '1.000,0']) expect(compare(answer(`{fill#f1=${thousand}: x | unit=mm}`, 'f1'), 'length', 1000)).toEqual(AGREES);
  });
  it('compares a text through its spellings', () => {
    const oak = answer('{fill#f1=chêne: essence}', 'f1');
    expect(compare(oak, 'wood', 'Chêne', 'Che\u0302ne')).toEqual(AGREES);
    expect(compare(oak, 'wood', 'hêtre')).toEqual(differs(['chêne'], ['hêtre']));
    expect(compare(answer('{fill#f1=EI30: x}', 'f1'), 'fire', 'EI₁ 30min', 'EI60')).toEqual(differs([], ['EI₁ 60']));
  });
  it('cannot order texts', () => {
    const least = answer('{prop#p1: R | op=>= | value=EI30}', 'p1');
    expect(compare(least, 'fire', 'EI30')).toEqual(AGREES);
    expect(compare(least, 'fire', 'EI60')).toEqual({ notComparable: "the article says '≥ EI₁ 30', and 'EI₁ 60' is not a number" });
  });
  it('is open without a value, with what the model has', () => {
    expect(compare(answer('{fill#f1: x | unit=mm}', 'f1'), 'length', 60, 50, null)).toEqual({ open: ['50 mm', '60 mm'] });
  });
});

describe('numbers and codes', () => {
  it('counts the unit of a property with options', () => {
    const a = answer('{prop#p1 sel=o2: Largeur | unit=cm | o1=83 | o2=93}', 'p1');
    expect(a).toMatchObject({ kind: 'options', unit: 'cm' });
    expect(compare(a, 'width', 930)).toEqual(AGREES);
    expect(compare(a, 'width', 93)).toEqual(differs(['93 cm'], ['93 mm']));
    const u = answer('{prop#p1 sel=o1: U | op=~ | unit=W/mK | o1=0.24 | o2=0.3}', 'p1');
    expect(compare(u, 'u', 0.24)).toEqual({ notComparable: 'the article is in W/mK and the model in W/m²K' });
  });
  it('reads the unit that stands in a label', () => {
    const cm = answer('{choice#c1 sel=o1: o1=93 cm | o2=103 cm}', 'c1');
    expect(compare(cm, 'width', 930)).toEqual(AGREES);
    expect(compare(cm, 'width', 830)).toEqual(differs(['93 cm'], ['830 mm']));
    expect(compare(answer('{choice#c1 sel=o1: o1=1,125 m}', 'c1'), 'width', 1125)).toEqual(AGREES);
    expect(compare(answer('{choice#c1 sel=o1: o1=1.125 mm}', 'c1'), 'width', 1125)).toEqual(AGREES);
    expect(compare(cm, 'length', '1.000')).toEqual({ notComparable: "the article says '93 cm' and the model '1.000': one is a number, the other is not" });
    expect(compare(cm, 'wood', 93)).toEqual({ notComparable: 'the article is in cm and the model in no unit' });
    // in ascending order, whatever the unit
    expect(compare(answer('{choice#c1 sel=o1,o2: o1=1.2 m | o2=93 cm}', 'c1'), 'width', 500)).toEqual(differs(['93 cm', '1.2 m'], ['500 mm']));
  });
  it('takes a code as a text', () => {
    expect(compare(answer('{choice#c1 sel=o1: o1=01 | o2=1}', 'c1'), 'wood', '1')).toEqual(differs(['01'], ['1']));
    expect(compare(answer('{fill#f1=1.1: x}', 'f1'), 'wood', '1.10')).toEqual(differs(['1.1'], ['1.10']));
    expect(compare(answer('{fill#f1=01: x}', 'f1'), 'wood', 1)).toEqual(differs(['01'], ['1']));
    expect(compare(answer('{fill#f1=01: x}', 'f1'), 'grade', '1')).toEqual(differs(['01'], ['1']));
    expect(compare(answer('{prop#p1: x | op=<= | value=2}', 'p1'), 'wood', '01')).toEqual(AGREES);
  });
  it('reads the signs of a limit, and no other op', () => {
    expect(answer('{prop#p1: x | op=≤ | value=2}', 'p1')).toMatchObject({ op: '<=' });
    expect(answer('{prop#p1: x | op=≥ | value=2}', 'p1')).toMatchObject({ op: '>=' });
    expect(answer('{prop#p1: x | op== | value=2}', 'p1')).toMatchObject({ op: '=' });
    const a = answer('{prop#p1: x | op=< | value=2}', 'p1');
    expect(a).toEqual({ kind: 'unclear', reason: "has the op '<', which is not read" });
    expect(compare(a, 'wood', 1)).toEqual({ notComparable: "has the op '<', which is not read" });
  });
  it('takes subscripts as plain text, and no number from a superscript', () => {
    expect(compare(answer('{choice#c1 sel=o1: o1=EI<sub>1</sub> 30}', 'c1'), 'fire', 'EI30')).toEqual(AGREES);
    const b = answer('{fill#f1=B<sub>fl</sub>-s1: x}', 'f1');
    expect(compare(b, 'wood', 'Bfl-s1')).toEqual(AGREES);
    expect(compare(b, 'wood', 'A1')).toEqual(differs(['Bfl-s1'], ['A1']));
    expect(compare(answer('{fill#f1=10<sup>3</sup>: x | unit=mm}', 'f1'), 'length', 1000)).toHaveProperty('notComparable');
  });
  it('lets an empty element agree with any selected label for no value', () => {
    const md = (sel: string) => `{choice#c1 sel=${sel}: o1=sans exigence | o2=sans performance | o3=EI30}`;
    expect(compare(answer(md('o2'), 'c1'), 'fire_two', null)).toEqual(AGREES);
    expect(compare(answer(md('o3'), 'c1'), 'fire_two', null, 'EI30')).toEqual(differs([], ['sans exigence']));
  });
});

describe('answerOf, what cannot be read as one answer', () => {
  const twice = (a: string, b: string) => answer(`{fill#f1${a}: x}\n\n{fill#f1${b}: x}\n`, 'f1');
  const unclear = { kind: 'unclear', reason: 'stands more than once in the article, with different answers' };
  it('reads every definition of an id', () => {
    expect(twice('=5', '=5')).toMatchObject({ kind: 'value', text: '5' });
    expect(twice('', '')).toMatchObject({ kind: 'open' });
    expect(twice('=5', '=6')).toEqual(unclear);
    expect(twice('', '=6')).toEqual(unclear);
    expect(compare(twice('=5', '=6'), 'wood', 5)).toEqual({ notComparable: unclear.reason });
  });
  it('takes a value of blanks as open', () => {
    expect(answer('{fill#f1=  : x}', 'f1')).toEqual({ kind: 'open', offered: [] });
    expect(answer('{prop#p1: x | value=  | unit=mm}', 'p1')).toEqual({ kind: 'open', offered: [] });
  });
  it('says that a construct cannot be read, and null only for an id that is not there', () => {
    const broken = { kind: 'unclear', reason: 'the definition in the article cannot be read' };
    expect(answer('{choice#c1: cork}', 'c1')).toEqual(broken);
    expect(answer('{fill#f1}', 'f1')).toEqual(broken);
    expect(answer(':::optional#x1 drop\n\n{fill#f1}\n\n:::\n', 'f1')).toEqual({ kind: 'open', offered: [] });
    // without its closing brace it is no construct, and core tells no id of it
    expect(answerOf(articleDoc('{fill#f1: x'), 'f1')).toBeNull();
  });
});

describe('labels that hold a number, or look as if they do', () => {
  const choice1 = (label: string, unit = '') => answer(`{prop#p1 sel=o1: X${unit} | o1=${label}}`, 'p1');
  it('reads a bare label in the unit of the property', () => {
    expect(compare(choice1('40'), 'acoustic', '40 dB', 40)).toEqual(AGREES);
    expect(compare(choice1('50.0'), 'length', 50)).toEqual(AGREES);
    expect(compare(choice1('0.50'), 'u', 0.5)).toEqual(AGREES);
    expect(compare(choice1('1,5'), 'u', 1.5)).toEqual(AGREES);
    expect(compare(choice1('40'), 'acoustic', 45)).toEqual(differs(['40 dB'], ['45 dB']));
    // without a unit on either side it stays a text
    expect(compare(choice1('50.0'), 'wood', 50)).toEqual(differs(['50.0'], ['50']));
  });
  it('agrees on equal texts before it reads a number', () => {
    expect(compare(choice1('93 cm'), 'length', '93 cm')).toEqual(AGREES);
    expect(compare(answer('{fill#f1=93 cm: x}', 'f1'), 'length', '93 cm')).toEqual(AGREES);
    expect(compare(answer('{prop#p1: x | op== | value=93 cm}', 'p1'), 'length', '93 cm', 930)).toEqual(AGREES);
    expect(compare(choice1('2 vantaux'), 'wood', '2 vantaux')).toEqual(AGREES);
    expect(compare(answer('{fill#f1=2 vantaux: x}', 'f1'), 'length', '2 vantaux')).toEqual(AGREES);
    // a number of the model is in its unit, whatever its digits
    expect(compare(choice1('93', ' | unit=cm'), 'width', 93)).toEqual(differs(['93 cm'], ['93 mm']));
    expect(compare(answer('{fill#f1=93: x | unit=cm}', 'f1'), 'width', 93)).toEqual(differs(['93 cm'], ['93 mm']));
  });
  it('takes what stands against a number as a unit only where it is one', () => {
    expect(compare(choice1('930x2115'), 'width', 930)).toEqual(differs(['930x2115'], ['930 mm']));
    expect(compare(choice1('3M'), 'width', 3)).toEqual(differs(['3M'], ['3 mm']));
    expect(compare(choice1('93cm'), 'width', 930)).toEqual(AGREES);
    expect(compare(choice1('40dB'), 'acoustic', 40)).toEqual(AGREES);
    expect(compare(choice1('40dB', ' | unit=dB'), 'wood', '40')).toMatchObject({ notComparable: 'the article is in dB and the model in no unit' });
  });
  it('tells no difference from a text with a number, of a property without unit', () => {
    expect(compare(choice1('930 mm'), 'wood', '93 cm')).toEqual({
      notComparable: "the article says '930 mm' and the model '93 cm', which is not read as a number without a unit of the property",
    });
    expect(compare(choice1('930 mm'), 'wood', 'chêne')).toEqual(differs(['930 mm'], ['chêne']));
  });
});

describe('differentValues', () => {
  it('writes and orders them as a comparison does, with one that the list lacks, and none last', () => {
    const fire = F.properties.get('fire')!;
    expect(differentValues(fire, null, values('fire', 'EI90', null, 'EI60', 'EI30', 'EI1 30', undefined))).toEqual(['EI₁ 30', 'EI₁ 60', 'EI90', '']);
    expect(differentValues(null, 'mm', values('width', 1030, 930, 930.0000001))).toEqual(['930 mm', '1030 mm']);
  });
});

describe('a unit of a label or of a fill', () => {
  const choice1 = (label: string, unit = '') => answer(`{prop#p1 sel=o1: X${unit} | o1=${label}}`, 'p1');
  it('counts however its capitals are, where it is that of the property or of the construct', () => {
    expect(compare(choice1('40db'), 'acoustic', 40)).toEqual(AGREES);
    expect(compare(choice1('40DB', ' | unit=dB'), 'acoustic', '40 dB')).toEqual(AGREES);
    expect(compare(choice1('3M'), 'width', 3000)).toEqual(differs(['3M'], ['3000 mm']));
    expect(compare(choice1('3M', ' | unit=m'), 'length', 3000)).toMatchObject({ agrees: false });
  });
  it('compares no number in a unit with the same digits of a property without one', () => {
    const why = { notComparable: 'the article is in cm and the model in no unit' };
    expect(compare(choice1('93', ' | unit=cm'), 'wood', '93')).toEqual(why);
    expect(compare(answer('{fill#f1=93: x | unit=cm}', 'f1'), 'wood', '93')).toEqual(why);
    expect(compare(choice1('93 cm'), 'wood', '93 cm')).toEqual(AGREES);
  });
});
