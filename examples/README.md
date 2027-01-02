# Examples

| Folder | Content |
|---|---|
| [`library/`](library/) | a model article in French (original) and Dutch (translation), with its scheme |
| [`project/`](project/) | a project in French of two lots: the article completed for it (wood fibre chosen, thickness entered, optional paragraph retained), an article of the project's own, the outline `_project.yaml`, a quantity file in `quantities/`, and in `_elements.yaml` two rules that say which model elements its articles describe. Which model elements an article describes is no matter for its front matter: see the optional extension [ElementSpecs](../format/elementspecs.md) |
| [`project-elements.json`](project-elements.json) | eight invented model elements to try those rules on. The insulation article selects wood fibre only; the mineral wool of one element, and of sub-post B in the quantity file, is there to show a difference that `openspecs elements` reports |

The clauses were written for this repository and serve to illustrate the notation. They are not a specification for use.

Each folder has its own `_scheme.yaml`, so check them separately, from `packages/import`: `uv run openspecs-import check ../../examples/library --profile be`.

The program `openspecs` (`packages/cli`, built with `npm run build`) can be tried on the project, from `packages/cli`: `node dist/openspecs.mjs outline ../../examples/project`, and likewise `quantities`, `marks`, `docx ... -o specification.docx` and `eprocurement ... -o quantities.xlsx`, and `elements ../../examples/project ../../examples/project-elements.json`, which with `--by-element` shows the specification by element. `renumber`, `ids`, `resolve` and `lock` may write in the folder: try them on a copy. `copy` takes an article of `library/` into a project, and `compare` sets two versions of it beside the article of the project.
