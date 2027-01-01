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

function outcome(text: string): { issues: string[]; where?: string } {
  try {
    parseElements(text);
    return { issues: [] };
  } catch (e) {
    if (!(e instanceof ElementsError)) throw e;
    return { issues: [e.code], where: e.where };
  }
}

const HEAD = "spec_format: '1.0'\n";
const ONE_LINK = `${HEAD}links:\n- key: door\n  article: demo:55-10\n  elements:\n    kind: door\n`;
const withExclude = (value: string): string => `${HEAD}properties:\n  access:\nlimits:\n- exclude:\n    access: ${value}\n`;

describe('the shared cases', () => {
  it('are there', () => expect(CASES.length).toBe(25));
  it.each(CASES)('%s', (name) => expect(outcome(read(name, '_elements.yaml'))).toEqual(JSON.parse(read(name, 'expected.json'))));
});

describe('what is read', () => {
  it("takes '' in a condition on 'model': an element without one", () => {
    const text = `${HEAD}models:\n- key: a\nlimits:\n- exclude:\n    model: ''\n`;
    expect(parseElements(text).limits[0]!.exclude.get('model')).toEqual(['']);
  });

  it('leaves out nothing but gives empty lists', () => {
    expect(parseElements(HEAD)).toEqual({ models: [], properties: new Map(), limits: [], defaults: new Map(), links: [], withoutModel: [] });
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
  it('gives one article as a list', () => expect(parseElements(ONE_LINK).links[0]!.articles).toEqual(['demo:55-10']));
  it('tells "no value" from "left out"', () => {
    expect(parseElements(withExclude("''")).limits[0]!.exclude.get('access')).toEqual(['']);
    expect(() => parseElements(withExclude(''))).toThrow(/limits\[0\]\.exclude\.access/);
  });
  it('names the file and the place in a message', () => {
    expect(() => parseElements(`${ONE_LINK}  split:\n  - colour\n`)).toThrow(/^_elements\.yaml: links\[0\]\.split\[0\] names /);
  });
});

describe('conditions', () => {
  it.each(['new', 'existing', 'demolish', "''", "'*'"])('takes renovation %s', (v) => {
    expect(outcome(`${HEAD}defaults:\n  renovation: ${v}\n`)).toEqual({ issues: [] });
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
    ['models[0].key', 'models:\n- title: Annex\n'],
    ['properties.a.ifc', 'properties:\n  a:\n    ifc:\n    - Demo.A\n'],
    ['without_model[0]', 'without_model:\n- note: nothing\n'],
    ['', '- a\n'],
  ])('%s', (where, body) => {
    // a file that is a list holds no `spec_format` to put before it
    expect(outcome(where ? HEAD + body : body)).toEqual({ issues: ['E-ELEM'], where });
  });
});
