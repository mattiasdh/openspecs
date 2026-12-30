// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The program as one file, dist/openspecs.mjs: with the libraries, so that it runs without
// node_modules, and with the neutral Word template. Beside it the licences of all that it holds. The three
// libraries of this repository have to be built.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { build } from 'esbuild';

const root = join(import.meta.dirname, '..');
const OWN = ['openspecs-core', 'openspecs-project', 'openspecs-export'];
const exportFolder = join(root, 'node_modules', 'openspecs-export');

rmSync(join(root, 'dist'), { recursive: true, force: true });
const { metafile } = await build({
  absWorkingDir: root,
  entryPoints: ['src/main.ts'],
  outfile: 'dist/openspecs.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22.12',
  format: 'esm',
  charset: 'utf8',
  metafile: true,
  loader: { '.docx': 'binary' },
  // yaml is CommonJS and asks for modules of Node
  banner: { js: "import { createRequire as requireOf } from 'node:module';\nconst require = requireOf(import.meta.url);" },
  plugins: [{
    name: 'openspecs',
    setup(b) {
      b.onResolve({ filter: /^openspecs-export-template$/ }, () => ({ path: join(exportFolder, 'templates', 'Neutral.docx') }));
      // the libraries have a copy each: one is enough
      b.onResolve({ filter: /^(?:yaml|fflate|docx|character-entities)$/ }, ({ path, kind, pluginData }) =>
        (pluginData || !existsSync(join(root, 'node_modules', path)) ? undefined : b.resolve(path, { kind, resolveDir: root, pluginData: true })));
    },
  }],
});

// ---- the licences: of each package that a file comes from, and of those that docx holds itself

const packages = new Map(); // name to folder
for (const input of Object.keys(metafile.inputs)) {
  const parts = join(root, input).split(sep);
  const at = parts.lastIndexOf('node_modules');
  if (at < 0) continue;
  const depth = parts[at + 1].startsWith('@') ? 3 : 2;
  packages.set(parts.slice(at + 1, at + depth).join('/'), parts.slice(0, at + depth).join(sep));
}
const docx = readFileSync(join(root, 'node_modules/docx/dist/index.mjs'), 'utf8');
for (const [, name] of docx.matchAll(/^\/\/ node_modules\/((?:@[^/]+\/)?[^/]+)\//gm)) packages.set(name, join(root, 'node_modules', name));
const runtimes = new Set([...docx.matchAll(/^\/\/ \\0(@?[^@/]+)/gm)].map(([, name]) => name));
for (const name of runtimes) if (!/^(?:@oxc-project\+runtime|rolldown)$/.test(name)) throw new Error(`docx holds ${name}: its licence is not known`);

const section = (title, text) => `${'='.repeat(78)}\n${title}\n${'='.repeat(78)}\n\n${text.trim()}\n`;
const licenceOf = ([name, folder]) => {
  const { version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
  const file = ['LICENSE', 'LICENSE.md', 'license', 'LICENCE'].map((f) => join(folder, f)).find((f) => existsSync(f));
  if (!file) throw new Error(`${name} has no licence file`);
  return section(`${name} ${version} (${license})`, readFileSync(file, 'utf8'));
};
writeFileSync(join(root, 'dist', 'openspecs.LICENSES.txt'), [
  `openspecs.mjs is one file made of OpenSpecs (openspecs, ${OWN.join(', ')}: Mozilla Public
License 2.0, source at https://github.com/mattiasdh/openspecs) and of the packages below.\n`,
  section('OpenSpecs (MPL-2.0)', readFileSync(join(root, 'LICENSE'), 'utf8')),
  section('PyYAML, parts of which openspecs-core holds in TypeScript', readFileSync(join(root, 'node_modules/openspecs-core/NOTICE.md'), 'utf8')),
  ...[...packages].filter(([name]) => !OWN.includes(name)).sort(([a], [b]) => (a < b ? -1 : 1)).map(licenceOf),
  section('Helpers of Oxc and Babel, in docx (MIT)', readFileSync(join(root, 'scripts/licences/oxc-runtime.txt'), 'utf8')),
  section('Inter 4.1, the font in the neutral template (SIL Open Font License 1.1)', readFileSync(join(exportFolder, 'templates/inter/LICENSE.txt'), 'utf8')),
].join('\n'));
