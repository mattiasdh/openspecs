// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The view by element, where the shared case (conformance/elements/230-by-element) does not show it.
import { describe, expect, it } from 'vitest';
import { compareModel, elementTypes, parseElements, readElementList, type Layer } from '../src/index.ts';

const TEXT = "---\nspec_format: '1.0'\nid: demo:x\n---\n\n## Description {#scope}\n\nT.\n";

function view(links: string, elements: unknown[]) {
  const file = parseElements(`spec_format: '1.0'\nlinks:\n${links}`);
  const list = readElementList(JSON.stringify({ spec_format: '1.0', elements }), file);
  const articles = ['x', 'y'].map((id) => ({ id: `demo:${id}`, code: id, title: id, file: `${id}.fr.md`, text: TEXT }));
  return elementTypes(file, list, compareModel(file, articles, list));
}

const link = (key: string, article: string, more = ''): string => `- key: ${key}\n  article: demo:${article}\n  elements:\n    kind: wall\n${more}`;
const PART = '  part:\n    material: brick\n';
const wall = (guid: string, parts: unknown, values: object = { id: 'a' }) => ({ guid, kind: 'wall', values, parts });
const says = (layers: readonly Layer[] | null) => layers?.map((l) => [l.state, l.articles.map((a) => a.article)]);

describe('elementTypes', () => {
  it('says nothing of the other layers where an article describes the element as a whole', () => {
    const [type] = view(link('k', 'x') + link('l', 'y', PART), [wall('1', [{ material: 'brick' }, { material: 'glue' }])]);
    expect(type!.makeUps[0]!.articles.map((a) => a.article)).toEqual(['demo:x']);
    expect(says(type!.makeUps[0]!.layers)).toEqual([['described', ['demo:y']], [null, []]]);
  });

  it('leaves out the layers where no link takes one', () => {
    const [type] = view(link('k', 'x'), [wall('1', [{ material: 'brick' }]), wall('2', null)]);
    expect(type!.makeUps).toHaveLength(1);
    expect(type!.makeUps[0]).toMatchObject({ layers: null, state: 'described' });
  });

  it('keeps an element open that only a supplement reaches by a layer', () => {
    const [type] = view(link('k', 'x', `  supplement: true\n${PART}`), [wall('1', [{ material: 'brick' }, { material: 'glue' }])]);
    expect(type!.makeUps[0]!.state).toBe('open');
    expect(says(type!.makeUps[0]!.layers)).toEqual([[null, ['demo:x']], [null, []]]);
  });

  it('calls an article a supplement only where no other link leads to it', () => {
    const [type] = view(link('k', 'x', '  supplement: true\n') + link('l', 'x'), [wall('1', null)]);
    expect(type!.makeUps[0]!.articles).toMatchObject([{ article: 'demo:x', supplement: false }]);
  });

  it('divides one layer link by thickness without listing a layer twice', () => {
    const parts = [{ material: 'brick', thickness: 100 }, { material: 'brick', thickness: 50 }];
    const [type] = view(link('k', 'x', `${PART}  split:\n  - thickness\n`), [wall('1', parts)]);
    expect(type!.makeUps[0]!.layers!.map((l) => l.articles.map((a) => a.posts.map((p) => p.label)))).toEqual([[['100 mm']], [['50 mm']]]);
  });

  it('names what is not divided beside a sub-post', () => {
    const two = link('k', 'x', '  group: g\n  split:\n  - width\n').replace('kind: wall', 'kind: door\n    layer: a') + link('l', 'x', '  group: g\n').replace('kind: wall', 'kind: door');
    const door = (guid: string, layer: string) => ({ guid, kind: 'door', values: { id: 'd', layer, width: 930 } });
    const [type] = view(two, [door('1', 'b'), door('2', 'a')]);
    expect(type!.makeUps.map((m) => m.articles[0]!.posts.map((p) => p.letter))).toEqual([['A', null]]);
  });

  it('rounds a thickness as the sub-posts do', () => {
    const parts = (thickness: number) => [{ material: 'brick', thickness }];
    const [type] = view(link('k', 'x', PART), [wall('1', parts(100.00000001)), wall('2', parts(100))]);
    expect(type!.makeUps.map((m) => m.layers![0]!.thickness)).toEqual([100]);
  });

  it('takes two spellings of a material for one', () => {
    const [type] = view(link('k', 'x', PART), [wall('1', [{ material: 'Brick' }]), wall('2', [{ material: 'brick' }])]);
    expect(type!.makeUps.map((m) => m.elements.length)).toEqual([2]);
  });

  it('gathers no element twice, and orders by Element ID', () => {
    const types = view(link('k', 'x'), [wall('1', null, { id: 'b' }), wall('2', null, {}), wall('3', null), wall('4', null, { id: 'b' })]);
    expect(types.map((t) => [t.id, t.makeUps[0]!.elements.length])).toEqual([['a', 1], ['b', 2], [undefined, 1]]);
  });
});
