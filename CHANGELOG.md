# Changelog

All notable changes to OpenSpecs are recorded in this file. Its form follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The packages follow [Semantic Versioning](https://semver.org/). The format has its own version, `major.minor`: a minor version adds, a major version may break existing files. As long as the releases are betas (0.x), rules of format 1.0 may still change.

## [Unreleased]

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

[Unreleased]: https://github.com/mattiasdh/openspecs/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/mattiasdh/openspecs/releases/tag/v0.1.0
