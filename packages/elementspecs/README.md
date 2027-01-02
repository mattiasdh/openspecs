# elementspecs

ElementSpecs is an optional extension of [OpenSpecs](https://github.com/mattiasdh/openspecs), the Open Construction
Specifications format. A file `_elements.yaml` beside `_project.yaml` says which model elements count for the
specification, which properties tell them apart, and which article describes them
([`format/elementspecs.md`](../../format/elementspecs.md)). By Mattias D'Hooghe, under the
Mozilla Public License 2.0 (`LICENSE`).

It is written in TypeScript and compiled to ES modules with types. It depends on `openspecs-core` and
`openspecs-project`, reads no files and uses no network: the program that uses it passes the text.

```js
import { bringRules, checkElements, compareModel, matchElements, parseElements, readElementList, valueOf } from 'elementspecs';

const rules = parseElements(text);                                    // throws ElementsError: code, place, line, message
const elements = readElementList(json, rules);                        // throws ElementListError
valueOf(rules, elements[0], 'width');                                 // a value, empty, unreadable or none
matchElements(rules, elements, (id) => ids.has(id));                  // which rule reaches which element
checkElements(rules, articles);                                       // E-ELEM-ARTICLE, E-ELEM-CHECK and W-ELEM-KEY
compareModel(rules, articles, elements, { letters: knownPosts(files) }); // the match, the sub-posts and the reports
elementTypes(rules, elements, comparison);                            // the specification by element
bringRules(motherText, text, ['demo:55-10']);                         // the rules of an article that is copied
```

`articles` are those of the project, in the order of its outline: `id`, `code`, `title`, `file` and `text`, the
article in its main language, or `null` where it cannot be read. The command line program does this as
`openspecs elements`.

Sub-posts run from general to specific: empty first, then the values in the order of their list (also digits),
then numbers, ascending. A sub-post keeps the letter that the quantity files give its label: pass them as `letters`, by article, as
`knownPosts` of `openspecs-project` reads them. `kept` of a sub-post is false for a letter that no file holds.

`bringRules` takes the rules of an article from the `_elements.yaml` of a mother specification to that of the project, `null`
when it has none: the links that name the article, with the properties that they name, as they are written. It gives the
new `text` of the project, `null` when nothing changes, the keys of the `links` that came along, and what was `kept`
since the project had it under the same key and the mother says otherwise. The project's own text stays. An `ElementsError`
says with `of` whose file is not read, or is written in a form that it cannot cut or add to.

Every module can be imported by its path:

| Module | What |
|---|---|
| `file` | `_elements.yaml` to a model, with what keeps it from being read |
| `list` | the JSON list of the elements of a model |
| `values` | the built-in properties, the kinds of element, and the value of a property on an element |
| `match` | which rules reach which elements and layers, and which elements are left over |
| `posts` | the sub-posts of an article |
| `types` | the types of element, each with the articles that describe it, layer by layer |
| `article` | what an article answers, and how that compares with the values of the model |
| `bring` | the rules that come along when an article is copied |
| `checks` | what is wrong in `_elements.yaml` against the articles of the project |
| `compare`, `report` | what model and specification do not agree on |
| `errors` | why a file or a list of elements is not read |

## Working on it

Build `packages/core` and `packages/project` first (`npm ci && npm run build` in each). Then, in this folder, run
`npm ci` and `npm run check`: types, tests, build, and the packed package used by plain Node.

The package is private and is not published to a registry.
