// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What an article answers, and how that compares with the values of the model.
import { describe, expect, it } from 'vitest';
import { answerOf, articleDoc, compareAnswer, type Answer } from '../src/article.ts';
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
    expect(answer(ARTICLE, 'c1')).toEqual({ kind: 'options', selected: ['EI₁ 30min', 'EI₁ 60min'], offered });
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
    expect(answer('{prop#p3 sel=o2: R | o1=A1 | o2=B}', 'p3')).toEqual({ kind: 'options', selected: ['B'], offered: ['A1', 'B'] });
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
    expect(compare(a, 'wood', 'Frêne', 'CHÊNE', 'aulne')).toEqual(differs([], ['Frêne', 'aulne'].sort()));
  });
  it('compares numbers as numbers', () => {
    const a = answer('{choice#c1 sel=o1,o2: o1=35 dB | o2=40}', 'c1');
    expect(compare(a, 'acoustic', 35, '40 dB')).toEqual(AGREES);
    expect(compare(a, 'acoustic', 45, '35', 9)).toEqual(differs(['40'], ['9 dB', '45 dB']));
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
  it('reads a number of the article with its decimal point', () => {
    expect(compare(answer('{fill#f1=1.125: x | unit=m}', 'f1'), 'length', 1125)).toEqual(AGREES);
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
