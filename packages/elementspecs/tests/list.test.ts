// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The JSON list of model elements: what is read, and what is refused with its place.
import { describe, expect, it } from 'vitest';
import { ElementListError, parseElements, readElementList, valueOf } from '../src/index.ts';

const F = parseElements(`spec_format: '1.0'
models:
- key: n
- key: s
properties:
  door_fire:
  door_material:
  access:
`);

const DOOR = {
  guid: '1A2B', model: 'n', kind: 'door',
  values: { id: '32_Pi_07', layer: 'AR_Cloisons', width: 930, height: 2115, door_fire: 'EI1 30', access: null },
  not_applicable: ['floor_finish'],
};
const WALL = {
  guid: '3C4D', model: 'n', kind: 'wall', values: { build_up: 'Métré_Contour carrelage' },
  parts: [{ material: 'Carrelage mural', thickness: 8 }, {}],
};

const list = (...elements: unknown[]): string => JSON.stringify({ spec_format: '1.0', elements });

describe('what is read', () => {
  it('gives the elements with their values and layers', () => {
    const [door, wall] = readElementList(list(DOOR, WALL), F);
    expect(door).toEqual({
      guid: '1A2B', model: 'n', kind: 'door', values: new Map(Object.entries(DOOR.values)), notApplicable: new Set(['floor_finish']), parts: null,
    });
    expect(wall!.notApplicable).toEqual(new Set());
    expect(wall!.parts).toEqual([{ material: 'Carrelage mural', thickness: 8 }, { material: null, thickness: null }]);
  });
  it('takes an element without a model, values or parts', () => {
    const [e] = readElementList(list({ guid: 'a', kind: 'zone', parts: null }), F);
    expect(e).toEqual({ guid: 'a', model: '', kind: 'zone', values: new Map(), notApplicable: new Set(), parts: null });
    expect(valueOf(F, e!, 'id').state).toBe('unreadable');
  });
  it('passes over what it does not know', () => {
    const text = JSON.stringify({
      spec_format: '1.3', generator: 'x',
      elements: [{ ...DOOR, quantities: { area: 2 }, values: { other_file: 'x', nested: { a: 1 } } }],
    });
    expect(readElementList(`\uFEFF${text}`, F)[0]!.values).toEqual(new Map([['other_file', 'x']]));
  });
  it('takes each renovation status, empty included', () => {
    for (const renovation of ['new', 'existing', 'demolish', '', null]) {
      expect(readElementList(list({ ...DOOR, values: { renovation } }), F)[0]!.values.get('renovation')).toBe(renovation);
    }
  });
  it('takes one guid in two models', () => {
    expect(readElementList(list(DOOR, { ...DOOR, model: 's' }), F)).toHaveLength(2);
  });
});

describe('what is refused', () => {
  const values = (v: Record<string, unknown>): string => list({ ...DOOR, values: v });
  it.each([
    ['not json', 'not valid JSON'],
    ['[]', 'the list must be an object'],
    [JSON.stringify({ spec_format: '2.0', elements: [] }), 'spec_format'],
    [JSON.stringify({ elements: [] }), 'spec_format'],
    [JSON.stringify({ spec_format: '1.0' }), 'elements must be a list'],
    [list(7), 'elements[0] must be an object'],
    [list({ ...DOOR, guid: undefined }), 'elements[0].guid'],
    [list({ ...DOOR, guid: '' }), 'elements[0].guid'],
    [list({ ...DOOR, kind: 'porte' }), 'elements[0].kind'],
    [list({ ...DOOR, model: 'x' }), "model 'x'"],
    [list(DOOR, DOOR), 'stands twice'],
    [values({ width: 'wide' }), 'elements[0].values.width'],
    [values({ renovation: 'New' }), 'elements[0].values.renovation'],
    [values({ renovation: false }), 'elements[0].values.renovation'],
    [list(WALL, { ...DOOR, values: { height: '2115' } }), 'elements[1].values.height'],
    [values({ layer: ['a'] }), 'elements[0].values.layer'],
    [values({ door_fire: {} }), 'elements[0].values.door_fire'],
    [list({ ...DOOR, values: 'x' }), 'elements[0].values'],
    ['{"spec_format":"1.0","elements":[{"guid":"a","kind":"door","values":{"width":1e999}}]}', 'elements[0].values.width'],
    [list({ ...DOOR, not_applicable: 'x' }), 'elements[0].not_applicable'],
    [list({ ...DOOR, not_applicable: [1] }), 'elements[0].not_applicable[0]'],
    [list({ ...WALL, parts: {} }), 'elements[0].parts'],
    [list({ ...WALL, parts: [{ material: 3 }] }), 'elements[0].parts[0].material'],
    [list({ ...WALL, parts: [{ thickness: '8' }] }), 'elements[0].parts[0].thickness'],
  ])('%s', (text, words) => {
    expect(() => readElementList(text, F)).toThrow(ElementListError);
    expect(() => readElementList(text, F)).toThrow(words);
  });

  it.each<[Record<string, unknown>, string]>([
    [{ values: { width: 'wide' } }, 'elements[1].values.width (guid 9Z, model s) must be a number'],
    [{ model: undefined, kind: 'porte' }, 'elements[1].kind (guid 9Z) must be a kind'],
    [{ model: 'x' }, "elements[1].model (guid 9Z, model x) is model 'x'"],
    [{ parts: [{ material: 3 }] }, 'elements[1].parts[0].material (guid 9Z, model s) must be a text'],
  ])('names the element: %j', (more, words) => {
    expect(() => readElementList(list(WALL, { ...DOOR, guid: '9Z', model: 's', ...more }), F)).toThrow(words);
  });
  it('names one that stands twice', () => {
    expect(() => readElementList(list({ ...DOOR, model: 's' }, { ...DOOR, model: 's' }), F))
      .toThrow(`element list: elements[1].guid (guid ${DOOR.guid}, model s) stands twice in one model`);
  });
});
