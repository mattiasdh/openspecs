// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The package as another program gets it: packed with openspecs-core and openspecs-project, installed in an
// empty folder, read by plain Node. All three have to be built.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'elementspecs-'));
const npm = (...args) => execFileSync('npm', args, { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' });
try {
  const pack = (path) => JSON.parse(npm('pack', path, '--json', '--ignore-scripts'))[0];
  const core = pack(join(root, '../core'));
  const project = pack(join(root, '../project'));
  const { filename, files } = pack(root);
  const names = files.map((f) => f.path);
  for (const f of ['LICENSE', 'README.md', 'dist/index.js', 'dist/index.d.ts']) if (!names.includes(f)) throw new Error(`not in the package: ${f}`);
  // the two others are in no registry: their tarballs stand for the folders beside this one
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    private: true,
    type: 'module',
    dependencies: { 'openspecs-core': `file:./${core.filename}`, 'openspecs-project': `file:./${project.filename}`, elementspecs: `file:./${filename}` },
    overrides: { 'openspecs-core': '$openspecs-core', 'openspecs-project': '$openspecs-project' },
  }));
  npm('install', '--no-audit', '--no-fund');
  const modules = names.filter((f) => f.startsWith('dist/') && f.endsWith('.js')).map((f) => f.slice(5, -3)).filter((m) => m !== 'index');
  writeFileSync(join(dir, 'use.mjs'), `
    import { readFileSync } from 'node:fs';
    import { parseElements } from 'elementspecs';
    for (const m of ${JSON.stringify(modules)}) await import('elementspecs/' + m);
    if (!parseElements(readFileSync(process.argv[2], 'utf8')).links.length) throw new Error('no link was read');
  `);
  execFileSync(process.execPath, [join(dir, 'use.mjs'), join(root, '../../conformance/elements/002-full-example/_elements.yaml')], { stdio: 'inherit' });
  console.log(`${filename}: ${modules.length + 1} modules, the example is read`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
