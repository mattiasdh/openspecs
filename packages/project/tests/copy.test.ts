// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Copying from a source into an outline: ticks and grey boxes, the copy plan following the source or
// free, and `placeNode` (found by code, made at its place, a section with text kept as one node).
import { describe, expect, it } from 'vitest';
import { copyPlan, greyKeys, libraryCodes, placeNode, planCounts, textCounts, toggleTick, type Section, type SourceNode } from '../src/copy.ts';
import { parseOutline, writeOutline, type Outline } from '../src/outline.ts';

const sec = (code: string): Section => ({ code, title: { fr: `T${code}` } });
const n = (code: string, text: boolean, children: SourceNode[] = [], present = false): SourceNode => ({
  key: code, section: sec(code), text: text ? { stem: code, id: `x:${code}`, present, number: code } : null, children,
});
// 4 (text) > 43 (no text) > 43.5 (text) > 43.5.1, 43.5.2 (present); 4 > 44 (text)
const ROOTS = [n('4', true, [n('43', false, [n('43.5', true, [n('43.5.1', true), n('43.5.2', true, [], true)])]), n('44', true)])];
const codes = (items: { path: Section[] }[]) => items.map((i) => i.path.map((s) => s.code).join('>'));

describe('ticks', () => {
  it('a tick takes the subtree, an untick drops it; ancestors of a tick are grey', () => {
    let t = toggleTick(ROOTS, new Set(), '43');
    expect([...t].sort()).toEqual(['43', '43.5', '43.5.1', '43.5.2']);
    expect([...greyKeys(ROOTS, t)]).toEqual(['4']);
    t = toggleTick(ROOTS, t, '43.5.1');
    expect(t.has('43.5.1')).toBe(false);
    t = toggleTick(ROOTS, t, '43.5');
    expect([...t]).toEqual(['43']);
    expect(greyKeys(ROOTS, new Set()).size).toBe(0);
  });

  it('counts the texts of a node and those in the project', () => {
    expect(textCounts(ROOTS[0]!)).toEqual({ total: 5, present: 1 });
  });
});

describe('copyPlan', () => {
  const ticked = new Set(['43.5', '43.5.1', '43.5.2']);
  it('follow: every path from the source root; grey ancestors bring their structure and own text', () => {
    const plan = copyPlan(ROOTS, ticked, 'follow');
    expect(codes(plan)).toEqual(['4', '4>43>43.5', '4>43>43.5>43.5.1', '4>43>43.5>43.5.2']);
    expect(plan[0]!.text?.id).toBe('x:4');
    expect(planCounts(plan)).toEqual({ take: 3, skipped: 1 });
  });

  it('follow: a grey ancestor without text is not an item, the paths still pass through it', () => {
    expect(codes(copyPlan(ROOTS, new Set(['44']), 'follow'))).toEqual(['4', '4>44']);
  });

  it('free: grey ancestors are not copied; the topmost ticked node lands under the anchor', () => {
    expect(codes(copyPlan(ROOTS, ticked, 'free'))).toEqual(['43.5', '43.5>43.5.1', '43.5>43.5.2']);
    // An unticked node between two ticked ones is left out of the path.
    expect(codes(copyPlan(ROOTS, new Set(['43', '43.5.1']), 'free'))).toEqual(['43', '43>43.5.1']);
  });
});

describe('libraryCodes', () => {
  const article = (code: string, parent: string | null, title: string, lang = 'fr') => ({ code, parent, title, lang });
  it('gives each code its parent and its titles; a parent that is missing is the nearest code above', () => {
    const codes = libraryCodes([article('4', null, 'T4 Murs'), article('4', null, 'T4 Muren', 'nl'), article('43.5', '43', 'Blocs'), article('9.1', '9', 'Seul')]);
    expect([...codes]).toEqual([
      ['4', { parent: null, title: { fr: 'T4 Murs', nl: 'T4 Muren' } }],
      ['43.5', { parent: '4', title: { fr: 'Blocs' } }],
      ['9.1', { parent: null, title: { fr: 'Seul' } }],
    ]);
  });
  it('takes the title that the caller shows', () => {
    expect(libraryCodes([article('4', null, 'T4 Murs')], (a) => a.title.replace(/^T4 /, '')).get('4')!.title).toEqual({ fr: 'Murs' });
  });
});

describe('placeNode', () => {
  const base = (): Outline => parseOutline('spec_format: \'1.0\'\ncode: P\nlanguages:\n- fr\nlots:\n- key: lot-01\n  title:\n    fr: Lot\n');
  const place = (p: Outline, path: string[], article: string | null, anchor: { lot: string; path: number[] } | null = null) => {
    const r = placeNode(p, anchor, path.map(sec), article, ['fr']);
    if (!r.ok) throw new Error(r.reason);
    return r;
  };

  it('follow: a level 1 code makes a lot; a section with text is one node with its children (no 43.5 twice)', () => {
    let p = place(base(), ['4', '43', '43.5'], null).project; // the structure first (a grey section)
    p = place(p, ['4', '43', '43.5'], 'x:43.5').project; // its own text joins the same node
    p = place(p, ['4', '43', '43.5', '43.5.1'], 'x:43.5.1').project;
    const r = place(p, ['4', '43', '43.5', '43.5.2'], 'x:43.5.2');
    expect(r).toMatchObject({ lot: 'lot-02', ref: { lot: 'lot-02', path: [0, 0, 1] }, level: 4, existed: false });
    expect(writeOutline(r.project)).toBe(`spec_format: '1.0'
code: P
languages:
- fr
lots:
- key: lot-01
  title:
    fr: Lot
- key: lot-02
  code: '4'
  title:
    fr: T4
  children:
  - code: '43'
    title:
      fr: T43
    children:
    - code: '43.5'
      title:
        fr: T43.5
      article: x:43.5
      children:
      - code: 43.5.1
        article: x:43.5.1
      - code: 43.5.2
        article: x:43.5.2
`);
  });

  it('places a new node before the first coded sibling with a higher code', () => {
    let p = place(base(), ['44'], null, { lot: 'lot-01', path: [] }).project;
    p = place(p, ['43.10'], 'x:43.10', { lot: 'lot-01', path: [] }).project;
    p = place(p, ['43.9'], 'x:43.9', { lot: 'lot-01', path: [] }).project;
    expect(p.lots[0]!.children.map((c) => c.code)).toEqual(['43.9', '43.10', '44']);
  });

  describe('a new lot from a library with an order of its top level', () => {
    const ORDER = ['A', '0', '1', '2', '3'];
    const lots = (order: readonly string[] | undefined, copied: string[], own: (string | null)[] = []) => {
      let p: Outline = { ...base(), lots: own.map((code, i) => ({ key: `own-${i}`, ...(code ? { code } : {}), title: { fr: 'x' }, children: [] })) };
      for (const c of copied) {
        const r = placeNode(p, null, [sec(c)], null, ['fr'], order);
        if (!r.ok) throw new Error(r.reason);
        p = r.project;
      }
      return p.lots.map((l) => l.code ?? '-');
    };

    it('stands in that order, whatever the sequence of the copies', () => {
      for (const seq of ['A01', 'A10', '0A1', '01A', '1A0', '10A']) expect(lots(ORDER, [...seq])).toEqual(['A', '0', '1']);
    });

    it('stands in code order when the library has none', () => {
      expect(lots(undefined, ['A', '1', '0'])).toEqual(['0', '1', 'A']);
      expect(lots([], ['31', '4', '100', '04'])).toEqual(['4', '04', '31', '100']);
    });

    it('stands among the lots of the source that the project has, and never moves a lot', () => {
      // a lot of the project with a code that the source does not list counts by code order only
      expect(lots(ORDER, ['1', 'A', '0'], [null, '00', 'B'])).toEqual(['-', '00', 'A', '0', '1', 'B']);
      expect(lots(ORDER, ['9', 'Z'], ['1', 'B'])).toEqual(['1', '9', 'B', 'Z']);
      // made before the order was followed
      expect(lots(ORDER, ['2'], ['0', '1', 'A'])).toEqual(['0', '1', 'A', '2']);
      expect(lots(ORDER, ['0'], ['1', 'A'])).toEqual(['0', '1', 'A']);
    });

    it('a lot that the source does not have is not passed: without one of its own the new lot goes by code order', () => {
      expect(lots(['05', '06'], ['05'], ['01', '02', '03'])).toEqual(['01', '02', '03', '05']);
      expect(lots(['B'], ['B'], ['A', '0'])).toEqual(['A', '0', 'B']);
      // A behind the lots of the project, and 0 after it
      expect(lots(ORDER, ['A'], ['01', '02'])).toEqual(['01', '02', 'A']);
      expect(lots(ORDER, ['A', '0'], ['01', '02'])).toEqual(['01', '02', 'A', '0']);
      // a code that the source does not list goes by code order, also beside lots that it does
      expect(lots(ORDER, ['03'], ['0', '1', '04'])).toEqual(['0', '1', '03', '04']);
    });

    it('goes before the first later lot of the source, else directly behind the last earlier one', () => {
      expect(lots(ORDER, ['1'], ['01', '2', '02'])).toEqual(['01', '1', '2', '02']);
      expect(lots(ORDER, ['2'], ['0', '01', '1', '02'])).toEqual(['0', '01', '1', '2', '02']);
      // partly filled with lots of the source
      for (const [own, copied] of [['A', '10'], ['0', '1A'], ['1', '0A'], ['A1', '0']] as const) expect(lots(ORDER, [...copied], [...own])).toEqual(['A', '0', '1']);
    });

    it('below a lot or an anchor the codes stay in code order', () => {
      let p = base();
      for (const path of [['0', 'A'], ['0', '1'], ['0', '0']]) {
        const r = placeNode(p, null, path.map(sec), null, ['fr'], ORDER);
        if (r.ok) p = r.project;
      }
      expect(p.lots[1]!.children.map((c) => c.code)).toEqual(['0', '1', 'A']);
      for (const c of ['A', '1', '0']) {
        const r = placeNode(p, { lot: 'lot-01', path: [] }, [sec(c)], null, ['fr'], ORDER);
        if (r.ok) p = r.project;
      }
      expect(p.lots[0]!.children.map((c) => c.code)).toEqual(['0', '1', 'A']);
    });
  });

  it('a node already holding another text is occupied: no sibling, the children go under it; refusals: too deep, already there, unknown anchor', () => {
    let p = place(base(), ['43'], 'x:a', { lot: 'lot-01', path: [] }).project;
    const occupied = placeNode(p, { lot: 'lot-01', path: [] }, [sec('43')], 'x:b', ['fr']);
    expect(occupied).toEqual({ ok: false, reason: 'occupied', level: 2, by: { article: 'x:a', code: '43' } });
    // The children of the refused copy still land under the existing node.
    p = place(p, ['43', '43.1'], 'x:b.1', { lot: 'lot-01', path: [] }).project;
    expect(p.lots[0]!.children.map((c) => [c.code, c.article, c.children.map((k) => k.article)])).toEqual([['43', 'x:a', ['x:b.1']]]);
    expect(placeNode(p, { lot: 'lot-01', path: [] }, ['1', '2', '3', '4', '5', '6', '7', '8'].map(sec), null, ['fr'])).toEqual({ ok: false, reason: 'depth', level: 9 });
    expect(placeNode(p, null, [sec('9')], 'x:a', ['fr'])).toMatchObject({ ok: false, reason: 'exists' });
    expect(placeNode(p, { lot: 'lot-07', path: [] }, [sec('9')], null, ['fr'])).toMatchObject({ ok: false, reason: 'anchor' });
  });

  it('a lot already holding another text is occupied too', () => {
    const p = placeNode(base(), null, [sec('4')], 'x:t4', ['fr']);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(placeNode(p.project, null, [sec('4')], 'x:other', ['fr'])).toMatchObject({ ok: false, reason: 'occupied', level: 1, by: { article: 'x:t4', code: '4' } });
    expect(placeNode(p.project, null, [sec('4'), sec('41')], 'x:41', ['fr'])).toMatchObject({ ok: true, lot: p.lot });
  });
});
