// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The package as another program gets it: packed with openspecs-core, installed in an empty folder,
// read by plain Node. Both have to be built.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'openspecs-project-'));
const npm = (...args) => execFileSync('npm', args, { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' });
try {
  const pack = (path) => JSON.parse(npm('pack', path, '--json', '--ignore-scripts'))[0];
  const core = pack(join(root, '../core'));
  const { filename, files } = pack(root);
  const names = files.map((f) => f.path);
  for (const f of ['LICENSE', 'README.md', 'dist/index.js', 'dist/index.d.ts']) if (!names.includes(f)) throw new Error(`not in the package: ${f}`);
  // openspecs-core is in no registry: its tarball stands for the folder beside this one
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    private: true,
    type: 'module',
    dependencies: { 'openspecs-core': `file:./${core.filename}`, 'openspecs-project': `file:./${filename}` },
    overrides: { 'openspecs-core': '$openspecs-core' },
  }));
  npm('install', '--no-audit', '--no-fund');
  const modules = names.filter((f) => f.startsWith('dist/') && f.endsWith('.js')).map((f) => f.slice(5, -3)).filter((m) => m !== 'index');
  writeFileSync(join(dir, 'use.mjs'), `
    import { readFileSync } from 'node:fs';
    import { parseOutline, writeOutline } from 'openspecs-project';
    for (const m of ${JSON.stringify(modules)}) await import('openspecs-project/' + m);
    const text = readFileSync(process.argv[2], 'utf8');
    if (writeOutline(parseOutline(text)) !== text) throw new Error('the outline did not come back');
  `);
  execFileSync(process.execPath, [join(dir, 'use.mjs'), join(root, '../../conformance/project/020-unknown-keys/_project.yaml')], { stdio: 'inherit' });
  console.log(`${filename}: ${modules.length + 1} modules, the outline comes back as it was`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
