// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
// Which measurement of an article is in use (core/measure.ts); how they read and print:
// print-conformance.test.ts.
import { describe, expect, it } from 'vitest';
import { measureUse, printedBlocks } from '../src/measure.ts';
import { parseDoc } from '../src/model/doc.ts';

describe('the one in use', () => {
  const seen = (md: string) => { const u = measureUse(parseDoc(md)); return [u.used?.id ?? null, u.decided]; };
  const list = '- {measure#m1: a | when=v1}\n- {measure#m2: b | when=o2}\n- {measure#m3: c | default}\n';
  it('goes with what is selected, else with the default of the group; only a selection decides', () => {
    expect(seen(`{choice#c1: o1=x | o2=y}\n\n${list}`)).toEqual(['m3', false]);
    expect(seen(`{choice#c1: o1=x | o2=y*}\n\n${list}`)).toEqual(['m2', false]);
    expect(seen(`{choice#c1 sel=o2: o1=x* | o2=y}\n\n${list}`)).toEqual(['m2', true]);
    expect(seen(`{choice#c1 sel=o1: o1=x | o2=y*}\n\n${list}`)).toEqual(['m3', false]);
  });
  it('a default variant counts while none of its group is selected, comments between them or not', () => {
    const group = (a: string, b: string, between = '') => `:::variant#v1${a}\n\nUn.\n\n:::\n\n${between}:::variant#v2${b}\n\nDeux.\n\n:::\n\n${list}`;
    expect(seen(group(' default', ''))).toEqual(['m1', false]);
    expect(seen(group(' default', ' sel'))).toEqual(['m3', false]);
    expect(seen(group(' default', ' sel', '%% ou %%\n\n'))).toEqual(['m3', false]);
    expect(seen(group(' default', ' sel', 'Texte.\n\n'))).toEqual(['m1', false]);
  });
  it('an option chosen in a part that does not print leads to nothing', () => {
    const choice = (flag: string) => `:::optional#x1 ${flag}\n\n{choice#c1 sel=o2: o1=x | o2=y}\n\n:::\n\n${list}`;
    expect(seen(choice('keep'))).toEqual(['m2', true]);
    expect(seen(choice('drop'))).toEqual(['m3', false]);
  });
  it('one in a part that does not print does not count', () => {
    const parts = (a: string, b: string) => `:::variant#v1${a}\n\n- {measure#m1: A | default}\n\n:::\n\n:::variant#v2${b}\n\n- {measure#m2: B}\n\n:::\n`;
    expect(seen(parts('', ' sel'))).toEqual(['m2', true]);
    expect(seen(parts(' default', ''))).toEqual(['m1', true]);
    expect(seen(parts('', ''))).toEqual([null, true]);
    expect(seen(':::optional#x1 drop\n\n- {measure#m1 sel: A}\n\n:::\n\n- {measure#m2: B}\n')).toEqual(['m2', true]);
  });
});

describe('the blocks that a project prints', () => {
  const text = (md: string) => printedBlocks(parseDoc(md)).map((b) => b.raw);
  it('leaves out the variants that are not taken and the optional parts that are dropped', () => {
    const variant = (n: number, flag: string) => `:::variant#v${n}${flag}\n\nV${n}.\n\n:::\n\n`;
    const optional = (n: number, flag: string) => `:::optional#x${n}${flag}\n\nX${n}.\n\n:::\n\n`;
    const md = `A.\n\n${variant(1, ' default')}${variant(2, ' sel')}${optional(1, ' keep')}${optional(2, ' drop')}${optional(3, '')}`;
    expect(text(md)).toEqual(['A.', 'V2.', 'X1.', 'X3.']);
  });
});
