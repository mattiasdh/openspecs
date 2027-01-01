# elementspecs

ElementSpecs is an optional extension of [OpenSpecs](https://github.com/mattiasdh/openspecs), the Open Construction
Specifications format. A file `_elements.yaml` beside `_project.yaml` says which model elements count for the
specification, which properties tell them apart, and which article describes them. By Mattias D'Hooghe, under the
Mozilla Public License 2.0 (`LICENSE`).

It is written in TypeScript and compiled to ES modules with types. It depends on `openspecs-core` and
`openspecs-project`, reads no files and uses no network: the program that uses it passes the text.

```js
import { matchElements, parseElements, readElementList, valueOf } from 'elementspecs';

const rules = parseElements(text);                                    // throws ElementsError: code, place, message
const elements = readElementList(json, rules);                        // throws ElementListError
valueOf(rules, elements[0], 'width');                                 // a value, empty, unreadable or none
matchElements(rules, elements, (id) => ids.has(id));                  // which rule reaches which element
```

Every module can be imported by its path:

| Module | What |
|---|---|
| `file` | `_elements.yaml` to a model, with what keeps it from being read |
| `list` | the JSON list of the elements of a model |
| `values` | the built-in properties, the kinds of element, and the value of a property on an element |
| `match` | which rules reach which elements and layers, and which elements are left over |
| `errors` | why a file or a list of elements is not read |
