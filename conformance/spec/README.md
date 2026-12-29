# `spec/`: `.spec` packages

Cases for readers of the package format (OpenSpecs 1.0, section 11.1).

- `valid.spec`: a package of a small library; `valid.manifest.json` is the exact text of its `_manifest.json`.
- `damaged-<reason>.spec`: copies of it with one defect each. A reader refuses every one.
- `expected.json`: for each file, whether it is valid and, when it is, how many articles it lists.

`make.py` writes these files from `packages/import/tests/fixtures/mini_library`, with `openspecs-import`. The output is
reproducible byte for byte, and `packages/import/tests/test_pack.py` checks that the committed files are current.
