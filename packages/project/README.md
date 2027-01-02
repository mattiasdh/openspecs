# openspecs-project

The project library of [OpenSpecs](https://github.com/mattiasdh/openspecs), the Open Construction
Specifications format. It reads, writes and changes the outline of a project, `_project.yaml`
(section 11.2 of the format), and the front matter that ties an article to it; it checks quantities,
compares an article with a new edition of its base, compares the answers of its languages, and locks
an article in a shared folder. By Mattias D'Hooghe, under the Mozilla Public License 2.0
(`LICENSE`).

It is written in TypeScript and compiled to ES modules with types. It depends on `openspecs-core` and
`yaml`, has no DOM, reads no files and uses no network: the program that uses it passes the text. Only
`locks` needs Node: it works on the lock files themselves.

```js
import { computeNumbers, moveArticle, parseOutline, writeOutline } from 'openspecs-project';

const outline = parseOutline(text);                                   // throws OutlineError: code, place, message
const next = moveArticle(outline, 'demo:4711', { lot: 'lot-02', path: [0] }, 0);
computeNumbers(next, new Map()).get('demo:4711');                     // '2.1.1'
writeOutline(next);                                                   // everything else as it was
```

Every module can be imported by its path:

| Module | What |
|---|---|
| `outline`, `errors` | `_project.yaml` to a model and back, with line ends, byte order mark and unknown keys; why one is not read |
| `nodes`, `ops` | finding a node, and adding, renaming, moving and removing one |
| `numbers` | the numbers by position, and those set by hand |
| `index-articles` | the article files of a project by `id`, and what does not fit between them and the outline |
| `meta` | the front matter of a new article, and changes to that of a file that leave every other byte alone |
| `copy` | copying from a library or another project: the selection, the plan, the place of a new node |
| `copy-article` | one library article as a project has it: file name, links to its base, place in a lot, references and images |
| `pairing` | which articles of two sources belong together |
| `scheme` | the other names of units and natures in a `_scheme.yaml` |
| `quantities` | the quantity files of a project, their latest lines, and the check of these |
| `checks`, `outline-issues`, `issues` | what does not fit between the outline, the articles and the quantities; the codes and their levels |
| `compare` | an article of a project against the old and the new edition of its base, and a report in Markdown |
| `languages` | the answers that two language files of an article give: what differs, and carrying them over from the main one |
| `locks` | taking, reading and releasing the lock of an article; by its path only (`openspecs-project/locks`) |
| `keys`, `names`, `yaml` | the place of a key among others; the name of a language file; YAML as typed values, where the caller says how a file is refused |

## Keys of your own

Every key that the format does not name stands in `extra`, of the outline or of a node, as parsed. It
keeps its place in the file. A new key goes to the end, or where a list of keys puts it:

```js
import { OUTLINE_KEYS, parseOutline, writeOutline } from 'openspecs-project';

const order = OUTLINE_KEYS.flatMap((k) => (k === 'lots' ? ['phase', 'lots'] : [k]));
const outline = parseOutline(text);
writeOutline({ ...outline, extra: { ...outline.extra, phase: 'tender' } }, order);
```

The operations return the type that they are given, so an object that holds `lots` beside fields of its
own keeps those.

A file that this library wrote comes back byte for byte. Another layout is
written anew, without its comments. A number in `extra` that would lose its spelling (`1.10`) is
read as text and written between quotes.

## Quantities

A project may hold quantity files, `quantities/<YYYY-MM-DD>_<source>.csv`, with commas or semicolons:

```csv
article_id,line,label,quantity,unit,measure,source,element_ref,date
demo:4711,1,Roof zone A,412.30,m2,m1,model,zone:A-R1,2026-12-11
```

`measure` is the `id` of the measurement. It may stay empty when the article has one, or one that is selected, and
may be the `id` of a variant or option that leads to it. Of each source, the one in the name of the file, the latest file
counts, whole: it replaces the older ones, also when it holds no line. A CSV file with another name does not
count, and is told (`W-QTY-FILE`). **Two files that both count may not hold lines of one source** in the column `source`, nor may one have the
name of the other with the mark of a copy, such as ` (1)` or ` - Copie`: that is the error `E-QTY-SOURCE`. A line without `source` takes that of its file. A row with more cells than the header, or fewer than the nine columns up to `date`, refuses the file; the cells of `post` and `post_label` may be left out. The form of these files is not part of the format and may still change.

Two more columns, `post` and `post_label`, may follow `date`, both or neither. They divide an article into sub-posts:

```csv
article_id,line,label,quantity,unit,measure,source,element_ref,date,post,post_label
demo:26-41,1,Ground floor,12,pc,,manual,,2026-12-11,A,830 mm
demo:26-41,2,First floor,4,pc,,manual,,2026-12-11,B,930 mm
```

`post` is one or two letters, `A` to `Z`, then `AA`; blanks around it are left out and small letters become capitals.
`post_label` is one text for all languages; it may stand on one line of the letter only, and only beside a letter.
Of the lines of an article that count, all have a letter or none, and a letter has one label (`E-QTY-POST`). A letter
without a label, and one label for two letters, are warnings (`W-QTY-POST`). A letter of a file that counts that has another label than in the newest older file that gives one is also
`W-QTY-POST`: `relabelledPosts` takes the files that can be read. `knownPosts` gives the letters of all
files, also older ones, so that a letter is not used twice; `letterPlace` gives the place of a letter.

```js
import { indexArticles, latestFiles, latestQuantities, projectChecks, readQuantityFile } from 'openspecs-project';

const { names, issues } = latestFiles(namesInTheFolder); // older files need not be read
const read = latestQuantities(names.map((name) => ({ name, lines: readQuantityFile(name, textOf(name)) })));
const lines = read.lines; // show read.issues beside issues, and print no bill with E-QTY-SOURCE
projectChecks(outline, indexArticles(articles), (rel) => articleText(rel), lines);
// [{ code: 'E-QTY-UNIT', level: 'error', message, article, file, quantity, measures }]
```

`projectChecks` also gives `E-PROJECT-LEVEL1` for a quantity line of a node of level 1. What a code means is
under [Issue codes](#issue-codes).

## Comparing with a new edition

```js
import { readRejected, reportMarkdown, threeWay } from 'openspecs-project';

const changes = threeWay(readRejected(oldBase), readRejected(newBase), readRejected(article));
// [{ path: 'block:b1', status: 'base_only', old, new, project }]
reportMarkdown(changes, '26.41');
```

Blocks belong together by `id`, else by their text. What a project selects or fills in is no change. The
statuses: `same`; `base_only` (offer it), `project_only` (keep it), `both` (decide); `new_in_base`,
`removed_in_base`, `new_in_project`.

## Answers in two languages

```js
import { compareAnswers, copyAnswers } from 'openspecs-project';

compareAnswers(french, dutch);              // [{ kind: 'choice', id: 'c1' }]
const { text, left } = copyAnswers(french, dutch); // dutch with the answers of french
```

An answer is the selection of a choice, property or variant, what is kept or dropped of an optional part, and
the value of a fill or property. A default that is not selected and an empty answer are none; a given answer
against none differs. They are matched by id; what only one file has is not reported, and neither are
measurements (`E-MEASURE-LANG`). Pending marks are read as rejected.

Two values are compared by their numbers, in order (`numbersIn`), and two without any number are not compared,
so words alone never differ. `1 000`, `1.000` and `1000` are equal, except in a fill or property with a unit or
`type=number`, where a value that is wholly a number is read as section 6.6 of the format writes it: `1.000` is
one. Section 11 of the format says how a number is read. Not compared: signs such as ≥ and ≤, units typed in a
value, and the texts of options.

`copyAnswers` takes the first text, that of the main language, as right. It copies answers and never removes one:
where the main file gives none, and where one of two values is in words, the translation keeps its own. A group
of variants changes only when the main file selects one of it. What stands in a pending mark is left alone.
`left` names every difference that was not copied. `projectChecks` gives `W-ANSWER-LANG`, once for an article, on
its main file, with `answers` per language.

## Locks

```js
import { acquire, LockHeld, release } from 'openspecs-project/locks';

const { session } = acquire('lot-01/26-41.fr.md', 'Ann'); // throws LockHeld: e.holder.user, e.holder.expires
release('lot-01/26-41.fr.md', 'Ann', { session });
```

`<main-language file>.lock` holds an article for half an hour, in all its languages; taking it again renews it. A
lock belongs to a user, or, when `session` is given, to that session only. Locks are advisory: a program
has to ask. Finding the lock file reads the folder: for many articles, `lockPaths(paths)` reads each folder once, and
`acquire`, `readLock` and `release` take what it gives as `file`.

## Issue codes

The codes about files of the format, such as `E-MEASURE` or `E-PROJECT`, are listed in section 9 of the
[format](../../format/openspecs-1.0.md). This library, `openspecs-export` and the program `openspecs` also give these,
all in `LEVELS`:

| Code | Level | Meaning |
|---|---|---|
| `E-ARTICLE-MISSING` | error | an article without a file, without one in its main language, or with one that cannot be read |
| `W-ARTICLE-UNLISTED` | warning | an article file whose article is not in the outline |
| `W-ARTICLE-DUPLICATE` | warning | a second file of one article and language; the first is used |
| `W-LANG-MISSING` | warning | a title or article without one of the languages of the project |
| `W-VARIANT-UNSELECTED` | warning | variants of which none is selected or the default |
| `W-UNCONFIRMED` | warning | defaults, and optional parts neither kept nor dropped, that print though nobody confirmed them; once for each article |
| `W-PROP-UNFILLED` | warning | a property or choice in the description of the bill that prints « … » |
| `W-QTY-FILE` | warning | a CSV file in `quantities/` whose name is not `<YYYY-MM-DD>_<source>.csv`: its lines do not count |
| `E-QTY-SOURCE` | error | two quantity files that count and would count twice: they hold lines of one `source`, or one has the name of a copy of the other. The articles in these files get no quantity |
| `E-QTY-ORPHAN` | error | a quantity line for an article that is not in the project |
| `E-QTY-WHEN` | error | a quantity line that does not say for which measurement it is, or names one that is not there |
| `E-QTY-UNIT` | error | a quantity line in another unit than its measurement |
| `E-QTY-POST` | error | an article with quantity lines with and without a letter of a sub-post, or a letter with two labels |
| `W-QTY-POST` | warning | a sub-post without a label, two sub-posts of an article with the same one, or a letter with another label than in an older file |
| `W-QTY-MISSING` | warning | a measured article without a quantity line; not for memory (`PM`) or a lump sum |
| `I-QTY-UNSELECTED` | info | a quantity line for what is not in use, or for memory (`PM`); left out |
| `W-EPROC-NOMEASURE` | warning | e-Procurement: an article without a measurement |
| `E-EPROC-NATURE` | error | e-Procurement: a nature that is missing or not in the table |
| `E-EPROC-UNIT` | error | e-Procurement: a unit that is missing or not in the table; an unknown unit is printed as written |
| `W-REF-NOTFOUND` | warning | copying: a reference that the library does not have |
| `W-REF-CONFLICT` | warning | copying: a reference that the library and the project have differently; the project keeps its own |
| `W-FIGURE-MISSING` | warning | copying: an image or another linked file that is not copied |

## Working on it

Build `packages/core` first (`npm ci && npm run build` there). Then, in this folder, run `npm ci` and
`npm run check`: types, tests, build, and the packed package used by plain Node.

The package is private and is not published to a registry.
