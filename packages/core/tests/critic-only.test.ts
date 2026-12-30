// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { describe, expect, it } from 'vitest';
import { countBroken, eachRead, findBroken, resolveCritic } from '../src/critic.ts';

describe('resolving some of the marks', () => {
  it('leaves the others as they are written', () => {
    const text = '{author="Bot"++c++} {author="Ann"++a++}{>>why<<} {++n++} ^b6\n';
    expect(resolveCritic(text, 'accept', (m) => m.meta.author === 'Bot')).toBe('c {author="Ann"++a++}{>>why<<} {++n++} ^b6\n');
    expect(resolveCritic(text, 'reject', (m) => m.meta.author === 'Nobody')).toBe(text);
    expect(resolveCritic(text, 'accept', 1)).toBe('{author="Bot"++c++} a {++n++} ^b6\n');
  });
});

describe('findBroken', () => {
  it('says where an opener forms no mark, and why', () => {
    const text = 'A {==b\n\n{++x++} et {~~a~~} `{++c` \\{++d';
    expect(findBroken(text)).toEqual([
      { at: 2, reason: "no closing '==}'" },
      { at: text.indexOf('{~~'), reason: "a substitution needs '~>'" },
    ]);
    expect(countBroken(text)).toBe(2);
    expect(findBroken('Texte {choice#c1: a=b}')).toEqual([]);
    expect(findBroken('{~~a~>b')).toEqual([{ at: 0, reason: "no closing '~~}'" }]);
  });
});

it('eachRead goes past what is escaped, code and comments', () => {
  let seen = '';
  const text = 'a\\!b `!c` ``!`!`` !d %%!e%%\n\n    !f\n\n```\n!g\n```\n\n<!-- !h --> !i `!j\n\n!k`';
  eachRead(text, (i) => {
    if (text[i] === '!') seen += text[i + 1];
    return i + 1;
  });
  expect(seen).toBe('dijk');
});
