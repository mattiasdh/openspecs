# openspecs-core

The core library of [OpenSpecs](https://github.com/mattiasdh/openspecs), the Open Construction
Specifications format. It reads an article to a model and writes it back byte for byte. By Mattias
D'Hooghe, under the Mozilla Public License 2.0 (`LICENSE`).

It is written in TypeScript and compiled to ES modules with types. It has no DOM, reads no files and
uses no network.

```js
import { parseDoc, writeDoc, allBlocks, constructSpans, parseConstruct } from 'openspecs-core';

const doc = parseDoc(text);            // properties, rubrics, blocks, variants, optional parts
for (const b of allBlocks(doc)) {
  for (const { start, end } of constructSpans(b.raw)) {
    parseConstruct(b.raw.slice(start, end)); // { type: 'choice', model: { options: [...] } }
  }
}
writeDoc(doc) === text;                // true when nothing changed
```

Every module can be imported by its path:

| Module | What |
|---|---|
| `model/doc`, `model/blocks`, `model/writer` | an article as rubrics, parts and blocks, and back to text |
| `model/variants`, `model/ids`, `model/literal` | which variants print, ids for what is new, text that must stay text |
| `notation/constructs`, `notation/notation`, `notation/scan` | `{choice…}`, `{fill…}`, `{prop…}`, `{ref…}`, `{measure…}` |
| `notation/div`, `notation/callout`, `notation/script` | `:::variant`, `:::optional`, callouts, `<sub>` and `<sup>` |
| `critic` | review marks (CriticMarkup) |
| `meta`, `readable` | the front matter as data; whether the notation of an article is well formed, and at which line it is not |
| `order` | the order of article codes, and of the top level by the `order` of a `_scheme.yaml` |
| `measure` | the measurements of an article and the one in use |
| `rubrics`, `office` | the Belgian profile: rubrics, units and contract types in French and Dutch. The rubrics also hold `environment`, the extra rubric of the profile `aa` |
| `render/runs`, `render/format` | the text of a block as it prints, numbers as 1.000,5 |
| `number` | how a value of a construct is read as a number |
| `frontmatter`, `yaml/schema`, `yaml/pyyaml` | the properties at the top of a file |

The library holds no projects, no comparison of articles, no export to Word or PDF and no editor.

## Working on it

Node 22.12 or later. In this folder, run `npm ci` and then `npm run check`: types, tests, and the
packed package used by plain Node. The tests read the conformance cases in `conformance/` at the root
of the repository. `npm pack` after `npm run build` gives `openspecs-core-<version>.tgz`.

The package is private and is not published to a registry.
