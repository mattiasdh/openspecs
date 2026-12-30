// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The package as somebody installs it: packed, installed in an empty folder, and started by its name.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'openspecs-'));
const npm = (...args) => execFileSync('npm', args, { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' });
try {
  const { filename, files } = JSON.parse(npm('pack', join(import.meta.dirname, '..'), '--json', '--ignore-scripts'))[0];
  const names = files.map((f) => f.path).sort();
  const wanted = ['LICENSE', 'README.md', 'dist/openspecs.LICENSES.txt', 'dist/openspecs.mjs', 'package.json'];
  if (names.join() !== wanted.join()) throw new Error(`in the package: ${names.join(', ')}`);
  writeFileSync(join(dir, 'package.json'), '{"private": true}');
  npm('install', `./${filename}`, '--no-audit', '--no-fund');
  const installed = readdirSync(join(dir, 'node_modules')).filter((n) => !n.startsWith('.'));
  if (installed.join() !== 'openspecs') throw new Error(`installed with it: ${installed.join(', ')}`);
  writeFileSync(join(dir, '31.fr.md'), "---\nspec_format: '1.0'\nid: a:1\ncode: '31'\ntitle: Toitures\nlang: fr\n---\n\n## Description {#scope}\n\nTexte. ^b1\n");
  npm('exec', '--no', '--', 'openspecs', 'docx', '31.fr.md', '-o', 'out.docx');
  if (!existsSync(join(dir, 'out.docx'))) throw new Error('the program wrote nothing');
  console.log(`${filename}: the program works from the packed package, on its own`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
