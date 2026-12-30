// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The outline as text: what is kept, where new keys go, and how a damaged file is told.
import { describe, expect, it } from 'vitest';
import { renameNode, moveArticle } from '../src/ops.ts';
import { isLotKey, OUTLINE_KEYS, OutlineError, parseOutline, writeOutline, type Outline } from '../src/outline.ts';

const HEAD = "spec_format: '1.0'\ncode: P1\nlanguages:\n- fr\n";
const LOTS = 'lots:\n- key: lot-01\n  title:\n    fr: Lot\n  children:\n  - title:\n      fr: H\n    children:\n    - article: a:1\n    - article: a:2\n';
const TEXT = HEAD + LOTS;
const crlf = (s: string): string => s.replace(/\n/g, '\r\n');
const back = (s: string): string => writeOutline(parseOutline(s));

describe('reading and writing', () => {
  it('gives the text back, with its line ends and byte order mark', () => {
    for (const t of [TEXT, crlf(TEXT), `\uFEFF${TEXT}`, `\uFEFF${crlf(TEXT)}`]) expect(back(t)).toBe(t);
    const { format: _, ...bare } = parseOutline(crlf(TEXT));
    expect(writeOutline(bare)).toBe(TEXT);
  });

  it('keeps accents and the values that need quotes', () => {
    const t = `${HEAD}lots:\n- key: lot-01\n  title:\n    fr: Gros œuvre « é »\n    nl: 'yes'\n  children:\n  - title:\n      fr: 'Façades: maçonnerie'\n  - title:\n      fr: '*Toitures l’été'\n      nl: ''\n`;
    const o = parseOutline(t);
    expect(o.lots[0]!.children.map((n) => n.title)).toEqual([{ fr: 'Façades: maçonnerie' }, { fr: '*Toitures l’été', nl: '' }]);
    expect(o.lots[0]!.title.nl).toBe('yes');
    expect(writeOutline(o)).toBe(t);
  });

  it('keeps the spelling of codes, ids and titles that look like a number', () => {
    const o = parseOutline(TEXT.replace('code: P1', 'code: 007').replace('article: a:2', 'article: 1.10').replace('fr: Lot', 'fr: 12'));
    expect([o.code, o.lots[0]!.children[0]!.children[1]!.article, o.lots[0]!.title.fr]).toEqual(['007', '1.10', '12']);
    expect(writeOutline(o)).toBe(TEXT.replace('code: P1', "code: '007'").replace('article: a:2', "article: '1.10'").replace('fr: Lot', "fr: '12'"));
  });

  it('writes a new outline in the version of today, and nothing that a file did not hold', () => {
    expect(writeOutline({ code: 'P1', title: 'Un', languages: ['fr'], lots: [], extra: { 'x-a': 1 } })).toBe("spec_format: '1.0'\ncode: P1\ntitle: Un\nlanguages:\n- fr\nlots: []\nx-a: 1\n");
    const bare = "spec_format: '1.0'\nlots: []\n";
    expect(parseOutline(bare)).toMatchObject({ code: '', languages: [], lots: [], extra: {} });
    expect(back(bare)).toBe(bare);
    expect(writeOutline({ ...parseOutline(bare), code: 'P1' })).toBe("spec_format: '1.0'\ncode: P1\nlots: []\n");
  });
});

describe('keys that the format does not name', () => {
  // as PyYAML writes them
  const OWN = `x-note: a\nx-count: 3\nx-flags:\n  'on': true\n  list:\n  - 1\n  - deux\nx-text:\n- 1e3\n- y\n- n\n- '2026-12-14'\n- '0777'\nx-num:\n- 0.5\n- -3\n- null\n- false\n`;

  it('are data in `extra`, of every type, and come back', () => {
    const o = parseOutline(TEXT + OWN);
    expect(o.extra).toEqual({
      'x-note': 'a', 'x-count': 3, 'x-flags': { on: true, list: [1, 'deux'] }, 'x-text': ['1e3', 'y', 'n', '2026-12-14', '0777'], 'x-num': [0.5, -3, null, false],
    });
    expect(writeOutline(o)).toBe(TEXT + OWN);
  });

  it('keep a number that would lose its spelling as text', () => {
    expect(parseOutline(`${TEXT}x-a: 1.10\nx-b: 1.5\n`).extra).toEqual({ 'x-a': '1.10', 'x-b': 1.5 });
    expect(back(`${TEXT}x-a: 1.10\nx-b: 1.5\n`)).toBe(`${TEXT}x-a: '1.10'\nx-b: 1.5\n`);
  });

  it('stay with their node when it changes or moves', () => {
    const t = TEXT.replace('  - title:\n      fr: H\n', '  - x-by: ann\n    title:\n      fr: H\n').replace('    - article: a:1\n', '    - article: a:1\n      x-n: 1\n');
    let o = renameNode(parseOutline(t), { lot: 'lot-01', path: [0] }, { fr: 'G' });
    expect(writeOutline(o)).toBe(t.replace('fr: H', 'fr: G'));
    o = moveArticle(o, 'a:1', { lot: 'lot-01', path: [] }, 0);
    expect(writeOutline(o)).toContain('  children:\n  - article: a:1\n    x-n: 1\n  - x-by: ann\n    title:\n      fr: G\n');
  });
});

describe('a program with keys of its own', () => {
  const ORDER = [...OUTLINE_KEYS.slice(0, 4), 'phase', 'log', ...OUTLINE_KEYS.slice(4), 'x-previous'];
  const own = (o: Outline, extra: Record<string, unknown>): string => writeOutline({ ...o, extra: { ...o.extra, ...extra } }, ORDER);

  it('says where a new one goes; one that the file holds keeps its place', () => {
    const o = parseOutline(`${TEXT}x-note: n\n`);
    expect(own(o, { log: ['a'], phase: 'tender', 'x-previous': '../P0', 'x-z': 1 })).toBe(`${HEAD}phase: tender\nlog:\n- a\n${LOTS}x-previous: ../P0\nx-note: n\nx-z: 1\n`);
    expect(own(parseOutline(`${TEXT}phase: a\n`), { phase: 'b', log: [] })).toBe(`${TEXT}phase: b\nlog: []\n`);
  });

  it('leaves one out by taking it from `extra`', () => {
    expect(writeOutline({ ...parseOutline(`phase: a\n${TEXT}`), extra: {} })).toBe(TEXT);
  });

  it('cannot overrule a key of the format', () => {
    expect(own(parseOutline(TEXT), { lots: 'x', title: 'y' })).toBe(TEXT);
  });
});

describe('what is close to a fault', () => {
  it('aliases of aliases are refused before they are expanded', () => {
    let t = `${TEXT}x-a0: &a0 [x, x, x, x, x, x, x, x, x]\n`;
    for (let i = 1; i < 12; i += 1) t += `x-a${i}: &a${i} [${Array(9).fill(`*a${i - 1}`).join(', ')}]\n`;
    const start = performance.now();
    expect(() => parseOutline(t)).toThrow(OutlineError);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('a quoted << is a key, an empty title a title, and `key` below level 1 a key like any other', () => {
    const t = `${HEAD}lots:\n- key: a\n  title: {}\n  children:\n  - key: b\n    title: {}\n'<<': x\n`;
    expect(parseOutline(t).lots[0]!.children[0]).toMatchObject({ title: {}, extra: { key: 'b' } });
    expect(back(t)).toBe(t);
  });

  it('a title with another line end of Unicode does not change by writing', () => {
    const o = parseOutline(TEXT);
    for (const c of ['\u2028', '\u2029', '\x85']) {
      const title = { fr: `Toitures${c}plates`, [`x${c}y`]: 'a' };
      const text = writeOutline(renameNode(o, { lot: 'lot-01', path: [0] }, title));
      expect(parseOutline(text).lots[0]!.children[0]!.title).toEqual(title);
      expect(back(text)).toBe(text);
    }
  });
});

describe('a file that is not read', () => {
  const lot = (s: string): string => `${HEAD}lots:\n- key: a\n  title:\n    fr: A\n${s}`;
  it.each([
    ['no YAML', 'code: [x\nlots: []\n', 'E-PROJECT', /^line \d+$/],
    ['a key given twice', `${TEXT}code: P2\n`, 'E-PROJECT', /^line \d+$/],
    ['a list', '- a\n', 'E-PROJECT', ''],
    ['nothing', '', 'E-PROJECT', ''],
    ['no version', 'code: X\nlots: {}\n', 'E-PROJECT-FORMAT', ''],
    ['another version', "spec_format: '2.0'\nlots: {}\n", 'E-PROJECT-FORMAT', 'spec_format'],
    ['no lots', HEAD, 'E-PROJECT', ''],
    ['empty lots', `${HEAD}lots:\n`, 'E-PROJECT', ''],
    ['a mapping for a list', `${HEAD}lots:\n  a: 1\n`, 'E-PROJECT', 'lots'],
    ['a text for a mapping', `${HEAD}lots:\n- a\n`, 'E-PROJECT', 'lots[0]'],
    ['a lot without key', `${HEAD}lots:\n- title:\n    fr: a\n`, 'E-PROJECT', 'lots[0]'],
    ['a lot without title', `${HEAD}lots:\n- key: a\n`, 'E-PROJECT', 'lots[0]'],
    ['two lots with one key', lot('- key: a\n  title:\n    fr: B\n'), 'E-PROJECT', 'lots[1].key'],
    ['a key that leaves the folder', lot('').replace('key: a', 'key: ../a'), 'E-PROJECT', 'lots[0].key'],
    ['a title that is a text', lot('  children:\n  - title: B\n'), 'E-PROJECT', 'lots[0].children[0].title'],
    ['an article that is a list', lot('  children:\n  - article:\n    - x\n'), 'E-PROJECT', 'lots[0].children[0].article'],
    ['a list in the title of the project', `${TEXT}title:\n- a\n`, 'E-PROJECT', 'title'],
    ['a key with a drive', lot('').replace('key: a', "key: 'c:'"), 'E-PROJECT', 'lots[0].key'],
    ['a key with a control character', lot('').replace('key: a', 'key: "a\\tb"'), 'E-PROJECT', 'lots[0].key'],
    ['an empty key', lot('').replace('key: a', "key: ''"), 'E-PROJECT', 'lots[0].key'],
    ['keys that differ in capitals only', lot('- key: A\n  title:\n    fr: B\n'), 'E-PROJECT', 'lots[1].key'],
    ['an article that stands twice', lot('  article: x:1\n  children:\n  - article: x:2\n    children:\n    - article: x:1\n'), 'E-PROJECT', 'lots[0].children[0].children[0].article'],
    ['an alias to nothing', `${TEXT}x-a: *b\n`, 'E-PROJECT', 'line 15'],
    ['an anchor alone', `${TEXT}x-a: &b 1\n`, 'E-PROJECT', 'line 15'],
    ['an unknown key that holds itself', `${TEXT}x-a: &b\n- *b\n`, 'E-PROJECT', 'line 16'],
    ['a node in itself', lot('  children: &c\n  - title:\n      fr: B\n    children: *c\n'), 'E-PROJECT', /^line \d+$/],
    ['a merge key', `${TEXT}<<: {x-a: 1}\n`, 'E-PROJECT', 'line 15'],
    ['a merge key within a value', `${TEXT}x-a:\n  <<: {b: 1}\n`, 'E-PROJECT', 'line 16'],
  ])('%s', (_name, text, code, where) => {
    let error: unknown;
    try {
      parseOutline(text);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(OutlineError);
    const e = error as OutlineError;
    expect(e.code).toBe(code);
    if (typeof where === 'string') expect(e.where).toBe(where);
    else expect(e.where).toMatch(where);
    expect(e.message).toMatch(/^_project\.yaml: [^\n]+$/);
  });
});

describe('why an outline is not read', () => {
  const why = (lots: string): Partial<OutlineError> => {
    try {
      parseOutline(`spec_format: '1.0'\nlots:\n${lots}`);
    } catch (e) {
      const { code, where, reason, value, first } = e as OutlineError;
      return { code, where, reason, value, first };
    }
    throw new Error('read');
  };
  const lot = (key: string, more = ''): string => `- key: ${key}\n  title: {}\n${more}`;

  it('an article or a key that stands twice: which, and where the first is', () => {
    expect(why(lot('a', '  children:\n  - article: z:1\n') + lot('b', '  children:\n  - article: z:1\n')))
      .toEqual({ code: 'E-PROJECT', where: 'lots[1].children[0].article', reason: 'article-twice', value: 'z:1', first: 'lots[0].children[0]' });
    expect(why(lot('a') + lot('A'))).toEqual({ code: 'E-PROJECT', where: 'lots[1].key', reason: 'key-twice', value: 'A', first: 'lots[0]' });
    expect(why('- title: [x]\n  key: a\n')).toMatchObject({ code: 'E-PROJECT', reason: undefined });
  });

  it.each(['quantities', 'Quantities', 'CON', 'nul', 'aux.d', 'COM1', 'lpt9.x', 'CONIN$', 'lot 1 ', 'lot.', 'a|b', 'a?', '"a"', '_x', '.x', 'a/b'])('%s is no key', (key) => {
    expect(why(lot(JSON.stringify(key)))).toMatchObject({ code: 'E-PROJECT', where: 'lots[0].key', reason: 'key-no-folder', value: key });
    expect(isLotKey(key)).toBe(false);
  });

  it.each(['lot-01', 'Lot 1', 'console', 'com', 'quantities-2', 'é.è', '1.10'])('%s is one', (key) => {
    expect(parseOutline(`spec_format: '1.0'\nlots:\n${lot(JSON.stringify(key))}`).lots[0]!.key).toBe(key);
    expect(isLotKey(key)).toBe(true);
  });
});
