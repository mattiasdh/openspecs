# openspecs-export

The export library of [OpenSpecs](https://github.com/mattiasdh/openspecs), the Open Construction
Specifications format. It writes articles into a Word file made from a template. By Mattias D'Hooghe
(architectesassoc+), under the Mozilla Public License 2.0 (`LICENSE`).

It is written in TypeScript and compiled to ES modules with types. It depends on `openspecs-core`,
`docx`, `fflate` and `yaml`, and needs Node 22.12 or later for the program.

## What it does

- Each article is printed with its heading and its text as decided: the chosen options, filled
  values, selected variants and the measurement in use.
- What cannot be printed, or is still undecided, is reported as a gap. A choice with a default and
  an optional part without answer are the exception: they print without a gap. In a project article,
  `openspecs-import check --level ready` reports them (`W-OPEN`).
- An article or title with an open review mark is refused.
- The Word file keeps the cover, header, footer, logo, margins and styles of the template, and its
  contents list is filled with the headings.
- The text is marked as French (`fr-BE`), Dutch (`nl-BE`) or, for any other language, English
  (`en-GB`).

## Limits

The output has been checked with LibreOffice and by reading the XML of the files. **It has not yet
been opened in Microsoft Word on Windows or macOS.**

Word works out the page numbers of a contents list. When the template has one, Word asks at opening
whether to update the fields.

## Program

The package is not published to a registry, so the program is run from a clone of the repository:

```
cd packages/core && npm ci && npm run build
cd ../export && npm ci && npm run build
npx openspecs-export <folder or files…> -o out.docx
```

In the text below, `openspecs-export` stands for `npx openspecs-export` in `packages/export`.

```
openspecs-export <folder or files…> -o out.docx [--lang fr] [--title …] [--code …] [--template file.docx]
```

A folder is read with its subfolders, except those whose name starts with `_` or `.`. The program
takes the `.md` files that have front matter and are in the language given by `--lang` (`fr` without
it), or in no stated language. A file name states a language when it ends in `.<lang>.md` and
`<lang>` is `fr`, `nl`, `en` or the language of the `lang` in its front matter. When the name and the
front matter disagree, the front matter is taken and the program says so. Only the primary subtag
counts, in any case: `fr-BE` is `fr`.

The program lists the files it skips: those in another language, without front matter or unreadable,
links in a folder that lead outside it, and a file with the `id` of a file already taken. An article
that has files but none in the language is listed as the gap `LANG_MISSING`.

Articles are sorted by `code` in natural order (`31.9` before `31.10`). When `_scheme.yaml` has an
`order`, they are first sorted by the place in it of the code at the top of their parent chain
(section 11 of the format); with several folders that have one, the last is taken. The level of an article
follows its `parent`: one below the parent when the parent is among the articles, else 1. Articles
whose parents form a cycle get level 1, and the program says so. A figure is
read from beside its article; it has to lie in the folder given, or, with several folders or files,
in the deepest folder that holds them all. `_references.yaml` in a given folder, or beside a given
file, gives the codes printed for references.

From `_scheme.yaml`, in the same places, the program takes `order`, `unit_aliases` and `nature_aliases`. **Own
labels of units and natures (`units`, `natures`) are not printed:** the core library has a fixed
table, and the program says which declarations it does not use. The rest of `_scheme.yaml`, its
profile included, is not read.

`--title` is the name of the folder without it, and `--code` is empty. The template is the neutral
one of the package unless `--template` names another.

The program prints the gaps and exits with code 0 when it has written the file. It exits with code 1
when nothing was written: no article in the language, open review marks, a template that cannot be
used, or an output that is not allowed. The output has to end in `.docx` and may not be one of the
articles or the template.

## Library

```js
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { codesWith } from 'openspecs-core/office';
import { buildDocument, checkTemplate, readImage, writeDocx } from 'openspecs-export';

const template = readFileSync('template.docx');
if (checkTemplate(template).some((issue) => issue.blocking)) throw new Error('not a template');

// the folder that `path` of an entry and of a figure start from
const root = 'library';
const path = 'roofs/31-1.fr.md';

const doc = buildDocument({
  code: 'P1',
  title: 'School',
  lang: 'fr',
  entries: [
    { kind: 'heading', level: 1, number: '1', title: 'Roofs' },
    { kind: 'article', level: 2, path, text: readFileSync(join(root, path), 'utf8') },
  ],
  refs: new Map([['EN-13171', 'NBN EN 13171']]),
  // aliases of units and of natures; without `codes`, only those of the core library
  codes: codesWith({ Stk: 'st' }, {}),
});
const images = new Map();
for (const block of doc.blocks) {
  if (block.kind === 'figure' && block.src && existsSync(join(root, block.src))) {
    // a file that is missing or of another type is left out and becomes a FIGURE_MISSING gap
    const image = readImage(readFileSync(join(root, block.src)));
    if (image) images.set(block.src, image);
  }
}
const { bytes, gaps } = await writeDocx(doc, template, images, { date: '2026-12-28', askUpdate: true });
writeFileSync('out.docx', bytes);
console.log([...doc.gaps, ...gaps]);
```

| Export | What |
|---|---|
| `buildDocument(input)` | headings and articles to a list of blocks and gaps. Without `number`, an article prints its own `code`. `path` is relative to the root of the files; the figures are found from it |
| `articleBlocks(input)` | one article to its blocks and gaps, for a program that builds the document itself; `null` when it cannot be read. `input` holds `text`, `path`, `level` (1 to 9) and `lang`, and if wanted `id`, `number`, `mark` (printed between number and title), `heading` (runs printed in place of number, mark and title), `refs` and `codes` |
| `renderArticle(text, options)` | the text of one article to blocks and gaps, without its heading; with `mode: 'base'` every option, variant and measurement, as a library shows them |
| `openMarks(files)` | the article files that hold open or broken review marks |
| `checkTemplate(bytes)` | why a Word file cannot be a template (`blocking`), and the styles it lacks |
| `writeDocx(doc, template, images, { date, askUpdate })` | the Word file and the gaps found while writing it. The same input gives the same bytes |
| `readImage(bytes)` | type and size of a PNG, JPEG, GIF or BMP image, else `null` |

`buildDocument`, `articleBlocks` and `renderArticle` throw `OpenMarkError` for an open mark. Every
other module, except the program `cli`, can be imported by its path, such as
`openspecs-export/template/fields`.

`codes` comes from `codesWith(units, natures)` of `openspecs-core/office`, each an object from alias
to key, as `unit_aliases` and `nature_aliases` in a `_scheme.yaml`.

## Making a template

A template is an ordinary Word file (`.docx` or `.dotx`).

1. Open a letterhead or an earlier specification in Word and save it under a new name.
2. Delete the text of the specification. Keep the cover, header, footer, logo and contents list.
3. Where the specification must start, type `{{content}}` alone in its paragraph: no other text,
   picture, tab or manual page break beside it. It must be in the text of the document, not in a
   header, footer, footnote, text box or contents list. A table cell is allowed.
4. Type the other fields where they are wanted: cover, header, footer or text box.
5. Set the styles as wanted, save, and try it with `--template`.

To start the specification on a new page, set "Page break before" on the paragraph of the content
field, or put a page or section break on a line of its own above it. A contents list is Word's own
table of contents, placed before the content field; its old entries are replaced. A list of figures
is left as it is.

Macros and passwords are refused. A template may unpack to 60 MB at most, with 10 MB of XML and 200
parts.

## Fields

Type a field exactly as written: two braces on each side, no spaces, small letters. The value takes
the look of the field.

| Field | Is replaced by |
|---|---|
| `{{content}}` | the specification itself; exactly once in the file |
| `{{project.code}}` | the code of the project (`--code`) |
| `{{project.title}}` | the title of the project (`--title`) |
| `{{document.title}}` | "Cahier des charges", "Bestek" or "Specification" |
| `{{date}}` | the date of the export, written out |
| `{{lang}}` | the language of the export |

An unknown name between double braces, and a known name with spaces or with a brace too few or too
many, refuse the template, because they would be printed as typed. Text of an article that looks
like a field is printed as written.

## Word styles

The styles are found by their English name, which every Word stores whatever its language.

| Style | Used for |
|---|---|
| `Normal` | the running text |
| `heading 1`, `heading 2`, `heading 3`, `heading 4`, `heading 5`, `heading 6`, `heading 7`, `heading 8`, `heading 9` | headings and article titles, by depth |
| `List Bullet` | items of lists |
| `Caption` | captions of figures |
| `Table Grid` | tables |
| `SPEC Callout` | boxed notes; without it, a callout gets a thin grey frame |
| `toc 1`, `toc 2`, `toc 3`, `toc 4`, `toc 5`, `toc 6`, `toc 7`, `toc 8`, `toc 9` | lines of the contents list |
| `Hyperlink` | web addresses |

Word keeps a built-in style in a file only once it has been used. A missing style does not stop the
export: the text gets a simple look, and a missing heading takes the look of the one above. Deeper
than nine levels, a title is a bold paragraph. Headings carry their numbers, so numbering from a
heading style is switched off in the output.

## The neutral template

`templates/Neutral.docx` is set in Inter 4.1, whose four faces are embedded in the file, under the
SIL Open Font License 1.1 (`templates/inter/LICENSE.txt`). `scripts/make-neutral-docx.mjs` makes it.

## Working on it

Build `packages/core` first (`npm ci && npm run build` there). Then, in this folder, run `npm ci` and
`npm run check`: types, build, tests, and the packed package used by plain Node.

The package is private and is not published to a registry.
