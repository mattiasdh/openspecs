# Changelog

All notable changes to OpenSpecs are recorded in this file. Its form follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The packages follow [Semantic Versioning](https://semver.org/). The format has its own version, `major.minor`: a minor version adds, a major version may break existing files. As long as the releases are betas (0.x), rules of format 1.0 may still change.

## [Unreleased]

### Added

- **Format 1.0**: the answers of a translation are those of the original: the same options, parts and numbers. `openspecs-import validate` and the checks of a project warn with `W-ANSWER-LANG`, once for an article. Section 11 of the format says what an answer is and how values are compared: by their numbers, so words alone never differ. Conformance cases in `answers/`.
- **openspecs-import 0.3.0**: `validate` gives `W-ANSWER-LANG`.
- **openspecs-project 0.4.0**: `compareAnswers` gives the answers that differ between two language files of an article, `copyAnswers` carries those of the main file over to a translation without removing any, and `numbersIn` reads the numbers of a value.
- **ElementSpecs 0.1.0**: an optional extension of the format that adds the building element to a specification ordered by work section, [`format/elementspecs.md`](format/elementspecs.md), and a new TypeScript package, `elementspecs`: it reads `_elements.yaml` and a list of model elements, says which article describes which element, and which only comes on top of it (`supplement`), divides an article into sub-posts, shows the specification by element, each type with the articles of its layers, and reports what model and specification do not agree on. Conformance cases in `elements/`. An [introduction](format/elementspecs-introduction.md) explains it without technical detail.
- **openspecs 0.2.0** (command line): `openspecs elements` checks `_elements.yaml` against a project and compares a list of model elements with it, by article or, with `--by-element`, by element. A key of `_elements.yaml` that is not read gets the warning `W-ELEM-KEY`.
- **openspecs-core 0.3.0**: `printedBlocks` (`openspecs-core/measure`), the blocks that a project prints.
- **Examples**: `_elements.yaml` in `examples/project`, and a list of model elements, `project-elements.json`.
- **openspecs-project 0.3.0**: sub-posts. A quantity file may hold two more columns, `post` and `post_label`, which divide an article into sub-posts A, B, C, with the codes `E-QTY-POST` and `W-QTY-POST`. `relabelledPosts` warns of a letter that has another label than in an older file. An issue has the letters and labels as data, in `posts`. `knownPosts` gives the letters of all quantity files, also older ones, and `letterPlace` the place of a letter.
- **openspecs-export 0.4.0**: the bill of quantities gives each sub-post its own row, with its letter and description; the row of the article becomes a heading, without quantity. An article without letters keeps its one row.
- **elementspecs 0.2.0**: `bringRules` brings the links of an article, with the properties that they name, from the `_elements.yaml` of a mother specification to that of a project, as they are written. What the project has stays, and the articles that a kept link leaves without a rule are told.
- **openspecs 0.3.0** (command line): `openspecs copy` brings the rules of the article along from the nearest `_elements.yaml`, from the folder of the article upwards, and tells what the project keeps.

### Changed

- **Format 1.0**: a value of a construct is read as a number in one way, as French and Dutch write it: a comma is a decimal sign, a dot before exactly three digits parts thousands only behind a group of one to three digits, as a blank does (the first group does not begin with `0`), and any other dot is a decimal sign. So `1.000` is a thousand, with a unit too, and `1.125` is 1125. Section 6.6 says this, and section 11 compares the languages by it.
- **openspecs-core 0.4.0**: `readNumber` (`openspecs-core/number`) reads such a number, and `formatNumber` prints every form of it in the Belgian way: `1 000` and `1.000` print 1.000, `2.5` prints 2,5. A program that writes a value with three decimals writes a decimal comma.
- **openspecs-import 0.3.0**, **openspecs-export 0.4.0**: a value with a unit or `type=number` prints, and is compared, by that reading.
- **elementspecs 0.3.0**: a number of an article is read in the same way: `1.125` in a label is 1125, and `1 000 mm` and `1.000 mm` are a thousand.
- **openspecs 0.4.0** (command line): prints and compares numbers by that reading.
- **Format 1.0**: programs write the YAML files of a project in block style, without `{…}` and `[…]`, and a reader accepts both; the examples follow.
- **openspecs-project 0.2.0**: `YamlReader` takes from its caller the way to refuse a file, and says where a place stands (`find`). It tells keys apart by their text: `1.1` and `1.10` are two, `1` and `'1'` or `yes` and `Yes` one.
- **openspecs 0.2.0**: every command prints its issues and refusals without control characters.
- **elementspecs 0.2.0**: new sub-posts run from general to specific, those without a value first, and a value of a list stands at its place in the list, also when it is a number; a sub-post keeps the letter that the quantity files give its label, two with one label their two letters (`letters` of `compareModel`; `kept` of a sub-post).
- **openspecs 0.3.0**: `openspecs elements` takes the letters of sub-posts from the quantity files and marks with `*` a letter that no file holds; `--new-letters` letters all sub-posts anew, for use until the specification is sent out.
- **openspecs-project 0.3.0**: a row of a quantity file may leave out the cells of `post` and `post_label`; a row that is too short is told as such.
- **openspecs 0.3.0**: `openspecs quantities` and `eprocurement` warn of a letter that has another label than in an older file.
- **openspecs-project 0.3.0**: `find` of `YamlReader` also gives the `range` of a place in the text.

### Removed

- **Format 1.0**: the codes of element types under `Type:` in `classifications`, from section 3.1 and from the examples. Which model elements an article describes is said in `_elements.yaml`. A system that a profile or `_scheme.yaml` declares is read as before.

## [0.2.0] - 2026-12-30

Second beta release: projects of several lots, a command line program, and the bill of quantities in Excel. Articles written for 0.1.0 stay valid. The program `openspecs-export` is replaced by `openspecs docx`.

This release holds openspecs-core 0.2.0, openspecs-project 0.1.0, openspecs-import 0.2.0, openspecs-export 0.3.0, openspecs 0.1.0 (command line) and openspecs-pdf 0.1.0, which is unchanged. Each package has its own version number.

### Added

- **openspecs-core 0.2.0**: the readability check (`openspecs-core/readable`, `readError` and `readableError`) and the front matter reader (`openspecs-core/meta`); the check and `readFrontMatter` also from the package itself. They were private to openspecs-export, which now takes them from openspecs-core.
- **Format 1.0**: `_scheme.yaml` may hold `order`, the codes of the top level in the order in which the publisher prints them; the manifest of a `.spec` package repeats it. A reader ignores an `order` that is no list of different codes, and the package stays readable. The conformance cases hold one package of each, `spec/valid-order.spec` and `spec/valid-order-ignored.spec`.
- **openspecs-core 0.2.0**: the order of article codes (`openspecs-core/order`, `compareCodes` and `inOrder`).
- **openspecs-import 0.2.0**: `pack` copies `order` to the manifest and refuses one that is no list of different codes; the CCTB import writes it, with tome A first.
- **openspecs-export 0.3.0**: `articleBlocks` prints one article, for a program that builds the document itself; `renderArticle` is exported, and every module can be imported by its path (`openspecs-export/template/fields`).
- **Format 1.0**: the outline of a project, `_project.yaml` (section 11.2), with the codes `E-PROJECT`, `E-PROJECT-DEPTH`, `E-PROJECT-FORMAT` and `E-PROJECT-LEVEL1`, and conformance cases in `project/`.
- **openspecs-project 0.1.0** (TypeScript): a new package for the outline of a project: reading and writing it, moving and numbering nodes, the index of its article files, changes to front matter, copying from a library and pairing the articles of two sources.
- **openspecs-project 0.1.0**: quantity files and the checks of a project (`quantities`, `checks`, with `E-QTY-ORPHAN`, `E-QTY-WHEN`, `E-QTY-UNIT`, `W-QTY-FILE`, `E-QTY-SOURCE`, `W-QTY-MISSING` and `I-QTY-UNSELECTED`, and `W-MEASURE-OPEN` where nothing says which of several measurements counts), the comparison of a project article with two editions of its base (`compare`), and the lock of an article in a shared folder (`openspecs-project/locks`, for Node).
- **openspecs-project 0.1.0**: one library article as a project has it (`copy-article`): its front matter, its place in a lot, and the references and images that come along; and what does not fit between an outline and its files as issues (`outlineIssues`).
- **openspecs-core 0.2.0**: `selectedIds` (`openspecs-core/measure`), the variants and options that a project prints.
- **openspecs-core 0.2.0**: `ensureBlockIds` (`openspecs-core/model/doc`) names the blocks of an article before it is translated; `findBroken` (`openspecs-core/critic`) says where a review mark is broken and why, and `resolveCritic` also resolves a part of the marks, such as those of one author; `eachRead` walks a text past its code and comments.
- **openspecs 0.1.0** (TypeScript, `packages/cli`): a new program, `openspecs`, in one file that needs nothing but Node: `docx`, `eprocurement`, `outline`, `copy`, `renumber`, `quantities`, `compare`, `marks`, `resolve`, `ids`, `lock` and `unlock`. `marks` exits with 1 when a mark is broken; `compare -o` writes to a new file only.
- **openspecs-export 0.3.0**: a whole project to Word (`projectDocument`), and its bill of quantities (`billOfQuantities`) to Excel in the layout of the Belgian e-Procurement platform (`eprocurementXlsx`). The bill holds what the specification prints, and every issue of the project once. The quantity of an article stays empty when one of its lines has an error. The layout follows the manual of 2009 and has not been tried with the platform. The package now depends on openspecs-project.
- **openspecs-export 0.3.0**: whether the text of a measurement names another unit or nature than its data (`openspecs-export/measure-text`, `E-MEASURE-TEXT`).
- **openspecs-export 0.3.0**: what prints as proposed though nobody confirmed it is told once for each article, with the ids by kind: a default, or an optional part neither kept nor dropped. The document gives the gap `UNCONFIRMED`, the bill of quantities the issue `W-UNCONFIRMED`; `openspecs docx` and `openspecs eprocurement` print them.
- **Examples**: `examples/project` is a project of two lots, with a `_project.yaml` and a quantity file, on which every command of `openspecs` can be tried. Its article moved to `lot-01/demo-26-41.fr.md`.

### Changed

- **Attribution**: OpenSpecs is credited to Mattias D'Hooghe, in the format description and in every package.
- **openspecs-import 0.2.0**: `W-OPEN` names every open decision, not the first five; `check` warns of a file in a lot of a project that is not named as an article (`W-ARTICLE-FILE`, also in format 1.0).
- **Format 1.0**: front matter with a nested value is no longer refused (`E-FORMAT`), whatever its key: it gives `W-FRONT-NESTED`, is kept and is not read. `E-FORMAT` is for another major version only. In the conformance cases of `frontmatter/`, the field `old` is gone.
- **openspecs-export 0.3.0**: the program prints the top level in the `order` of `_scheme.yaml`, and codes are compared part by part, as section 11 of the format says.

### Removed

- **openspecs-export 0.3.0**: the program `openspecs-export`. `openspecs docx` takes its place, with the same options. It exits with 2 when it refuses, not 1; it exits with 1 when an article cannot be read; and the gaps are on stdout, after the word `gap`.

### Fixed

- **Examples**: the Dutch article is no longer reported as an outdated translation.
- **openspecs-core 0.2.0**: a title with U+0085, U+2028 or U+2029 in a project file no longer gains blanks when it is written.
- **openspecs-import 0.2.0**: the CCTB import reads a tome file named by its code alone (`T0.doca`).

## [0.1.0] - 2026-12-29

First beta release.

### Added

- **Format 1.0 (beta)**: description of articles, constructs, variants, measurements, review marks, profiles, element codes and the `.spec` package.
- **Conformance test cases** for reading, editing, printing, validation and packages.
- **openspecs-core 0.1.0** (TypeScript): reads and writes articles.
- **openspecs-import 0.1.0** (Python): imports the BBW and the CCTB, validates articles, creates and verifies `.spec` packages.
- **openspecs-export 0.1.0** (TypeScript): writes articles to a Word document based on a template.
- **openspecs-pdf 0.1.0** (Rust): converts the exported Word document to PDF, through Microsoft Word or a built-in converter.
- **Examples**: an article in French and Dutch, and the same article completed for a project.

[Unreleased]: https://github.com/mattiasdh/openspecs/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/mattiasdh/openspecs/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/mattiasdh/openspecs/releases/tag/v0.1.0
