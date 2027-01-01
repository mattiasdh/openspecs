# elementspecs

ElementSpecs is an optional extension of [OpenSpecs](https://github.com/mattiasdh/openspecs), the Open Construction
Specifications format. A file `_elements.yaml` beside `_project.yaml` says which model elements count for the
specification, which properties tell them apart, and which article describes them. By Mattias D'Hooghe, under the
Mozilla Public License 2.0 (`LICENSE`).

It is written in TypeScript and compiled to ES modules with types. It depends on `openspecs-core` and
`openspecs-project`, reads no files and uses no network: the program that uses it passes the text.

```js
import { parseElements } from 'elementspecs';

const rules = parseElements(text);                                    // throws ElementsError: code, place, message
```

Every module can be imported by its path:

| Module | What |
|---|---|
| `file` | `_elements.yaml` to a model, with what keeps it from being read |
| `values` | the built-in properties, the kinds of element, and the spellings of a value |
| `errors` | why a file or a list of elements is not read |
