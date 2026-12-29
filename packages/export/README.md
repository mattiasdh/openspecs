# openspecs-export

The export library of [OpenSpecs](https://github.com/mattiasdh/openspecs), the Open Construction
Specifications format. It writes articles, or a whole project, into a Word file made from a template,
and the bill of quantities of a project into Excel. By Mattias D'Hooghe (architectesassoc+), under
the Mozilla Public License 2.0 (`LICENSE`).

It is written in TypeScript and compiled to ES modules with types. It depends on `openspecs-core`,
`openspecs-project`, `docx`, `fflate` and `yaml`, and needs Node 22.12 or later for the program.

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

**The e-Procurement layout has not been tried with the platform or opened in Microsoft Excel.** It is
based on the manual of the platform of 2009, and has been checked with LibreOffice and openpyxl.

Word works out the page numbers of a contents list. When the template has one, Word asks at opening
whether to update the fields.

## Program

The package is not published to a registry, so the program is run from a clone of the repository:

```
cd packages/core && npm ci && npm run build
cd ../project && npm ci && npm run build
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

A project with its `_project.yaml` is not read as such: the program takes its articles as any other. The
library writes a project (below).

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
| `projectDocument(input)`, `projectDocumentSteps(input)` | a whole project to a list of blocks and gaps, at once or node by node |
| `projectMarks(files)` | as `openMarks`, for the article files of a project |
| `billOfQuantities(outline, index, read, lines, codes)` | a project to the rows of its bill of quantities, and what is wrong or missing |
| `eprocurementXlsx(bill, lang)`, `eprocurementRows(bill, lang)` | the bill in the e-Procurement layout: the Excel file, or its cells |
| `writeSheet(name, rows, { numberFormat })` | rows of texts and numbers as an Excel file with one sheet. A text stays text, also `=SUM(A1)` or `1.10` |
| `textDiffers(text, use, codes)`, `isUnsettled(text)` | whether the text of a measurement names another unit or nature than its data (`E-MEASURE-TEXT`), and whether it stands in text alone |
| `checkTemplate(bytes)` | why a Word file cannot be a template (`blocking`), and the styles it lacks |
| `writeDocx(doc, template, images, { date, askUpdate })` | the Word file and the gaps found while writing it. The same input gives the same bytes |
| `readImage(bytes)` | type and size of a PNG, JPEG, GIF or BMP image, else `null` |

`buildDocument`, `projectDocument`, `articleBlocks`, `renderArticle` and `billOfQuantities` throw
`OpenMarkError` for an open mark: `article` is the `id` of its article, `title` says whose title it is. Every
other module, except the program `cli`, can be imported by its path, such as
`openspecs-export/template/fields`.

`codes` comes from `codesWith(units, natures)` of `openspecs-core/office`, each an object from alias
to key, as `unit_aliases` and `nature_aliases` in a `_scheme.yaml`.

## A project

A project is an outline, `_project.yaml` (section 11.2 of the format), with its article files beside it.
`openspecs-project` reads the outline, the index of the files and the quantities.

```js
import { indexArticles, latestQuantities, parseOutline, readQuantityFile } from 'openspecs-project';
import { billOfQuantities, eprocurementXlsx, projectDocument, projectMarks } from 'openspecs-export';

// files: a Map from the path in the project (`lot-01/31-1.fr.md`) to the text, for every language
if (projectMarks(files).length) throw new Error('marks to review');
const outline = parseOutline(projectYaml);

const doc = projectDocument({ outline, files, lang: 'fr' }); // then writeDocx, as above

const lines = latestQuantities(quantityFiles.map(({ name, text }) => ({ name, lines: readQuantityFile(name, text) })));
const index = indexArticles([...files].map(([rel, text]) => ({ rel, text })));
const bill = billOfQuantities(outline, index, (rel) => files.get(rel) ?? null, lines);
writeFileSync('bill.xlsx', eprocurementXlsx(bill, 'fr'));
console.log(bill.issues); // [{ code: 'E-QTY-UNIT', level: 'error', message, article, file }]
```

`projectDocument` prints lots, sections and articles in the order of the outline, with their numbers.
What has no text in `lang` is printed in the main language, with a mark before its title and the gap
`LANG_MISSING`. `input` may also hold `refs`, `codes`, and `lotLabels`: from the key of a lot to
what is printed before its title in place of its code.

## The bill of quantities

`billOfQuantities` gives a row for each lot, section and article, with number, level, code of the base
article, title and description per language, and nature, unit, quantity and unit price. The description of an
article is its title, then its properties and its choices. The bill knows nothing of Excel: the layout of
another country or platform is another function on the same rows.

An article counts by its measurement in use (section 7 of the format). The quantity is the sum of its lines,
to 4 decimals; a lump sum (`PG` in `EUR`) without lines counts as 1. What is not certain is left empty, with an issue:

| Code | Level | Meaning |
|---|---|---|
| `E-ARTICLE-MISSING` | error | an article without a file, or one that cannot be read |
| `E-MEASURE` | error | the selections lead to several measurements, and none is in use |
| `E-MEASURE-LANG` | error | the languages of an article lead to different measurements |
| `E-EPROC-NATURE`, `E-EPROC-UNIT` | error | a nature or unit that is missing or not in the table; an unknown unit is printed as written |
| `E-QTY-UNIT` | error | a quantity line in another unit than the measurement; left out |
| `E-QTY-WHEN` | error | a quantity line that does not say for which measurement it is, or names one that is not there; left out |
| `W-EPROC-NOMEASURE` | warning | an article without a measurement |
| `W-LANG-MISSING` | warning | a title or article without one of the languages of the project |
| `W-PROP-UNFILLED` | warning | a property or choice in the description that prints « … » |
| `W-VARIANT-UNSELECTED` | warning | variants of which none is selected or the default |
| `W-QTY-MISSING` | warning | a fixed quantity (`QF`) in `EUR` without a line |
| `I-QTY-UNSELECTED` | info | a quantity line for what is not in use, or for memory (`PM`); left out |

Other articles without a quantity line, and lines for an article that is not in the project, are told by
`projectChecks` of `openspecs-project`.

`eprocurementXlsx` writes the layout of the Belgian e-Procurement platform: one sheet, « Métré », with the
columns Article, Référence, Récapitulatif NL, Descriptif NL, Récapitulatif FR, Descriptif FR, TVA, Nature,
Unité, Quantité and Prix unitaire. It shows French and Dutch only; `lang` is the language of the codes of natures and
units. TVA stays empty. An article for memory has a dash for unit, quantity and price; a sum to
justify (`SAJ`) has its amount as quantity and 1 as price. A text of more than 32767 characters, which no cell
holds, throws a `RangeError`. The same bill gives the same bytes.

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

Build `packages/core` first, then `packages/project` (`npm ci && npm run build` in each). Then, in this folder, run `npm ci` and
`npm run check`: types, build, tests, and the packed package used by plain Node.

The package is private and is not published to a registry.
