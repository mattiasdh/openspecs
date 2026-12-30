// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The built program, copied to an empty folder without node_modules and started as a user starts it; and a folder for each test.
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeEach } from 'vitest';

const EXAMPLES = join(import.meta.dirname, '..', '..', '..', 'examples');
const bin = mkdtempSync(join(tmpdir(), 'openspecs-bin-'));
export const program = join(bin, 'openspecs.mjs');
copyFileSync(join(import.meta.dirname, '..', 'dist', 'openspecs.mjs'), program);

export let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'openspecs-cli-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
afterAll(() => rmSync(bin, { recursive: true, force: true }));

export const at = (path: string): string => join(dir, path);
export const read = (path: string): string => readFileSync(at(path), 'utf8');
export function file(path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), content);
}
export function edit(path: string, from: string | RegExp, to: string): void {
  const text = read(path);
  if (typeof from === 'string' ? !text.includes(from) : !from.test(text)) throw new Error(`${path} does not hold ${from}`);
  file(path, text.replace(from, () => to));
}

/** Every file of the folder with its bytes, to see that nothing changed. */
export const all = (): Record<string, string> => Object.fromEntries((readdirSync(dir, { recursive: true, withFileTypes: true }))
  .filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort().map((p) => [p.slice(dir.length + 1).replaceAll('\\', '/'), readFileSync(p, 'latin1')]));

export function runWith(env: Record<string, string>, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [program, ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, OPENSPECS_SESSION: '', USER: 'Ann', ...env },
  });
  return { status, stdout, stderr };
}
export const run = (...args: string[]) => runWith({}, ...args);

/** The example library in `lib/`. */
export const library = (): void => cpSync(join(EXAMPLES, 'library'), at('lib'), { recursive: true });

/**
 * A project in `p/`: a lot with a section, in which stands the article of the example project, completed, and with
 * keys that the format does not name.
 */
export const OUTLINE = `spec_format: '1.0'
code: P1
title: École
languages:
- fr
- nl
x-phase: {plan: 2}
lots:
- key: lot-01
  code: T3
  title:
    fr: Toitures
    nl: Daken
  x-colour: red
  children:
  - title:
      fr: Isolation
      nl: Isolatie
    x-note: [1, 1.10]
    children:
    - article: demo:26-41
x-previous: 'yes'
`.replace('{plan: 2}', '\n  plan: 2').replace('x-phase: \n', 'x-phase:\n').replace('[1, 1.10]', "\n    - 1\n    - '1.10'").replace('x-note: \n', 'x-note:\n');
export const ARTICLE = 'p/lot-01/demo-26-41.fr.md';
export function project(outline = OUTLINE): void {
  mkdirSync(at('p/lot-01'), { recursive: true });
  for (const name of ['_scheme.yaml', '_references.yaml']) cpSync(join(EXAMPLES, 'project', name), at(`p/${name}`));
  // the article as it is before it has a number
  file(ARTICLE, readFileSync(join(EXAMPLES, 'project', 'lot-01', 'demo-26-41.fr.md'), 'utf8').replace(/project_number: .*\nproject_status: .*\n/, ''));
  file('p/_project.yaml', outline);
}

/** The example project in `ex/`. */
export const example = (): void => cpSync(join(EXAMPLES, 'project'), at('ex'), { recursive: true });

export const quantity = (rows: string): void => file('p/quantities/2026-12-01_model.csv', `article_id,line,label,quantity,unit,measure,source,element_ref,date\n${rows}\n`);

/** The lock file of an article as another program for these projects writes it. */
export const lockedBy = (user: string, path: string, session = 'f00d', minutes = 30): string => {
  const time = (m: number): string => new Date(Date.now() + m * 60_000).toISOString().replace(/\.\d+Z$/, '+00:00');
  const expires = time(minutes);
  file(`${path}.lock`, `{"user": "${user}", "since": "${time(minutes - 30)}", "expires": "${expires}", "session": "${session}"}`);
  return expires;
};
