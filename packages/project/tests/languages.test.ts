// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The answers of two language files of an article: comparing them and carrying them over.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectChecks } from '../src/checks.ts';
import { indexArticles } from '../src/index-articles.ts';
import { compareAnswers, copyAnswers, numbersIn } from '../src/languages.ts';
import { parseOutline } from '../src/outline.ts';

const art = (lang: string, body: string) => `---\nspec_format: "1.0"\nid: "demo:1"\ntitle: T\nlang: ${lang}\nmain_lang: fr\n---\n\n## M {#materials}\n\n${body}\n`;
const diff = (fr: string, nl: string) => compareAnswers(art('fr', fr), art('nl', nl)).map((d) => `${d.kind} ${d.id}`);
const choice = (sel: string) => `{choice#c1${sel}: o1=EI 30* | o2=EI 60}`;
/** A choice as a table cell holds it. */
const cell = (sel: string) => choice(sel).replace('|', '\\|');
const fill = (v: string) => `{fill#f1${v}: e | unit=mm}`;
const prop = (head: string) => `{prop#p1${head}: N | o1=a* | o2=b | fill}`;
const variant = (id: string, flag: string) => `:::variant#${id} label="a sel b"${flag}\nV\n:::`;
const optional = (flag: string) => `:::optional#x1${flag}\nO\n:::`;

/** What is carried over from the French body to the Dutch one, which has to come back as `want`. */
function copied(fr: string, nl: string, want: string, left: string[] = []): void {
  const r = copyAnswers(art('fr', fr), art('nl', nl));
  expect(r.text).toBe(art('nl', want));
  expect(r.left.map((d) => `${d.kind} ${d.id}`)).toEqual(left);
}

describe('answers/', () => {
  const dir = join(import.meta.dirname, '../../../conformance/answers');
  const cases = readdirSync(dir).sort();
  const text = (name: string, file: string) => readFileSync(join(dir, name, file), 'utf8');
  it('holds the cases', () => expect(cases.length).toBeGreaterThanOrEqual(8));
  it.each(cases)('%s', (name) => {
    expect(compareAnswers(text(name, 'main.md'), text(name, 'translation.md'))).toEqual(JSON.parse(text(name, 'expected.json')));
  });
});

describe('compareAnswers', () => {
  it('reports a given answer that differs, also one that equals the default of the other', () => {
    expect(diff(choice(' sel=o2'), choice(' sel=o1'))).toEqual(['choice c1']);
    expect(diff(choice(' sel=o1'), choice(''))).toEqual(['choice c1']);
    expect(diff(choice(' sel=o2'), choice(' sel=o2'))).toEqual([]);
    expect(diff('{choice#c1 multi sel=o1,o2: o1=a | o2=b}', '{choice#c1 multi sel=o2,o1: o1=c | o2=d}')).toEqual([]);
  });

  it('compares numbers as numbers and does not compare words', () => {
    expect(numbersIn('1 000 · 1.000 · 1000 · 2,5 · 2.5 · 0.035')).toEqual(['1000', '1000', '1000', '2.5', '2.5', '0.035']);
    expect(numbersIn('1\u00a0000 · 1\u202f000,50 · 1.000.000 · -20 · EN 13501-1')).toEqual(['1000', '1000.5', '1000000', '-20', '13501', '1']);
    for (const power of ['10<sup>3</sup>', '10³']) expect(numbersIn(power)).toEqual(['10', '3']);
    for (const area of ['12 m²', '12 m<sup>2</sup>']) expect(numbersIn(area)).toEqual(['12', '2']);
    for (const fire of ['EI₁ 30', 'EI<sub>1</sub> 30', 'EI1 30']) expect(numbersIn(fire)).toEqual(['1', '30']);
    for (const fire of ['EI₁ 120', 'EI<sub>1</sub> 120', 'EI1 120']) expect(numbersIn(fire)).toEqual(['1', '120']);
    expect(numbersIn('13501-1')).toEqual(['13501', '1']);
    for (const range of ['10-20', '10 – 20', '10 à 20']) expect(numbersIn(range)).toEqual(['10', '20']);
    expect(numbersIn('-20 °C')).toEqual(['-20']);
    // one reading, with a unit or without: `1.000` is a thousand
    for (const thousand of ['=1000', '=1 000', '=1.000,0']) expect(diff(fill(thousand), fill('=1.000'))).toEqual([]);
    expect(diff(fill('=1.125'), fill('=1125'))).toEqual([]);
    expect(diff(fill('=1.125'), fill('=1,125'))).toEqual(['fill f1']);
    expect(numbersIn('1234.567 · 1.234.567 · 0.035.000')).toEqual(['1234.567', '1234567', '0', '35', '0']);
    expect(numbersIn('00.035 · 00 035 · 0 100 000')).toEqual(['0.035', '0', '35', '0', '100000']);
    expect(numbersIn('2,5 000 · 1.000 000')).toEqual(['2.5', '0', '1000', '0']);
    expect(diff('{fill#f1=1 000: e}', '{fill#f1=1.000: e}')).toEqual([]);
    expect(numbersIn('1\u2009000 · 1&nbsp;000 · 02.01.2027 · 1.2.3 · +/-5')).toEqual(['1000', '1000', '2', '1', '2027', '1', '2', '3', '5']);
    for (const cold of ['– 20 °C', '- 20 °C', '–20 °C', '-20 °C']) expect(numbersIn(cold)).toEqual(['-20']);
    expect(diff(fill('=0,035'), fill('=0,35'))).toEqual(['fill f1']);
    expect(diff(fill('=chêne'), fill('=eik'))).toEqual([]);
    expect(diff(fill('=120'), fill(''))).toEqual(['fill f1']);
    expect(diff(prop('=12'), prop('=13'))).toEqual(['prop p1']);
  });

  it('reports variants and optional parts', () => {
    const both = (a: string, b: string) => `${variant('v1', a)}\n\n${variant('v2', b)}`;
    expect(diff(both(' sel', ''), both('', ' sel'))).toEqual(['variant v1', 'variant v2']);
    expect(diff(optional(' keep'), optional(''))).toEqual(['optional x1']);
    expect(diff(optional(' keep'), optional(' drop'))).toEqual(['optional x1']);
  });

  it('reads constructs in tables, lists, callouts and parts', () => {
    const body = (sel: string) => `| A |\n|---|\n| ${cell(sel)} |\n\n- ${fill(sel && '=1')}\n\n> [!note] T\n> {choice#c2${sel}: o1=a \\| b | o2=c}\n\n${optional('')}`;
    expect(diff(body(' sel=o2'), body(''))).toEqual(['choice c1', 'fill f1', 'choice c2']);
  });

  it('does not report what only one of the files has, nor a measurement', () => {
    expect(diff(`${choice(' sel=o2')} {measure#m1 sel: x | unit=m2}`, 'Tekst {measure#m1: x | unit=m2}')).toEqual([]);
  });

  it('reads pending marks as rejected', () => {
    expect(diff(choice(' sel=o2'), `{++${choice(' sel=o1')}++} x`)).toEqual([]);
  });
});

describe('copyAnswers', () => {
  it('makes the answers equal and touches nothing else', () => {
    const nl = art('nl', `Tekst ${choice(' sel=o1')} en ${fill('')}. ^b1`);
    const r = copyAnswers(art('fr', `Texte ${choice(' sel=o2')} et ${fill('=120')}. ^b1`), nl);
    expect(r).toEqual({ text: nl.replace('sel=o1', 'sel=o2').replace('#f1', '#f1=120'), left: [] });
  });

  it('keeps CRLF, a byte order mark and front matter as written', () => {
    const nl = `\uFEFF${art('nl', `*  a\n   ${choice('')}`).replace('title: T', 'title:   "T"  # t').replaceAll('\n', '\r\n')}`;
    const r = copyAnswers(art('fr', choice(' sel=o2')), nl);
    expect(r).toEqual({ text: nl.replace('#c1', '#c1 sel=o2'), left: [] });
  });

  it('copies into a table cell, a list item, a callout and a part', () => {
    const body = (a: string, b: string) => `| A \\| B | ${cell(a)} |\n|---|---|\n| x | {prop#p1${b}: N \\| o1=a \\| o2=b \\| fill} |\n\n1) ${fill(b && '=2')}\n\n> [!note] T\n> a\n> {fill#f2${b && '=3'}: g}\n\n:::optional#x1\n${choice(a).replace('c1', 'c3')}\n:::`;
    copied(body(' sel=o2', '=7 sel=o2'), body('', ''), body(' sel=o2', '=7 sel=o2'));
  });

  it('sets the flags of variants and optional parts on the opening line only', () => {
    const both = (a: string, b: string, c: string) => `${variant('v1', a)}\n\n${variant('v2', b)}\n\n${optional(c)}`;
    copied(both('', ' sel', ' keep'), both(' sel', '', ''), both('', ' sel', ' keep'));
    copied(optional(' drop'), optional(' keep'), optional(' drop'));
    copied(optional(''), optional(' drop'), optional(' drop'), ['optional x1']);
  });

  it('never removes an answer that the main file does not give', () => {
    const own = `${choice(' sel=o1')} ${fill('=5')} ${prop('=5 sel=o1')}\n\n${optional(' keep')}`;
    copied(`${choice('')} ${fill('')} ${prop('')}\n\n${optional('')}`, own, own, ['choice c1', 'fill f1', 'prop p1', 'optional x1']);
    const multi = (sel: string) => `{choice#c1 multi${sel}: o1=a | o2=b}`;
    copied(multi(' sel='), multi(' sel=o1'), multi(' sel=o1'), ['choice c1']);
  });

  it('copies no value where one of the two is in words', () => {
    copied(fill('=chêne'), fill(''), fill(''), ['fill f1']);
    copied(fill('=chêne'), fill('=12'), fill('=12'), ['fill f1']);
    copied(fill('=120'), fill('=eik'), fill('=eik'), ['fill f1']);
    copied(prop('=chêne sel=o2'), prop(''), prop(' sel=o2'), ['prop p1']);
  });

  it('writes a value on one line, so that a table, a list and a callout stay whole', () => {
    const body = (v: string) => `| A | B |\n|---|---|\n| {fill#f1${v}: h} | z |\n\n- a\n  {fill#f2${v}: h}\n\n> [!note] T\n> {fill#f3${v}: h}`;
    const fr = ['f1', 'f2', 'f3'].map((id) => `{fill#${id}=\n12\n 500\n: h}`).join(' ');
    copied(fr, body(''), body('=12 500'));
    // nothing but a line break is no value
    copied('{fill#f1=\n: h}', fill('=5'), fill('=5'), ['fill f1']);
  });

  it('moves the selection within a group of variants', () => {
    const group = (a: string, b: string) => `${variant('v1', a)}\n\n${variant('v2', b)}`;
    copied(group('', ' sel'), group(' sel', ''), group('', ' sel'));
  });

  it('leaves a group of variants of which the main file selects none', () => {
    const two = (a: string, b: string, c: string, d: string) =>
      `${variant('v1', a)}\n\n${variant('v2', b)}\n\nTekst\n\n${variant('v3', c)}\n\n${variant('v4', d)}`;
    copied(two('', '', '', ' sel'), two(' sel', '', ' sel', ''), two(' sel', '', '', ' sel'), ['variant v1']);
    // nor when it selects one that the translation does not have
    copied(`${variant('v1', '')}\n\n${variant('v2', ' sel')}`, variant('v1', ' sel'), variant('v1', ' sel'), ['variant v1']);
  });

  it('keeps the selection of a group when the new one is inside a pending mark', () => {
    const group = (a: string, b: string) => `${variant('v1', a)}\n\n${variant('v2', b)}`;
    const nl = `${variant('v1', ' sel')}\n\n{--\n\n${variant('v2', '')}\n\n--}`;
    copied(group('', ' sel'), nl, nl, ['variant v1', 'variant v2']);
    // and a pending mark between two variants does not make two groups of them
    const marked = (a: string, c: string) => `${variant('v1', a)}\n\n{++\n\nNieuw\n\n++}\n\n${variant('v3', c)}`;
    copied(`${variant('v1', '')}\n\n${variant('v3', ' sel')}`, marked(' sel', ''), marked('', ' sel'));
  });

  it('leaves a construct inside a pending mark alone', () => {
    const marked = `{~~${choice(' sel=o1')}~>x~~} {--${optional(' keep').replace('\n', ' ')}--}`;
    copied(choice(' sel=o2'), marked, marked, ['choice c1']);
    const part = `{++\n\n${optional('')}\n\n++}`;
    copied(optional(' keep'), part, part);
  });

  it('keeps an empty answer as it is written when it copies the other', () => {
    copied(prop('=5'), prop('= sel='), prop('=5 sel='));
    copied(prop(' sel=o2'), prop('= sel='), prop('= sel=o2'));
  });

  it('does not select an option that the translation does not have', () => {
    copied('{choice#c1 sel=o3: o1=a | o2=b | o3+=c}', choice(''), choice(''), ['choice c1']);
  });
});

describe('projectChecks', () => {
  const outline = parseOutline("spec_format: '1.0'\ncode: DEMO\nlanguages: [fr, nl]\nlots:\n- key: lot-01\n  title: {fr: A}\n  children:\n  - article: demo:1\n");
  const answers = (files: { rel: string; text: string }[]) =>
    projectChecks(outline, indexArticles(files), (rel) => files.find((f) => f.rel === rel)?.text ?? null, []).filter((i) => i.code === 'W-ANSWER-LANG');

  it('reports it once for an article, on its main file', () => {
    const fr = { rel: 'lot-01/a.fr.md', text: art('fr', choice(' sel=o2')) };
    expect(answers([fr, { rel: 'lot-01/a.nl.md', text: art('nl', choice(' sel=o1')) }])).toEqual([expect.objectContaining({
      code: 'W-ANSWER-LANG', level: 'warning', article: 'demo:1', file: 'lot-01/a.fr.md',
      answers: [{ lang: 'nl', diffs: [{ kind: 'choice', id: 'c1' }] }],
    })]);
    expect(answers([fr])).toEqual([]);
  });
});
