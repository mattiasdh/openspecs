// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rules that come along with an article, from the `_elements.yaml` of a mother to that of a project.
import { describe, expect, it } from 'vitest';
import { bringRules, ElementsError, parseElements } from '../src/index.ts';

const HEAD = `spec_format: '1.0'

# What tells doors apart
properties:
  # as the model has it
  fire:
    archicad: General/Fire
    values:
      EI 30: [EI30]   # one spelling
      '1.10':
      - no
    # more spellings to come

  access:
    archicad: Doors/Access

limits:
- exclude:
    layer: TR_*

`;
const A = `# The doors
- key: a
  article: demo:a
  elements:
    kind: door
    id: 01*        # as on the plans
    access: no
  # until the model has more
`;
const B = `- key: b
  article:
  - demo:b
  - demo:b2
  elements:
    kind: window
  split: [fire, width]
`;
const C = `# The walls
- key: c
  article: demo:c
  elements: {kind: wall}
  check:
    access: c1
`;
const TAIL = `
# Not drawn
without_model:
- article: demo:site
`;
const MOTHER = `${HEAD}links:   # by library\n# Demo library\n\n${A}\n${B}\n# Walls and floors\n\n${C}${TAIL}`;
const bring = (project: string | null, ...articles: string[]) => bringRules(MOTHER, project, articles.map((a) => `demo:${a}`));
/** The text after copying one article after another. */
const after = (project: string | null, articles: string, mother = MOTHER): string | null =>
  [...articles].reduce((text, a) => bringRules(mother, text, [`demo:${a}`]).text ?? text, project);
const keys = (text: string | null): string[] => parseElements(text!).links.map((l) => l.key);
const OWN = "spec_format: '1.0'\nlinks:\n- key: own\n  article: demo:own\n  elements:\n    kind: slab\n";

function refused(mother: string, project: string | null, article = 'demo:a'): ElementsError {
  try {
    bringRules(mother, project, [article]);
  } catch (e) {
    if (e instanceof ElementsError) return e;
    throw e;
  }
  throw new Error('not refused');
}

describe('a project without the file', () => {
  it('gets that of the mother, with the links of the article only', () => {
    expect(bring(null, 'a')).toEqual({ text: `${HEAD}links:   # by library\n# Demo library\n\n${A}${TAIL}`, links: ['a'], kept: [] });
  });
  it('gets a link whole, also when it names other articles', () => {
    expect(bring(null, 'b2').text).toBe(`${HEAD}links:   # by library\n# Demo library\n\n${B}${TAIL}`);
  });
  it('gets no models', () => {
    const r = bringRules(MOTHER.replace('\n# What', '\n# The models\nmodels:\n- key: main\n\n# What'), null, ['demo:a']);
    expect(r.text).toBe(bring(null, 'a').text);
  });
  it('gets nothing when no rule names the article', () => {
    expect(bring(null, 'x')).toEqual({ text: null, links: [], kept: [] });
    expect(bringRules("spec_format: '1.0'\n", null, ['demo:a']).text).toBeNull();
  });
  it('keeps the line ends and the byte order mark', () => {
    const windows = (s: string): string => `\uFEFF${s.replaceAll('\n', '\r\n')}`;
    expect(bringRules(windows(MOTHER), null, ['demo:a']).text).toBe(windows(bring(null, 'a').text!));
  });
});

describe('the place of a link', () => {
  it('is between two others, as in the mother', () => {
    expect(after(null, 'acb')).toBe(`${HEAD}links:   # by library\n# Demo library\n\n${A}\n${B}\n${C}${TAIL}`);
  });
  it.each(['acb', 'bac', 'bca', 'cab', 'cba'])('does not depend on the order of copying: %s', (order) => {
    expect(after(null, order)).toBe(after(null, 'abc'));
    expect(after("spec_format: '1.0'\n", order)).toBe(after("spec_format: '1.0'\n", 'abc'));
    expect(after(OWN, order)).toBe(after(OWN, 'abc'));
    expect(bring(null, ...order).text).toBe(after(null, 'abc'));
  });
  it('is the same when the mother ends without a line end', () => {
    const mother = MOTHER.slice(0, -TAIL.length - 1);
    for (const order of ['acb', 'bca', 'cba']) expect(after(null, order, mother)).toBe(after(null, 'abc', mother));
  });
  it('leaves the links of the project where they are', () => {
    const own = '- key: own\n  article: demo:own\n  elements:\n    kind: slab\n';
    const project = after(null, 'ac')!.replace('\n# The walls', `${own}\n# The walls`);
    expect(keys(after(project, 'b'))).toEqual(['a', 'own', 'b', 'c']);
    expect(after(project, 'b')!.replace(`\n${B}`, '')).toBe(project);
    expect(keys(after(OWN, 'ba'))).toEqual(['own', 'a', 'b']);
  });
});

describe('a project with the file', () => {
  it('gets the links with the properties that they name, and nothing else', () => {
    const r = bring(OWN, 'a');
    expect(r).toMatchObject({ links: ['a'], kept: [] });
    expect(r.text).toBe(OWN.replace('links:\n', '\nproperties:\n  access:\n    archicad: Doors/Access\nlinks:\n') + `\n${A}`);
  });
  it('gets properties in the order of the mother, each with its comments', () => {
    const fire = HEAD.slice(HEAD.indexOf('  # as the'), HEAD.indexOf('\n  access:'));
    expect(after(OWN, 'ab')).toContain(`properties:\n${fire}\n  access:\n    archicad: Doors/Access\n`);
    expect(after(OWN, 'ba')).toBe(after(OWN, 'ab'));
  });
  it('takes them at its own indent and line ends, without a last line end', () => {
    const own = "\uFEFFspec_format: '1.0'\r\nproperties:\r\n    mine:\r\n        ifc: Pset_X.Y\r\nlinks:\r\n  - key: own\r\n    article: demo:own\r\n    elements:\r\n      kind: slab";
    const text = bring(own, 'a').text!;
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
    expect(text).toBe(own.replace('\r\nlinks:', '\r\n\r\n    access:\r\n      archicad: Doors/Access\r\nlinks:') + `\n\n${A}`.replace(/^(?=.)/gm, '  ').replaceAll('\n', '\r\n'));
  });
  it.each(['links: []  # none yet\nproperties: {}\n', 'links:\nproperties:\n', 'links: ~\n', '', 'without_model:\n- article: demo:z\n'])('fills what is empty or not there: %j', (rest) => {
    const text = after(`spec_format: '1.0'\n${rest}`, 'ba')!;
    expect(keys(text)).toEqual(['a', 'b']);
    expect([...parseElements(text).properties.keys()]).toEqual(['fire', 'access']);
    expect(text).not.toMatch(/\[\]|\{\}|~/);
    if (rest.includes('#')) expect(text).toMatch(/^links: +# none yet\n/m);
  });
  it.each(['links: # none yet\nproperties: # none\n', 'properties:   # none\nlinks:  # none yet\n'])('fills what holds only a comment, which stays: %j', (rest) => {
    const text = after(`spec_format: '1.0'\n${rest}`, 'ba')!;
    expect(keys(text)).toEqual(['a', 'b']);
    expect(text).toMatch(/^links: +# none yet\n/m);
    expect(text).toMatch(/^properties: +# none\n/m);
  });
  it('goes before the key and the comment that follow the links', () => {
    const own = `${OWN}# not drawn\nwithout_model:\n- article: demo:z\n`;
    expect(bring(own, 'b').text).toContain(`kind: slab\n\n${B}# not drawn\nwithout_model:\n`);
  });
  it('goes below a heading of the project, which does not become its comment', () => {
    const mother = MOTHER.replace(`\n${B}`, B);
    const project = after(null, 'ac', mother)!.replace('\n# The walls', '\n# Level 2\n\n# The walls');
    expect(bringRules(mother, project, ['demo:b']).text).toContain(`# Level 2\n\n${B}\n# The walls\n`);
  });
  it('goes before the sign that ends the document', () => {
    expect(bring(`${OWN}...\n`, 'b').text).toMatch(/width\]\n\.\.\.\n$/);
  });
  it('keeps the spelling of what comes along', () => {
    const text = bring(OWN, 'a', 'b').text!;
    expect(text).toContain("id: 01*        # as on the plans\n    access: no\n");
    expect(parseElements(text).links.find((l) => l.key === 'a')!.elements.get('access')).toEqual(['no']);
    expect(parseElements(text).properties.get('fire')!.values!.get('1.10')).toEqual(['no']);
  });
  it('keeps a text of several lines', () => {
    const mother = MOTHER.replace('archicad: Doors/Access', 'title:\n      fr: |\n        Un\n          deux\n\n        trois\n    note: {a: 1}');
    const own = OWN.replace('links:', 'properties:\n mine:\n  ifc: A.B\nlinks:');
    expect(parseElements(bringRules(mother, own, ['demo:a']).text!).properties.get('access')!.title).toEqual({ fr: 'Un\n  deux\n\ntrois\n' });
  });
});

describe('what the project has', () => {
  it('stays when it is the same, without a word', () => {
    const text = after(null, 'a')!;
    expect(bring(text, 'a')).toEqual({ text: null, links: [], kept: [] });
    const windows = text.replaceAll('\n', '\r\n').replace('kind: door', "'kind': [door]   # mine");
    expect(bring(windows, 'a')).toEqual({ text: null, links: [], kept: [] });
  });
  it('stays when it is changed, with its comment, and is told', () => {
    const text = after(null, 'a')!.replace('id: 01*        # as on the plans', 'id: 02*  # ours');
    expect(bring(text, 'a')).toEqual({ text: null, links: [], kept: [{ what: 'link', key: 'a' }] });
    const more = bring(text, 'a', 'b');
    expect(more).toMatchObject({ links: ['b'], kept: [{ what: 'link', key: 'a' }] });
    expect(more.text!.replace(`\n${B}`, '')).toBe(text);
  });
  it('tells a kept link that names none of the articles, and what that leaves without a rule', () => {
    const other = after(null, 'a')!.replace('article: demo:a', 'article: demo:z');
    expect(bring(other, 'a').kept).toEqual([{ what: 'link', key: 'a', without: ['demo:a'] }]);
    // another link of the project names the article
    const also = other.replace(/links:.*\n/, '$&- key: mine\n  article: demo:a\n  elements:\n    kind: slab\n');
    expect(bring(also, 'a').kept).toEqual([{ what: 'link', key: 'a', without: [] }]);
  });
  it('tells which article a kept link leaves without a rule, also when it names another one', () => {
    const fewer = after(null, 'b')!.replace('  - demo:b2\n', '');
    expect(bring(fewer, 'b', 'b2').kept).toEqual([{ what: 'link', key: 'b', without: ['demo:b2'] }]);
    expect(bring(fewer, 'b').kept).toEqual([{ what: 'link', key: 'b' }]);
  });
  it('tells a key that the format does not name', () => {
    expect(bring(after(null, 'a')!.replace('  article: demo:a\n', '  article: demo:a\n  note: x\n'), 'a').kept).toEqual([{ what: 'link', key: 'a' }]);
  });
  it('tells a property with other spellings, and keeps it', () => {
    const own = OWN.replace('links:', 'properties:\n  fire:\n    archicad: General/Fire\n    values:\n      EI 30: [EI30, F30]   # ours\nlinks:');
    const r = bring(own, 'b');
    expect(r).toMatchObject({ links: ['b'], kept: [{ what: 'property', key: 'fire' }] });
    expect(r.text).toBe(`${own}\n${B}`);
  });
  it('tells another order of the values, which is the order of the sub-posts', () => {
    const [x, y] = ["      EI 30: [EI30]   # one spelling\n", "      '1.10':\n      - no\n"];
    expect(bring(after(null, 'b')!.replace(x + y, y + x), 'b').kept).toEqual([{ what: 'property', key: 'fire' }]);
  });
});

describe('what is refused', () => {
  const FLOW = "spec_format: '1.0'\nlinks: [{key: a, article: demo:a, elements: {kind: door}}]\n";
  it('a list in flow style, in the mother or in the project', () => {
    expect(refused(FLOW, null)).toMatchObject({ of: 'mother', code: 'E-ELEM', where: 'links', line: 2 });
    expect(refused(MOTHER, FLOW, 'demo:b')).toMatchObject({ of: 'project', where: 'links' });
    expect(refused(MOTHER, "spec_format: '1.0'\nproperties: {x: {}}\n")).toMatchObject({ of: 'project', where: 'properties' });
    expect(refused(MOTHER, "{spec_format: '1.0'}\n").of).toBe('project');
  });
  it('not when nothing is to be added to it', () => {
    expect(bringRules(FLOW, null, ['demo:x']).text).toBeNull();
    expect(bringRules(FLOW, FLOW, ['demo:a'])).toEqual({ text: null, links: [], kept: [] });
  });
  it('a file that is not read, with whose it is', () => {
    expect(refused('links: [', null)).toMatchObject({ of: 'mother', code: 'E-ELEM' });
    expect(refused(MOTHER, "spec_format: '2.0'\n")).toMatchObject({ of: 'project', code: 'E-ELEM-FORMAT' });
  });
  it('a link that does not fit in the project', () => {
    const grouped = (text: string, more: string): string => text.replace('  elements:', `  group: g\n${more}  elements:`);
    const e = refused(grouped(MOTHER, ''), grouped(OWN, '  supplement: true\n'));
    expect(e).toMatchObject({ of: 'project', code: 'E-ELEM' });
    expect(e.message).toContain('link a');
  });
});
