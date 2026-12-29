// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The package as another program gets it: packed with openspecs-core and
// openspecs-project, installed in an empty folder,
// read by plain Node, and its program run. All three have to be built.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'openspecs-export-'));
const npm = (...args) => execFileSync('npm', args, { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' });
try {
  const pack = (path) => JSON.parse(npm('pack', path, '--json', '--ignore-scripts'))[0];
  const core = pack(join(root, '../core'));
  const project = pack(join(root, '../project'));
  const { filename, files } = pack(root);
  const names = files.map((f) => f.path);
  for (const f of ['LICENSE', 'README.md', 'dist/index.js', 'dist/index.d.ts', 'dist/cli.js', 'templates/Neutral.docx', 'templates/inter/LICENSE.txt']) {
    if (!names.includes(f)) throw new Error(`not in the package: ${f}`);
  }
  // these are in no registry: their tarballs stand for the folders beside this one
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    private: true,
    type: 'module',
    dependencies: { 'openspecs-core': `file:./${core.filename}`, 'openspecs-project': `file:./${project.filename}`, 'openspecs-export': `file:./${filename}` },
    overrides: { 'openspecs-core': '$openspecs-core', 'openspecs-project': '$openspecs-project' },
  }));
  npm('install', '--no-audit', '--no-fund');
  writeFileSync(join(dir, 'use.mjs'), `
    import { readFileSync } from 'node:fs';
    import { buildDocument, checkTemplate, writeDocx } from 'openspecs-export';
    import { FIELDS } from 'openspecs-export/template/fields';
    const template = readFileSync(new URL('node_modules/openspecs-export/templates/Neutral.docx', import.meta.url));
    if (checkTemplate(template).length) throw new Error('the neutral template has an issue');
    if (!FIELDS.includes('content')) throw new Error('the fields of a template are not there');
    // the program runs when it is imported, so it is no module of the package
    const program = await import('openspecs-export/cli').then(() => 'imported', (e) => e.code);
    if (program !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw new Error('openspecs-export/cli is not closed: ' + program);
    const doc = buildDocument({ code: 'P1', title: 'Test', lang: 'fr', entries: [{ kind: 'heading', level: 1, title: 'A' }] });
    await writeDocx(doc, template, new Map(), { date: '2026-12-28', askUpdate: false });
  `);
  execFileSync(process.execPath, [join(dir, 'use.mjs')], { stdio: 'inherit' });
  writeFileSync(join(dir, '31.fr.md'), "---\nspec_format: '1.0'\nid: a:1\ncode: '31'\ntitle: Toitures\nlang: fr\n---\n\n## Description {#scope}\n\nTexte. ^b1\n");
  npm('exec', '--no', '--', 'openspecs-export', '31.fr.md', '-o', 'out.docx');
  if (!existsSync(join(dir, 'out.docx'))) throw new Error('the program wrote nothing');
  console.log(`${filename}: the library and the program work from the packed package`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
