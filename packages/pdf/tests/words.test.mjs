// Cross-check of the PDF of the built-in converter: the words poppler reads in it are those of the
// Word file, in the same order. The three files of examples/word_pdf. Apart from what a page adds:
// header and footer, the first row of a table that goes on, the page numbers of the contents list.
// Skipped unless pdftotext, pdffonts and cargo are here. No dependencies:
// `node --test tests/words.test.mjs`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const CRATE = fileURLToPath(new URL('..', import.meta.url));
const has = (program, arg) => spawnSync(program, [arg]).status === 0;
const missing = [['pdftotext', '-v'], ['pdffonts', '-v'], ['cargo', '--version']].filter(([p, a]) => !has(p, a));
const docx = (name) => join(CRATE, 'examples', 'word_pdf', `${name}.docx`);

/** The lines a page of each file starts with. */
const PAGE = [
  ['neutral', /^DEMO \d+ \/ \d+\n/],
  ['bureau-a', /^Bureau A(?:, architectes DEMO\nCahier des charges, 23 décembre 2026 \d+ \/ \d+| sprl, rue Haute 1, 1000 Bruxelles)\n/],
  ['atelier-b', /^A ?T ?E ?L ?I ?E ?R B Projet de démonstration\nDEMO \d+\n|^Atelier B bv, Hoogstraat 1, 9000 Gent\n/],
];
const TABLE = 'Code Désignation Exigence\n';

/** Broken at hyphens too, where a line can end. */
const words = (text) => text.normalize('NFKC').split(/[\s\-\u2010•]+/).filter(Boolean);

/** The text of one part of a zip file, found by its central directory. */
function part(path, name) {
  const zip = readFileSync(path);
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const local = zip.readUInt32LE(at + 42);
      const data = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const bytes = zip.subarray(data, data + size);
      return (method === 0 ? bytes : inflateRawSync(bytes)).toString('utf8');
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  throw new Error(`${name} is not in ${path}`);
}

function wordsOfDocx(path) {
  const xml = part(path, 'word/document.xml');
  return words(xml
    .replace(/PAGEREF .*?<w:t>\d+<\/w:t>/g, '')
    .replace(/<w:instrText.*?<\/w:instrText>/g, '')
    .replace(/<\/w:p>|<w:tab\/>|<w:br\/>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&'));
}

function wordsOfPdf(path, header) {
  const { stdout, status } = spawnSync('pdftotext', ['-raw', '-enc', 'UTF-8', path, '-'], { encoding: 'utf8' });
  assert.equal(status, 0);
  const pages = stdout.split('\f').slice(0, -1);
  assert.ok(pages.length > 5);
  const text = pages.map((page) => {
    assert.match(page, header);
    return page.replace(header, '');
  }).join('')
    .replace(/ ?\.{4,} ?\d+$/gm, '')
    .replace(/^– /gm, '') // the list mark of bureau-a, which is no text in the Word file
    .replace(/W\/m([2²])\sK/, 'W/m$1K'); // poppler sees a new line after a raised figure
  const [before, ...rest] = text.split(TABLE);
  assert.ok(rest.length > 1, 'the first row is repeated on the next page');
  return words([before, rest.join('')].join(TABLE));
}

const skip = missing.length > 0 && `not here: ${missing.map(([p]) => p).join(', ')}`;

describe('the PDF made without Word', { skip }, () => {
  let out;
  const pdf = (name) => join(out, `${name}.pdf`);
  before(() => {
    out = mkdtempSync(join(tmpdir(), 'openspecs-pdf-'));
    const cargo = ['run', '--quiet', '--locked', '--manifest-path', join(CRATE, 'Cargo.toml'), '--'];
    for (const [name] of PAGE) {
      const r = spawnSync('cargo', [...cargo, docx(name), pdf(name), '--with', 'builtin'], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stdout + r.stderr);
    }
  }, { timeout: 900_000 });
  after(() => out && rmSync(out, { recursive: true, force: true }));

  for (const [name, header] of PAGE) {
    it(`${name} has the words of the Word file`, () => {
      assert.deepEqual(wordsOfPdf(pdf(name), header), wordsOfDocx(docx(name)));
    });
  }

  it('is set in the font inside the Word file, also where another Inter is installed', () => {
    const { stdout } = spawnSync('pdffonts', [pdf('neutral')], { encoding: 'utf8' });
    const fonts = stdout.trim().split('\n').slice(2);
    assert.ok(fonts.length > 0);
    for (const font of fonts) assert.match(font, /^\S*Inter\S* +CID TrueType .* yes /);
  });
});
