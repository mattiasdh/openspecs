// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { describe, expect, it } from 'vitest';
import { all, ARTICLE, edit, file, library, lockedBy, project, read, run, runWith } from './program.ts';

const HELD = (until: string) => `error: ${ARTICLE}: locked by Bert until ${until}; nothing written\n`;

describe('the program', () => {
  it('lists its commands, and refuses what it does not know', () => {
    const { status, stdout } = run('--help');
    expect(status).toBe(0);
    for (const c of ['docx', 'eprocurement', 'outline', 'copy', 'renumber', 'quantities', 'compare', 'marks', 'resolve', 'ids', 'lock', 'unlock']) {
      expect(stdout).toContain(`\n  ${c} `);
      const help = run(c, '--help');
      expect([help.status, help.stdout.split('\n')[0]]).toEqual([0, expect.stringMatching(`^usage: openspecs ${c} <`)]);
    }
    expect(run('--version').stdout).toBe('0.1.0\n');
    for (const args of [[], ['nope'], ['toString'], ['outline'], ['outline', 'a', 'b'], ['outline', '--nope', 'a']]) {
      expect(run(...args)).toEqual({ status: 2, stdout: '', stderr: expect.stringMatching(/^error: [^\n]*\n$/) });
    }
    expect(run('outline', 'none').stderr).toBe('error: none: not a project folder (no _project.yaml)\n');
  });
});

describe('compare', () => {
  it('prints what an edition changed, or writes it to a file', () => {
    library();
    project();
    file('new.fr.md', read('lib/26-41.fr.md').replace('à joints serrés', 'à joints fermés'));
    const r = run('compare', 'lib/26-41.fr.md', 'new.fr.md', ARTICLE);
    expect([r.status, r.stderr]).toEqual([0, '']);
    expect(r.stdout).toContain('# Comparison: demo-26-41.fr.md\n');
    expect(r.stdout).toContain('| base_only | 1 |\n');
    expect(r.stdout).toMatch(/\| block:b5 \| base_only \|/);
    expect(run('compare', 'lib/26-41.fr.md', 'new.fr.md', ARTICLE, '-o', 'r.md')).toEqual({ status: 0, stdout: 'r.md written\n', stderr: '' });
    expect(read('r.md')).toBe(r.stdout);
    for (const there of ['new.fr.md', 'lib/26-41.nl.md', 'r.md']) {
      const before = all();
      expect(run('compare', 'lib/26-41.fr.md', 'new.fr.md', ARTICLE, '-o', there)).toEqual({ status: 2, stdout: '', stderr: `error: will not write ${there}: it is there already\n` });
      expect(all()).toEqual(before);
    }
    expect(run('compare', '--help').stdout).toContain('The order of paragraphs is not compared');
    file('old.fr.md', "---\nid: a\nspec_format: '2.0'\n---\n\nTexte.\n");
    expect(run('compare', 'old.fr.md', 'new.fr.md', ARTICLE)).toEqual({ status: 2, stdout: '', stderr: 'error: old.fr.md: the front matter is not that of format 1.x\n' });
  });
});

describe('marks and resolve', () => {
  it('lists the marks of a text and of a title, and the broken ones with their reason', () => {
    project();
    edit(ARTICLE, ' ^b1', ' {author="Bot" date="2026-12-15"~~a~>b~~}{>>why<<}\n{==x==} {~~c~~} ^b1');
    edit(ARTICLE, "d'ossature\"", "d'ossature {++neuve++}\"");
    const line = (text: string): number => read(ARTICLE).split('\n').findIndex((l) => l.includes(text)) + 1;
    const lines = [`${line('neuve')} ins - - neuve`, `${line('Bot')} sub Bot 2026-12-15 a -> b (why)`, `${line('{==x')} hl - - x`, `${line('{==x')} broken a substitution needs '~>'`];
    expect(run('marks', 'p')).toEqual({ status: 1, stderr: '', stdout: `${lines.map((l) => `${ARTICLE}:${l}\n`).join('')}3 marks to review and 1 broken mark\n` });
    expect(run('marks', 'none')).toEqual({ status: 2, stdout: '', stderr: 'error: none: file or folder does not exist\n' });
  });

  it('ends with 0 when no mark is broken, also with marks to review', () => {
    project();
    edit(ARTICLE, ' ^b1', ' {++a++} ^b1');
    expect(run('marks', 'p').status).toBe(0);
  });

  it('accepts and rejects, for one author too, and leaves every other byte', () => {
    project();
    edit(ARTICLE, "d'ossature\"", "d'ossature{++ neuve++}\"");
    const marked = ' {author="Bot"++c++} {author="Ann"~~a~>b~~} ^b1';
    file(ARTICLE, `\uFEFF${read(ARTICLE).replace(' ^b1', marked).replace(/\n/g, '\r\n')}`);
    const before = read(ARTICLE);
    expect(run('resolve', ARTICLE, '--accept', '--author', 'Bot')).toEqual({ status: 0, stderr: '', stdout: `${ARTICLE}: 1 mark resolved\n` });
    expect(read(ARTICLE)).toBe(before.replace('{author="Bot"++c++}', 'c'));
    expect(run('resolve', 'p', '--reject').stdout).toBe(`${ARTICLE}: 2 marks resolved\n`);
    expect(read(ARTICLE)).toBe(before.replace('{author="Bot"++c++} {author="Ann"~~a~>b~~}', 'c a').replace(/^title: .*$/m, "title: Isolation entre éléments d'ossature"));
    expect(run('resolve', 'p', '--reject').stdout).toBe('0 marks resolved\n');
    expect(run('resolve', 'p').status).toBe(2);
    expect(run('resolve', 'p', '--accept', '--reject').status).toBe(2);
  });

  it('writes no file at all when a colleague holds one of them, also by its translation', () => {
    project();
    edit(ARTICLE, ' ^b1', ' {++x++} ^b1');
    file('p/lot-01/a.fr.md', read(ARTICLE));
    file(ARTICLE.replace('.fr.', '.nl.'), read(ARTICLE).replace('\nlang: fr', '\nlang: nl'));
    const until = lockedBy('Bert', ARTICLE);
    const before = all();
    expect(run('resolve', 'p', '--accept')).toEqual({ status: 2, stdout: '', stderr: HELD(until) });
    expect(run('resolve', ARTICLE.replace('.fr.', '.nl.'), '--accept').stderr).toContain('locked by Bert');
    expect(all()).toEqual(before);
    lockedBy('Bert', ARTICLE, 'f00d', -1); // expired
    expect(run('resolve', 'p', '--accept').status).toBe(0);
  });

  it('refuses a file that is not UTF-8', () => {
    project();
    file(ARTICLE, Buffer.concat([Buffer.from(read(ARTICLE)), Buffer.from([0xe9])]));
    for (const args of [['marks', 'p'], ['resolve', 'p', '--accept'], ['docx', 'p', '-o', 'o.docx']]) {
      expect(run(...args)).toEqual({ status: 2, stdout: '', stderr: `error: ${ARTICLE}: not valid UTF-8\n` });
    }
  });
});

describe('ids', () => {
  it('names the blocks that have no id, and leaves every other byte', () => {
    project();
    const before = read(ARTICLE);
    edit(ARTICLE, 'EN 13501-1 | value=E} ^b4', 'EN 13501-1 | value=E}');
    expect(run('ids', ARTICLE)).toEqual({ status: 0, stderr: '', stdout: `${ARTICLE}: 1 id given\n` });
    expect(read(ARTICLE)).toBe(before.replace('^b4', '^p1'));
    expect(run('ids', ARTICLE).stdout).toBe(`${ARTICLE}: 0 ids given\n`);
    file('a.md', "---\nid: a\n---\n\nTexte.\r\n\r\n- Un\r\n");
    file('b.md', ":::variant#v1\n\nTexte.\n");
    expect(run('ids', 'a.md', 'b.md')).toEqual({ status: 2, stdout: '', stderr: expect.stringMatching(/^error: b\.md: [^\n]*\n$/) });
    expect(read('a.md')).not.toContain('^b1');
  });

  it('writes nothing when a colleague holds the article', () => {
    project();
    file(ARTICLE, read(ARTICLE).replaceAll(/ \^b\d+/g, ''));
    file('a.md', read(ARTICLE));
    const until = lockedBy('Bert', ARTICLE);
    const before = all();
    expect(run('ids', 'a.md', ARTICLE)).toEqual({ status: 2, stdout: '', stderr: HELD(until) });
    expect(all()).toEqual(before);
  });
});

describe('lock and unlock', () => {
  const lock = `${ARTICLE}.lock`;
  it('a later process of the same user renews and releases it; it writes under its own lock and keeps it', () => {
    project();
    const r = run('lock', ARTICLE);
    expect(r).toEqual({ status: 0, stderr: '', stdout: expect.stringMatching(/^locked by Ann until \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00 \(demo-26-41\.fr\.md\.lock\)\n$/) });
    const held = read(lock);
    expect(JSON.parse(held)).toMatchObject({ user: 'Ann', session: 'openspecs:Ann' });
    expect(run('renumber', 'p').status).toBe(0);
    expect(read(lock)).toBe(held);
    expect(run('lock', ARTICLE, '--ttl', '60').status).toBe(0);
    expect(JSON.parse(read(lock)).since).toBe(JSON.parse(held).since);
    expect(run('unlock', ARTICLE)).toEqual({ status: 0, stderr: '', stdout: 'released demo-26-41.fr.md.lock\n' });
    expect(Object.keys(all()).filter((f) => /lock|tmp/.test(f))).toEqual([]);
    expect(run('unlock', ARTICLE).stdout).toBe('not locked: no demo-26-41.fr.md.lock\n');
    expect(run('lock', ARTICLE, '--ttl', 'x').status).toBe(2);
  });

  it('refuses the lock of a colleague, with the name and the end', () => {
    project();
    const until = lockedBy('Bert', ARTICLE);
    const before = all();
    expect(run('lock', ARTICLE)).toEqual({ status: 2, stdout: '', stderr: `error: ${ARTICLE}: locked by Bert until ${until}\n` });
    expect(run('unlock', ARTICLE)).toEqual({ status: 2, stdout: '', stderr: `error: ${ARTICLE}: locked by Bert until ${until}; not released\n` });
    expect(all()).toEqual(before);
  });

  it('neither renews nor releases what another program holds for the same person', () => {
    project();
    const until = lockedBy('Ann', ARTICLE);
    const before = all();
    for (const args of [['lock', ARTICLE], ['unlock', ARTICLE], ['renumber', 'p']]) {
      const r = run(...args);
      expect([r.status, r.stderr], args[0]).toEqual([2, expect.stringContaining(`locked by Ann in another program or session until ${until}`)]);
    }
    expect(all()).toEqual(before);
  });

  it('tells sessions apart, given by option or by environment', () => {
    project();
    expect(run('lock', ARTICLE, '--session', 'one').status).toBe(0);
    expect(run('unlock', ARTICLE).status).toBe(2);
    expect(run('unlock', ARTICLE, '--session', 'one', '--user', 'Bert').status).toBe(2);
    expect(runWith({ OPENSPECS_SESSION: 'two' }, 'unlock', ARTICLE).status).toBe(2);
    expect(runWith({ OPENSPECS_SESSION: 'one' }, 'unlock', ARTICLE).status).toBe(0);
  });
});
