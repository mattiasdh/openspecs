// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The value of a property on an element, and how texts and numbers are compared.
import { describe, expect, it } from 'vitest';
import { parseElements } from '../src/file.ts';
import type { ModelElement } from '../src/list.ts';
import { matchesText, numberIn, valueOf, type Kind } from '../src/values.ts';

const F = parseElements(`spec_format: '1.0'
properties:
  door_fire:
    values:
      'EI₁ 30':
      - EI30
      - EI1 30
    empty:
    - sans performance
  acoustic:
    unit: dB
  access:
`);

type Values = Record<string, string | number | boolean | null>;
const element = (kind: Kind) => (values: Values, model = 'n'): ModelElement =>
  ({ guid: 'g', model, kind, values: new Map(Object.entries(values)), notApplicable: new Set(), parts: null });
const door = element('door');
const wall = element('wall');
const zone = element('zone');

describe('matchesText', () => {
  it('takes accents however they are typed, and regex characters as they stand', () => {
    expect(matchesText('Métré_Contour*', 'Me\u0301tre\u0301_Contour (RDC)')).toBe(true);
    expect(matchesText('TR_(a+b).[x]*', 'tr_(a+b).[x] 1')).toBe(true);
    expect(matchesText('TR_*', 'STR_1')).toBe(false);
  });
  it('asks for the whole text without a star', () => {
    expect(matchesText('AR_Cloisons', 'ar_ cloisons')).toBe(true);
    expect(matchesText('AR', 'AR_Cloisons')).toBe(false);
    expect(matchesText('', '')).toBe(true);
    expect(matchesText('', 'a')).toBe(false);
  });
  it('lets a star stand for any characters, each piece in its turn', () => {
    expect(matchesText('a*b*c', 'a-b-c')).toBe(true);
    expect(matchesText('*b*', 'abc')).toBe(true);
    expect(matchesText('a*a', 'a')).toBe(false);
    expect(matchesText('a*b*b', 'ab')).toBe(false);
    expect(matchesText('a*c*b', 'abc')).toBe(false);
  });
  it('has no empty text for a star', () => {
    expect(matchesText('*', 'x')).toBe(true);
    expect(matchesText('*', '')).toBe(false);
    expect(matchesText('**', '  ')).toBe(false);
  });
});

describe('numberIn', () => {
  it('reads one decimal comma or point, and the unit of the property', () => {
    expect(numberIn('0,24', null)).toBe(0.24);
    expect(numberIn('0.240', null)).toBe(0.24);
    expect(numberIn('35 dB', 'dB')).toBe(35);
    expect(numberIn('35db', 'dB')).toBe(35);
    expect(numberIn(' -2.5 ', null)).toBe(-2.5);
    expect(numberIn('1234.567', null)).toBe(1234.567);
  });
  it('gives nothing for another unit, for a number that may be thousands, and for anything else', () => {
    expect(numberIn('35 dB', 'mm')).toBeNull();
    expect(numberIn('35 dB', null)).toBeNull();
    for (const text of ['1.000', '12.000', '-1.000', '1.000.000', '1 000', '1,2,3', '', 'EI 30', '.5', '1e3']) expect(numberIn(text, null)).toBeNull();
    expect(numberIn('1.000 mm', 'mm')).toBeNull();
  });
});

describe('valueOf', () => {
  it('gives the value of the list where a spelling names one', () => {
    expect(valueOf(F, door({ door_fire: 'ei1 30' }), 'door_fire')).toEqual({ state: 'value', text: 'EI₁ 30', number: null, known: true });
    expect(valueOf(F, door({ door_fire: 'EI2 30' }), 'door_fire')).toMatchObject({ text: 'EI2 30', known: false });
  });
  it('tells empty from unreadable', () => {
    expect(valueOf(F, door({ door_fire: null }), 'door_fire').state).toBe('empty');
    expect(valueOf(F, door({ door_fire: '  ' }), 'door_fire').state).toBe('empty');
    expect(valueOf(F, door({ door_fire: 'Sans  Performance' }), 'door_fire').state).toBe('empty');
    expect(valueOf(F, door({}), 'door_fire').state).toBe('unreadable');
    for (const property of ['storey', 'layer', 'id', 'access', 'width']) expect(valueOf(F, door({}), property).state).toBe('unreadable');
  });
  it('says where a property does not apply', () => {
    expect(valueOf(F, zone({}), 'renovation').state).toBe('none');
    expect(valueOf(F, wall({}), 'host_layer').state).toBe('none');
    expect(valueOf(F, wall({ width: 100 }), 'width').state).toBe('none');
    expect(valueOf(F, { ...door({ access: 'x' }), notApplicable: new Set(['access']) }, 'access').state).toBe('none');
  });
  it('knows which built-in property applies to which kind', () => {
    const all: Kind[] = ['wall', 'slab', 'roof', 'column', 'beam', 'stair', 'railing', 'curtain-wall', 'door', 'window', 'skylight', 'zone', 'object', 'other'];
    const applies = (property: string): Kind[] => all.filter((kind) => valueOf(F, element(kind)({}), property).state !== 'none');
    const openings: Kind[] = ['door', 'window', 'skylight'];
    const built: Kind[] = ['wall', 'slab', 'roof', 'column', 'beam'];
    const wide: Kind[] = ['column', 'beam', 'curtain-wall', 'door', 'window', 'skylight', 'object', 'other'];
    expect(applies('host_layer')).toEqual(openings);
    expect(applies('renovation')).toEqual(all.filter((k) => k !== 'zone'));
    expect(applies('build_up')).toEqual(built);
    expect(applies('thickness')).toEqual(built);
    expect(applies('width')).toEqual(wide);
    expect(applies('height')).toEqual(all.filter((k) => wide.includes(k) || k === 'wall' || k === 'railing'));
    for (const property of ['model', 'kind', 'id', 'layer', 'storey']) expect(applies(property)).toEqual(all);
  });
  it('always has a model and a kind', () => {
    expect(valueOf(F, door({}), 'kind')).toEqual({ state: 'value', text: 'door', number: null, known: true });
    expect(valueOf(F, door({}), 'model')).toMatchObject({ text: 'n' });
    expect(valueOf(F, door({}, ''), 'model').state).toBe('empty');
  });
  it('gives built-in texts as the model writes them', () => {
    expect(valueOf(F, door({ layer: ' AR_Cloisons ' }), 'layer')).toEqual({ state: 'value', text: ' AR_Cloisons ', number: null, known: true });
  });
  it('gives sizes in mm, to a tenth', () => {
    expect(valueOf(F, door({ width: 930.0000001 }), 'width')).toEqual({ state: 'value', text: '930', number: 930, known: true });
    expect(valueOf(F, wall({ thickness: 12.46 }), 'thickness')).toMatchObject({ text: '12.5', number: 12.5 });
  });
  it('takes the noise of a float out of a declared number', () => {
    expect(valueOf(F, door({ acoustic: 930.0000001 }), 'acoustic')).toEqual({ state: 'value', text: '930', number: 930, known: true });
    expect(valueOf(F, door({ acoustic: 0.1 + 0.2 }), 'acoustic')).toMatchObject({ text: '0.3', number: 0.3 });
  });
  it('leaves a whole number as it is, however long', () => {
    expect(valueOf(F, door({ access: 5412345678908 }), 'access')).toEqual({ state: 'value', text: '5412345678908', number: 5412345678908, known: true });
  });
  it('takes the number of a declared property from a number or a text', () => {
    expect(valueOf(F, door({ acoustic: 35 }), 'acoustic')).toMatchObject({ text: '35', number: 35 });
    expect(valueOf(F, door({ acoustic: '35 dB' }), 'acoustic')).toMatchObject({ text: '35 dB', number: 35 });
    expect(valueOf(F, door({ access: '0,24' }), 'access')).toMatchObject({ text: '0,24', number: 0.24 });
    expect(valueOf(F, door({ access: '1.000' }), 'access')).toMatchObject({ text: '1.000', number: null });
    expect(valueOf(F, door({ door_fire: 30 }), 'door_fire')).toEqual({ state: 'value', text: '30', number: null, known: false });
    expect(valueOf(F, door({ access: false }), 'access')).toEqual({ state: 'value', text: 'false', number: null, known: true });
  });
});
