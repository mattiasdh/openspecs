# OpenSpecs

**Open Construction Specifications format**, beta 0.2.0

**EN** OpenSpecs is an open, extensible file format for architectural and construction specifications. Clauses are stored as structured Markdown, together with their options, performance requirements, measurement rules and classification codes.

**NL** OpenSpecs is een open en uitbreidbaar bestandsformaat voor bouwbestekken. De artikels worden bewaard als gestructureerde Markdown, samen met hun keuzemogelijkheden, prestatie-eisen, meetregels en classificatiecodes.

**FR** OpenSpecs est un format de fichier ouvert et extensible pour les cahiers des charges de construction. Les articles sont enregistrés en Markdown structuré, avec leurs options, leurs exigences de performance, leurs règles de métré et leurs codes de classification.

## Purpose

Specifications are usually exchanged as word-processing documents. Once an option has been chosen and the others deleted, the link with the model text is lost, and neither the choice nor the requirement can be read by software. The languages of a specification drift apart, and the building model, the bill of quantities and the specification each describe the same work separately.

OpenSpecs provides a common, open format for the whole life of a specification, from the published model text to the tender documents of a project. It aims to make specifications:

- **Traceable:** the model text, the decisions taken by the project and the data derived from them stay together in one file, which can be compared under version control.
- **Multilingual:** the language versions of an article share one identifier and the same decisions.
- **Ready for BIM:** articles carry the classification codes used in the building model, and the optional extension ElementSpecs adds an element-based reading to a specification ordered by work section, and links it to the model ([introduction](format/elementspecs-introduction.md), without technical detail).
- **Machine-readable:** choices, performance requirements, test standards and measurement rules are data that other software can read and check.
- **Exchangeable:** offices, clients and publishers can exchange complete libraries and projects, independently of a software vendor.
- **Durable:** the files are plain text and remain readable without dedicated software.

## Design principles

- **Markdown-based.** The format extends [GitHub Flavored Markdown](https://github.github.com/gfm/) and [Obsidian Flavored Markdown](https://obsidian.md/help/obsidian-flavored-markdown). Any text editor can open and edit it.
- **Rooted in Belgian practice, applicable elsewhere.** The format was developed on the Flemish [Bouwtechnisch Bestek Woningbouw](https://www.vlaanderen.be/sociaal-woonbeleid/sociale-woningen/realiseren-of-renoveren-van-sociale-woonprojecten/woningbouw/ontwerp-en-bestek/bouwtechnisch-bestek-woningbouw/bouwtechnisch-bestek-2025-teksten) (BBW 2025) and the Walloon [Cahier des Charges Type Bâtiments](https://batiments.wallonie.be) (CCTB 01.13, with edition 01.14 expected in early 2027). Rubrics, units, contract types and classification systems are defined in a profile, separate from the format, so that other countries and offices can supply their own.
- **Many-to-many links with building elements.** An article can carry several element codes, and a code can apply to several articles. The Belgian profile supports [SfB](https://ketenstandaard.nl/sfb-facts/geschiedenis-en-beheer-van-de-sfb-standaard/), the joint classification for the Netherlands and Belgium that Ketenstandaard, Buildwise and digiGO are developing as the successor to NL-SfB, with attention to digitalisation, the energy transition, circularity, maintenance and cross-border cooperation. OpenSpecs is prepared for SfB 1.0, whose release is upcoming. A library or project can declare further systems in its `_scheme.yaml`, for example to refer, by code, to cost data in EcoQuaestor or to the environmental assessment of an element in [TOTEM](https://www.totem-building.be). Which model elements an article describes is said apart, in `_elements.yaml` of [ElementSpecs](format/elementspecs.md).
- **Prepared for SPEC.** Buildwise is developing [SPEC](https://www.buildwise.be/nl/onderzoek-innovatie/onderzoeksprojecten/spec-specificatiesysteem-van-de-toekomst/), a new specification system for Belgium. Its data format has not been published at the time of this release. Compatibility is an objective of OpenSpecs and will be assessed once it is.
- **One package.** A complete library is distributed as a single `.spec` file: a compressed package with a manifest and checksums, defined as part of the format.

## Notation

An article holds one clause in one language. Decisions are marked in the sentence to which they apply:

```markdown
The insulation consists of {choice#c1: o1=mineral wool | o2=wood fibre}, with a thickness of {fill#f1: thickness | unit=mm}.
```

A project records its decisions in the same place and retains the alternatives:

```markdown
The insulation consists of {choice#c1 sel=o2: o1=mineral wool | o2=wood fibre}, with a thickness of {fill#f1=160: thickness | unit=mm}.
```

Exported, the clause reads: *The insulation consists of wood fibre, with a thickness of 160 mm.*

The notation also covers variants and optional paragraphs, properties with their test standard, normative references, measurements and review marks. The YAML files are written in block style. The [`examples`](examples/) folder contains a complete article in French and Dutch, and a small project that uses it, with its outline and quantities.

## Contents

This repository contains the format description, test cases, reference libraries for reading, importing and exporting, and examples. The [Obsidian plugin](https://github.com/mattiasdh/openspecs-obsidian) has its own repository.

| Component | Location | Technology |
|---|---|---|
| Format description 1.0 (beta) | [`format/`](format/openspecs-1.0.md) | |
| ElementSpecs 0.1 (draft), an optional extension: specifications by element on top of those by work section, linked to the building model | [introduction](format/elementspecs-introduction.md), [`format/`](format/elementspecs.md) | |
| Conformance test cases | [`conformance/`](conformance/) | JSON, Markdown |
| Examples | [`examples/`](examples/) | |
| Core library: reads and writes articles | [`packages/core/`](packages/core/) | TypeScript |
| Project library: reads, writes and changes the outline of a project | [`packages/project/`](packages/project/) | TypeScript |
| ElementSpecs library: reads `_elements.yaml` and compares a list of model elements with a project; built after the project library | [`packages/elementspecs/`](packages/elementspecs/) | TypeScript |
| Import library: BBW (Word) and CCTB (DOCA); also validates articles and creates `.spec` packages | [`packages/import/`](packages/import/) | Python |
| Export library: Word documents based on an office template, and the bill of quantities of a project as Excel | [`packages/export/`](packages/export/) | TypeScript |
| Command line, one file for Node: articles and projects to Word and Excel, copying, numbering, quantities, comparison, review marks, locks, model elements | [`packages/cli/`](packages/cli/) | TypeScript |
| PDF conversion of the exported documents | [`packages/pdf/`](packages/pdf/) | Rust |
| Obsidian plugin and test vault | [`openspecs-obsidian`](https://github.com/mattiasdh/openspecs-obsidian) | TypeScript |

### Status: beta 0.2.0

OpenSpecs is a beta version. The format and the libraries have not yet been used on a building project, and may still change. The version remains below 1.0 until the BBW and the CCTB are included as sample specifications and the format has been tested in practice.

- **BBW import:** verified on the complete 2025.0 edition: 6,996 articles, without reading errors. Passages that the importer had to interpret are listed for review in a separate file.
- **CCTB import:** tested on synthetic files only, not yet on the complete official edition.
- **Word and PDF export:** verified with LibreOffice, not yet in Microsoft Word on Windows or macOS.
- **Excel export for e-Procurement:** verified with LibreOffice, not yet in Microsoft Excel or on the platform.
- **Obsidian plugin:** tested on Linux, and by hand on Android in an earlier build.

## Getting started

Cloning this repository requires Git 2.30 or later, because it uses SHA-256 object identifiers.

**Reading and editing.** Open a folder of articles in Obsidian and install the plugin. It displays the notation and does not modify files.

**Importing a model specification.** With [uv](https://docs.astral.sh/uv/) installed, in `packages/import`:

```
uv run openspecs-import bbw <zip> <xlsx> <folder> --edition 2025.0
```

**Exporting to Word.** After building the libraries (`npm ci && npm run build` in `packages/core`, then in `packages/project`, in `packages/elementspecs` and in `packages/export`), in `packages/cli`:

```
npm ci && npm run build
node dist/openspecs.mjs docx ../../examples/project -o specification.docx --lang fr
```

`dist/openspecs.mjs` is the whole program: it runs from any folder, with Node 22.12 or later. `--help` lists its other commands.

**Developing software.** The [format description](format/openspecs-1.0.md) is normative, and so is [ElementSpecs](format/elementspecs.md) for a program that reads `_elements.yaml`. The conformance test cases show, for each text, what a program must read, print and report. TypeScript projects can use the core library directly.

Changes are recorded in the [changelog](CHANGELOG.md).

## Licence

| Component | Licence |
|---|---|
| Format description | [CC BY-SA 4.0](format/LICENSE) |
| Libraries, plugin, test cases and examples; grammar and examples in the format description | [MPL 2.0](LICENSE) |

In short: use, distribution, modification and integration in commercial software are allowed, on two conditions:

1. **Attribution.** The work is credited to the author.
2. **Share alike.** Changes to the format description or to the source files that you distribute are made available under the same licence.

Changes for internal use do not have to be published, and software that integrates the libraries can keep its own licence. This summary does not replace the licence texts.

The BBW and the CCTB remain the property of their publishers and are not covered by these licences. Articles generated by the import library are unofficial conversions; the published editions prevail.

OpenSpecs is unrelated to OpenSpec, a tool for AI-assisted software development.

## Author

Mattias D'Hooghe, partner architect at architectesassoc+. OpenSpecs is developed alongside the office's internal specification application, which is linked to Archicad for articles and quantities.

Feel free to contact me in case of any commercial interest, through my [GitHub profile](https://github.com/mattiasdh).
