// The package as another program gets it: packed, installed in an empty folder, read by plain Node.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'openspecs-core-'));
const npm = (...args) => execFileSync('npm', args, { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' });
try {
  const [{ filename, files }] = JSON.parse(npm('pack', root, '--json', '--ignore-scripts'));
  const names = files.map((f) => f.path);
  for (const f of ['LICENSE', 'NOTICE.md', 'README.md', 'dist/index.js', 'dist/index.d.ts']) if (!names.includes(f)) throw new Error(`not in the package: ${f}`);
  writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}');
  npm('install', `./${filename}`, '--no-audit', '--no-fund');
  const modules = names.filter((f) => f.startsWith('dist/') && f.endsWith('.js')).map((f) => f.slice(5, -3)).filter((m) => m !== 'index');
  writeFileSync(join(dir, 'use.mjs'), `
    import { readFileSync } from 'node:fs';
    import { parseDoc, writeDoc } from 'openspecs-core';
    for (const m of ${JSON.stringify(modules)}) await import('openspecs-core/' + m);
    const md = readFileSync(process.argv[2], 'utf8');
    if (writeDoc(parseDoc(md)) !== md) throw new Error('the text did not come back');
  `);
  execFileSync(process.execPath, [join(dir, 'use.mjs'), join(root, '../../conformance/markdown/701-clause/input.md')], { stdio: 'inherit' });
  console.log(`${filename}: ${modules.length + 1} modules, the clause comes back as it was`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
