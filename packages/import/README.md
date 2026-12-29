# openspecs-import

Imports the two published Belgian model specifications for building works into OpenSpecs 1.0 articles:

- the BBW (Bouwtechnisch bestek woningbouw), the Flemish model specification, in Dutch;
- the CCTB (Cahier des charges type bâtiments), the Walloon model specification, in French.

The same program checks articles and packs a library as a `.spec` package.

## Use

Python 3.11 or later is needed. With [uv](https://docs.astral.sh/uv/), from this folder:

```
uv run openspecs-import bbw <zip> <xlsx> <folder> --edition 2025.0
uv run openspecs-import cctb <zip> <folder> --edition 01.13
uv run openspecs-import check <file or folder> [--level readable|ready] [--profile be]
uv run openspecs-import index <folder>
uv run openspecs-import pack <folder> <file.spec>
uv run openspecs-import verify <file.spec>
```

`uv build` makes a wheel, which installs the command `openspecs-import`.

- `bbw` and `cctb` write one Markdown file for each article, `_scheme.yaml`, `_index.csv` (one row for each article file) and `_review.csv`. The CCTB import also writes `_references.yaml` and `_import.csv`, which records where each block came from, and puts in `_scheme.yaml` the `order` of the tomes it imported, A first. The target folder is new, empty or an earlier import. `--part` (BBW) and `--tome` (CCTB) import a selection, and can be repeated.
- `check` reports the issues of articles. The level `readable` asks whether the notation is well formed; `ready`, the default, also asks whether the article is complete for a tender by the rules of a profile. It checks article files; the file `_project.yaml` of a project is not checked.
- `index` rebuilds `_index.csv` of a library folder, for example after corrections by hand.
- `pack` writes a read-only, checksummed package of a library folder. It leaves out locks, hidden files, symbolic links, the folder `_history`, `_review.csv` and `_import.csv`; `_index.csv` is taken along. `--user` sets the name recorded as its creator, by default the user of the system.
- `verify` checks the structure, the names and the checksums of a package, and refuses one whose `mimetype` entry is compressed.

The exit code is 0 when done, 1 when errors were reported, and 2 for input that cannot be used.

## The official files

This package contains no specification text to import; download the files from their publishers.

- **BBW**: vlaanderen.be, page "Bouwtechnisch Bestek Woningbouw 2025 teksten": the zip with the Word files of all parts and the article list (XLSX).
- **CCTB**: batiments.wallonie.be, the DOCA files published for developers (one zip).

## `_review.csv`

An import guesses nothing in silence. Everything that it had to interpret, could not match or could not carry over is a row of `_review.csv`, with the columns `path` (the article file), `block` (the number of the block in the article, counted from 1; empty for the whole article), `reason` and `excerpt`. Read these rows before relying on an import.

## Rights and authority

The published texts stay the property of their publishers, and the published versions prevail over any imported article. The licence of this package covers its code, not the texts that it imports.

## Tests

```
uv run pytest
```

The shared conformance cases are read from `conformance/` at the root of the repository. Tests that need the official files are skipped unless `OPENSPECS_BBW_ZIP` and `OPENSPECS_BBW_XLSX` (BBW) or `OPENSPECS_CCTB_ZIP` (CCTB) name them.

## Licence

Mozilla Public License 2.0. Author: Mattias D'Hooghe (architectesassoc+).
