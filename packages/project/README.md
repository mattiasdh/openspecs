# openspecs-project

The project library of [OpenSpecs](https://github.com/mattiasdh/openspecs), the Open Construction
Specifications format. It reads, writes and changes the outline of a project, `_project.yaml`
(section 11.2 of the format), and the front matter that ties an article to it. By Mattias D'Hooghe
(architectesassoc+), under the Mozilla Public License 2.0 (`LICENSE`).

It is written in TypeScript and compiled to ES modules with types. It depends on `openspecs-core` and
`yaml`, has no DOM, reads no files and uses no network: the program that uses it passes the text.

```js
import { computeNumbers, moveArticle, parseOutline, writeOutline } from 'openspecs-project';

const outline = parseOutline(text);                                   // throws OutlineError: code, place, message
const next = moveArticle(outline, 'demo:4711', { lot: 'lot-02', path: [0] }, 0);
computeNumbers(next, new Map()).get('demo:4711');                     // '2.1.1'
writeOutline(next);                                                   // everything else as it was
```

Every module can be imported by its path:

| Module | What |
|---|---|
| `outline`, `errors` | `_project.yaml` to a model and back, with line ends, byte order mark and unknown keys; why one is not read |
| `nodes`, `ops` | finding a node, and adding, renaming, moving and removing one |
| `numbers` | the numbers by position, and those set by hand |
| `index-articles` | the article files of a project by `id`, and what does not fit between them and the outline |
| `meta` | the front matter of a new article, and changes to that of a file that leave every other byte alone |
| `copy` | copying from a library or another project: the selection, the plan, the place of a new node |
| `pairing` | which articles of two sources belong together |
| `scheme` | the other names of units and natures in a `_scheme.yaml` |
| `keys`, `yaml` | the place of a key among others; YAML as typed values |

## Keys of your own

Every key that the format does not name stands in `extra`, of the outline or of a node, as parsed. It
keeps its place in the file. A new key goes to the end, or where a list of keys puts it:

```js
import { OUTLINE_KEYS, parseOutline, writeOutline } from 'openspecs-project';

const order = OUTLINE_KEYS.flatMap((k) => (k === 'lots' ? ['phase', 'lots'] : [k]));
const outline = parseOutline(text);
writeOutline({ ...outline, extra: { ...outline.extra, phase: 'tender' } }, order);
```

The operations return the type that they are given, so an object that holds `lots` beside fields of its
own keeps those.

A file laid out as this library or PyYAML writes it comes back byte for byte. Another layout is
written anew, without its comments. A number in `extra` that would lose its spelling (`1.10`) is
read as text and written between quotes.

## Working on it

Build `packages/core` first (`npm ci && npm run build` there). Then, in this folder, run `npm ci` and
`npm run check`: types, tests, build, and the packed package used by plain Node.

The package is private and is not published to a registry.
