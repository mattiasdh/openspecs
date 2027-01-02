# openspecs

The command line of [OpenSpecs](https://github.com/mattiasdh/openspecs), the Open Construction
Specifications format. It works on articles and on whole projects: Word and Excel, copying from a
library, numbering, quantities, the rules that tie articles to a model, comparison with a new edition,
review marks and locks. By Mattias D'Hooghe, under the Mozilla Public License 2.0 (`LICENSE`).

The program is one file, `dist/openspecs.mjs`. It holds the libraries of this repository and the neutral
Word template, and runs with Node 22.12 or later, without `node_modules`.
`dist/openspecs.LICENSES.txt` has the licences of what it holds, and travels with it.

Importing a published model, checking articles and making a `.spec` package is the work of
[`openspecs-import`](../import/).

## Running it

The package is not published to a registry, so the program is built from a clone of the repository:

```
cd packages/core && npm ci && npm run build
cd ../project && npm ci && npm run build
cd ../export && npm ci && npm run build
cd ../elementspecs && npm ci && npm run build
cd ../cli && npm ci && npm run build
node dist/openspecs.mjs --help
```

Below, `openspecs` stands for `node <path>/openspecs.mjs`.

| Command | What |
|---|---|
| `docx <project \| folder or files…> -o out.docx [--lang] [--title] [--code] [--template]` | a project, or articles, as a Word file |
| `eprocurement <project> -o out.xlsx [--lang fr\|nl]` | the bill of quantities of a project as Excel, in the e-Procurement layout |
| `outline <project> [--lang]` | the outline with its numbers, and what does not fit between it and the files |
| `copy <library article> <project> --lot <key> [--code] [--commit]` | an article of a library, in all its languages, into a lot |
| `renumber <project>` | the number of each article into its files |
| `quantities <project>` | the check of the measurements and the quantity files; an article that cannot be read is an error |
| `elements <project> [<elements.json> [--by-element] [--new-letters]]` | `_elements.yaml` checked against the project; with a list of model elements, what model and specification do not agree on |
| `compare <old base> <new base> <project article> [-o report.md]` | an article against two editions of its base; `-o` writes a new file only. The order of paragraphs is not compared |
| `marks <article or folder>` | the review marks |
| `resolve <article or folder> --accept \| --reject [--author]` | accepting or rejecting them |
| `ids <articles…>` | an id for each block, as before a translation |
| `lock <article> [--ttl seconds]`, `unlock <article>` | the lock of an article in a shared folder |

`openspecs <command> --help` says more. A project is a folder with a `_project.yaml` (section 11.2 of the
format).

## What it prints and how it ends

| Exit code | Meaning |
|---|---|
| 0 | done |
| 1 | done, but there are errors in the text: an issue of level `error`, an article that cannot be read, or a broken review mark (`marks`) |
| 2 | refused, and nothing is written: a wrong option, a project file or a list of elements that cannot be read, open review marks, the lock of somebody else |

Results are on stdout. A refusal is one line on stderr that starts with `error: `. An issue is a line
`<level> <code> <file>:<line> <message>`, with `-` for a line that is not known, and after the issues stands
their number (`1 errors, 2 warnings`; what is for information counts as a warning).

Each file is written whole or not at all, and only when its content changes. A command that writes several puts the
first ones back when a later one fails, and Ctrl-C or a request to stop waits until they are all written. A program that
is killed in the middle, or a power cut, can still leave some of the files changed and others not, with a lock that ends
after 5 minutes at most. The outline is written last, so a copy that was cut off is not in it. The temporary files of
such a run, `.<name>.<id>.openspecs.tmp`, go with the next run that writes in the folder, an hour later or more. A
file that is read-only is not overwritten.

## Word

A folder with a `_project.yaml` is printed as that project: lots, sections and articles in the order of the
outline, with their numbers. The title, code and first language of the project count unless an option
names others. What has no text in `--lang` is printed in the first language, marked, with a gap.
A Markdown file in the folder of a lot that is not named `<name>.<lang>.md`, such as the copy that a shared folder makes
of a conflict, does not print: that is the gap `ARTICLE_FILE`, and `W-ARTICLE-FILE` in the other commands.

Another folder, or files, are printed as articles, in French unless `--lang` says otherwise. A folder is read with
its subfolders, except those whose name starts with `_` or `.`. The program takes the `.md` files that have front
matter and are in the language, or in no stated language. A file name states a language when it ends in
`.<lang>.md` and `<lang>` is `fr`, `nl`, `en` or the language of the `lang` in its front matter. When the name
and the front matter disagree, the front matter is taken and the program says so. Only the primary subtag counts,
in any case: `fr-BE` is `fr`.

The program lists on stderr the files it skips: those in another language, without front matter or unreadable,
links in a folder that lead outside it, and a file with the `id` of a file already taken. An article
that has files but none in the language is the gap `LANG_MISSING`.

Articles are sorted by `code` in natural order (`31.9` before `31.10`). When `_scheme.yaml` has an
`order`, they are first sorted by the place in it of the code at the top of their parent chain
(section 11 of the format); with several folders that have one, the last is taken. The level of an article
follows its `parent`: one below the parent when the parent is among the articles, else 1. Articles
whose parents form a cycle get level 1, and the program says so.

A figure is read from beside its article; it has to lie in the project or folder given, or, with several folders or
files, in the deepest folder that holds them all. `_references.yaml` in a given folder, or beside a given file,
gives the codes printed for references. From `_scheme.yaml` the program takes `order`, `unit_aliases` and
`nature_aliases`. **Own labels of units and natures (`units`, `natures`) are not printed:** the core library has a
fixed table, and the program says which declarations it does not use.

The template is the neutral one unless `--template` names another; [`openspecs-export`](../export/) says what a
template has to hold. What is undecided or missing, or prints as proposed though nobody confirmed it
(`UNCONFIRMED`), is a line `gap <code> <article> <details>`, and the last
line gives the number of gaps.

## Copying

`openspecs copy library/26/26-41.fr.md project --lot lot-01` writes `project/lot-01/demo-26-41.fr.md` and the
files of its other languages, `demo` being the scheme. The copy has the keys of the format that link it to its
base and its project; every other key and the text stay as they are written. The article goes to the end
of the lot in `_project.yaml`; its place within the lot can be changed there, and its number comes with
`renumber`.

- **A new project** needs `--code`; a lot that is not there is made.
- **References:** the documents that the article cites go to the `_references.yaml` of the project. An entry
  that is there stays (`W-REF-CONFLICT` when the library has another); new ones are added at the end, and nothing else
  in the file changes.
- **Images**, `![…](…)`, go to `_media/` of the project, and the links follow. One that cannot come along keeps its link
  and gives `W-FIGURE-MISSING`. So does a file that is linked in another way: `<img src>`, `![…][name]` or
  `[text](file)`. What stands in code or in a comment is left alone.
- **Rules:** the nearest `_elements.yaml` from the folder of the article upwards, also above the library, gives them. The links that name the article go to that of the project, with the
  properties that they name; a project without the file gets one. `rules: <keys>` names them. What the project has stays,
  and is told where the library says otherwise: `kept as it is in the project: link <key>`; when that link names none of the copied articles, the line says so,
  and which article then has no rule. When one of the two files is not
  read, the article is copied without rules, and `no rules:` says why.
- **An article that the project has** is never copied over.

## Quantities

The quantity files are `quantities/<YYYY-MM-DD>_<source>.csv`; the [README of openspecs-project](../project/README.md#quantities)
says what they hold. Of each source the latest file counts, whole. A CSV file with another name does not count
(`W-QTY-FILE`). In the Excel file, the quantity of an article is empty when one of its lines has an error: a sum
without that line would look complete. Two files that hold lines of one `source`, or a file and a copy of it by its
name, would count twice: that is the error `E-QTY-SOURCE`, and no Excel file is written.

With the columns `post` and `post_label`, the lines of one article can be priced apart, as sub-posts `A`, `B`, ...:
the row of the article then has no nature, unit or quantity, and a row follows for each letter, such as `1.1.1.A`,
with the title and the label. Lines with and without a letter of one article, and a letter with two labels, are the
error `E-QTY-POST`: the quantities of its sub-posts stay empty. A letter that has another label than in an older file
gets the warning `W-QTY-POST`: a letter that was sent out keeps its meaning.

## Model elements

`openspecs elements` reads `_elements.yaml` of a project, the rules of ElementSpecs that say which article describes
which model elements, and, when it is given one, a JSON list of the elements of a model
([`examples/`](../../examples/) has both). It prints what the limits of the file leave out, the sub-posts of each
article that elements reach, and a line for each thing on which model and specification do not agree. With
`--by-element` it prints each type of element with the articles that describe it, layer by layer, instead of each
article; `+` marks an article that comes on top of another. A sub-post keeps the letter
that a quantity file gives its label, also a file that no longer counts; `*` marks a letter that no file
holds yet. A quantity file that cannot be read refuses the command; another CSV file is passed over. `--new-letters`
sorts and letters all sub-posts anew, without looking at the quantity files, for use until the specification is sent out. A report is no error in a text and does not change the exit code; `E-ELEM-ARTICLE`,
`E-ELEM-CHECK` and an article that cannot be read give 1. A key of the file that is not read is a warning,
`W-ELEM-KEY`. Without `_elements.yaml`, with a file or a list that is not
read, the command is refused. The other commands do not look at the file.

A report names elements by their Element ID (a zone by its number), else by their guid, with the model where the file
has several; where elements are only counted by their Element ID, the line then names the models. Control characters from a file never reach the terminal: a line break is printed as a blank, others as U+FFFD.

## Locks

People who share a folder can hold an article while they work on it: `openspecs lock` writes
`<main-language file>.lock`, which counts for half an hour and for all languages of the article.

- `copy`, `renumber`, `resolve` and `ids` hold the files that they change while they write. When somebody else
  holds one of them, they say who and until when, and write nothing at all.
- A lock belongs to a session, not to a person. That of this program is `openspecs:<user>`, so that a later
  `openspecs` of the same user can renew and release it, and neither touches the lock that another program,
  such as an editor, holds for that person.
- `--user` gives the name; without it, that of the account. **Use the same one for `lock`, the commands between
  and `unlock`.**
- `--session`, or the variable `OPENSPECS_SESSION`, tells two runs of one person apart, such as two conversations with an
  assistant: the session is then `openspecs:<user>:<session>`.

A lock is a sign to others, not a barrier: a program has to ask for it.

## Working on it

Build the four libraries as above. Then, in this folder, run `npm ci` and `npm run check`: types, build,
tests on the built file in a folder without `node_modules`, and the packed package installed and
started. `OPENSPECS_DEBUG=1` prints where an error came from.
