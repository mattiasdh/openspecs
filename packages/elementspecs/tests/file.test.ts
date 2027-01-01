// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `_elements.yaml` as text: the shared cases (conformance/elements, 0xx), and what they do not show.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ElementsError, parseElements } from '../src/index.ts';

const DIR = join(import.meta.dirname, '../../../conformance/elements');
const CASES = readdirSync(DIR).filter((name) => name.startsWith('0')).sort();
const read = (name: string, file: string): string => readFileSync(join(DIR, name, file), 'utf8');

/** What `expected.json` of a case holds. */
function outcome(text: string): { issues: string[]; where?: string; unread?: string[] } {
  try {
    const { unread } = parseElements(text);
    if (!unread.length) return { issues: [] };
    return { issues: ['W-ELEM-KEY'], unread: unread.map(({ where, key }) => (where ? `${where}.${key}` : key)) };
  } catch (e) {
    if (!(e instanceof ElementsError)) throw e;
    return { issues: [e.code], where: e.where };
  }
}

const HEAD = "spec_format: '1.0'\n";
const ONE_LINK = `${HEAD}links:\n- key: door\n  article: demo:55-10\n  elements:\n    kind: door\n`;
const withExclude = (value: string): string => `${HEAD}properties:\n  access:\nlimits:\n- exclude:\n    access: ${value}\n`;

describe('the shared cases', () => {
  it('are there', () => expect(CASES.length).toBe(30));
  it.each(CASES)('%s', (name) => expect(outcome(read(name, '_elements.yaml'))).toEqual(JSON.parse(read(name, 'expected.json'))));
});

describe('what is read', () => {
  it("takes '' in a condition on 'model': an element without one", () => {
    const text = `${HEAD}models:\n- key: a\nlimits:\n- exclude:\n    model: ''\n`;
    expect(parseElements(text).limits[0]!.exclude.get('model')).toEqual(['']);
  });

  it('leaves out nothing but gives empty lists', () => {
    expect(parseElements(HEAD)).toEqual({ models: [], properties: new Map(), limits: [], defaults: new Map(), links: [], withoutModel: [], unread: [] });
  });
  it('gives a property with its programs and spellings', () => {
    const f = parseElements(read('002-full-example', '_elements.yaml'));
    expect(f.properties.get('door_fire')).toMatchObject({
      programs: { archicad: 'Properties/Fire rating', ifc: 'Pset_*Common.FireRating' }, empty: [], unit: null, dataType: null,
    });
    expect(f.properties.get('door_fire')!.values!.get('EI₁ 60')).toEqual(['EI60', 'EI1 60', 'EI₁ 60min']);
    expect(f.properties.get('access')!.values).toBeNull();
    expect(f.links[0]).toMatchObject({ key: 'door-wood', group: null, part: null, split: ['door_fire', 'width'], quantity: null });
    expect(f.links[0]!.check).toEqual(new Map([['door_fire', 'c37']]));
  });
  it('keeps the text as written', () => {
    const f = parseElements(`${HEAD}limits:\n- exclude:\n    storey: 01\n    id: 03*\n    layer:\n    - no\n    - 1.10\n`);
    expect([...f.limits[0]!.exclude]).toEqual([['storey', ['01']], ['id', ['03*']], ['layer', ['no', '1.10']]]);
  });
  it('reads a file of Windows', () => expect(parseElements("\uFEFFspec_format: '1.0'\r\nlinks:\r\n").links).toEqual([]));
  it('takes a link for no supplement unless it says so', () => {
    const supplement = (line: string): boolean => parseElements(ONE_LINK + line).links[0]!.supplement;
    expect([supplement(''), supplement('  supplement: false\n'), supplement('  supplement: true\n')]).toEqual([false, false, true]);
    expect(parseElements(`${ONE_LINK}  supplement: true\n`).unread).toEqual([]);
  });
  it('gives one article as a list', () => expect(parseElements(ONE_LINK).links[0]!.articles).toEqual(['demo:55-10']));
  it('tells "no value" from "left out"', () => {
    expect(parseElements(withExclude("''")).limits[0]!.exclude.get('access')).toEqual(['']);
    expect(() => parseElements(withExclude(''))).toThrow(/limits\[0\]\.exclude\.access/);
  });
  it('names the file and the place in a message', () => {
    expect(() => parseElements(`${ONE_LINK}  split:\n  - colour\n`)).toThrow(/^_elements\.yaml: links\[0\] \(door\)\.split\[0\] names /);
  });
});

describe('keys', () => {
  it('collects those that are not read, but for those of a property', () => {
    const body = `x: 1\nmodels:\n- key: a\n  file: a.ifc\nlimits:\n- exclude:\n    kind: zone\n  because: x\nproperties:\n  fire:\n    revit: Fire\n    note:\n      by: me\n`;
    const link = 'links:\n- key: tiles\n  article: demo:1\n  elements:\n    kind: wall\n  parts:\n    material: Tile*\nwithout_model:\n- code: 01*\n  why: x\n';
    expect(parseElements(HEAD + body + link).unread).toEqual([
      { where: '', key: 'x' },
      { where: 'models[0]', key: 'file' },
      { where: 'limits[0]', key: 'because' },
      { where: 'links[0]', key: 'parts', link: 'tiles' },
      { where: 'without_model[0]', key: 'why' },
    ]);
  });
  it('takes a code as the text it is', () => {
    const codes = parseElements(`${HEAD}properties:\n  code:\n    values:\n      1.1:\n      1.10:\n      01:\n      '1':\n`).properties.get('code')!.values!;
    expect([...codes.keys()]).toEqual(['1.1', '1.10', '01', '1']);
  });
  it.each([['1', "'1'"], ["'1.10'", '1.10'], ['no', "'no'"], ['yes', 'Yes'], ['no', 'false'], ['null', '~']])('refuses one key twice: %s and %s', (a, b) => {
    const values = `      ${a}:\n      - a\n      ${b}:\n      - b\n`;
    expect(outcome(`${HEAD}properties:\n  code:\n    values:\n${values}`)).toEqual({ issues: ['E-ELEM'], where: 'line 7' });
  });
});

describe('the place of a refusal', () => {
  const refused = (body: string): ElementsError => {
    try {
      parseElements(HEAD + body);
    } catch (e) {
      return e as ElementsError;
    }
    throw new Error('the file is read');
  };
  const links = (second: string): string => `links:\n- key: a\n  article: demo:1\n  elements:\n    kind: door\n- key: door-wood\n  article: demo:2\n${second}`;

  it('names the link by its key, and the line', () => {
    const e = refused(links('  elements:\n'));
    expect([e.where, e.line, e.message]).toEqual(['links[1].elements', 9, '_elements.yaml: links[1] (door-wood).elements needs at least one condition']);
  });
  it.each([
    ['a value deep in a list', links('  elements:\n    layer:\n    - AR\n    -\n'), 12],
    ['a key that is not there: the line of what holds it', 'models:\n- key: a\n- title: b\n', 4],
    ['a name with a dot', "properties:\n  a.b:\n    unit: m\n    data_type: x\n", 5],
    ['a text that is no YAML', 'links:\n  - a\n - b\n', 4],
  ])('%s', (_, body, line) => expect(refused(body).line).toBe(line));
  it('has no line for the file as a whole', () => {
    expect(() => parseElements('links:\n')).toThrow(expect.objectContaining({ line: null }));
  });
});

describe('conditions', () => {
  it.each(['new', 'existing', 'demolish', "''", "'*'"])('takes renovation %s', (v) => {
    expect(outcome(`${HEAD}defaults:\n  renovation: ${v}\n`)).toEqual({ issues: [] });
  });
  it.each(['930', '92.5', '-5', "''", "'*'", '9*'])('takes width %s', (v) => {
    expect(outcome(`${HEAD}defaults:\n  width: ${v}\n`)).toEqual({ issues: [] });
  });
  it.each(['930 mm', 'wide', '92,5', '930.0', '92.55'])('refuses thickness %s, which no element can have', (v) => {
    expect(outcome(`${HEAD}defaults:\n  thickness: ${v}\n`)).toEqual({ issues: ['E-ELEM'], where: 'defaults.thickness' });
  });
  it('takes a pattern where the list holds no such value', () => {
    expect(outcome(`${HEAD}properties:\n  fire:\n    values:\n      A:\ndefaults:\n  kind: curtain*\n  fire: B*\n`)).toEqual({ issues: [] });
  });
});

describe('what is refused', () => {
  it.each([
    ['defaults.renovation', 'defaults:\n  renovation: nieuw\n'],
    ['defaults.kind', "defaults:\n  kind: ''\n"],
    ['defaults.layer[1]', 'defaults:\n  layer:\n  - AR\n  -\n'],
    ['limits[0].exclude', 'limits:\n- reason:\n    fr: Rien\n'],
    ['links[0].elements', 'links:\n- key: a\n  article: demo:1\n'],
    ['links[0].part', 'links:\n- key: a\n  article: demo:1\n  elements:\n    kind: wall\n  part:\n'],
    ['links[0].key', 'links:\n- article: demo:1\n'],
    ['links[0].article[0]', 'links:\n- key: a\n  article:\n  -\n'],
    ['links[0].split[0]', 'links:\n- key: a\n  article: demo:1\n  elements:\n    kind: wall\n  split:\n  - material\n'],
    ['links[0].check.colour', 'links:\n- key: a\n  article: demo:1\n  elements:\n    kind: wall\n  check:\n    colour: c1\n'],
    ['links[0].supplement', 'links:\n- key: a\n  article: demo:1\n  elements:\n    kind: wall\n  supplement:\n'],
    ['models[0].key', 'models:\n- title: Annex\n'],
    ['properties.a.ifc', 'properties:\n  a:\n    ifc:\n    - Demo.A\n'],
    ['without_model[0]', 'without_model:\n- note: nothing\n'],
    ['', '- a\n'],
  ])('%s', (where, body) => {
    // a file that is a list holds no `spec_format` to put before it
    expect(outcome(where ? HEAD + body : body)).toEqual({ issues: ['E-ELEM'], where });
  });
});
