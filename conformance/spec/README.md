# `spec/`: `.spec` packages

Cases for readers of the package format (OpenSpecs 1.0, section 11.1).

- `valid.spec`: a package of a small library; `valid.manifest.json` is the exact text of its `_manifest.json`.
- `valid-order.spec`: the same library with an `order` in its `_scheme.yaml`, which the manifest repeats.
- `valid-order-ignored.spec`: `valid.spec` with an `order` in its manifest that repeats a code (`32`, `32`). A reader
  accepts the package and ignores the `order`, as if the package had none: the top level stands in code order, `31`
  before `32`.
- `damaged-<reason>.spec`: copies of `valid.spec` with one defect each. A reader refuses every one.
- `expected.json`: for each file, whether it is valid and, when it is, how many articles it lists and its `order`, if it has one.

`make.py` writes these files from `packages/import/tests/fixtures/mini_library`, with `openspecs-import`. The output is
reproducible byte for byte, and `packages/import/tests/test_pack.py` checks that the committed files are current.
