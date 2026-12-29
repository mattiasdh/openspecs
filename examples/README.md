# Examples

| Folder | Content |
|---|---|
| [`library/`](library/) | a model article in French (original) and Dutch (translation), with its scheme |
| [`project/`](project/) | the French article completed for a project: wood fibre chosen, thickness entered, optional paragraph retained, and the codes of two element types of the BIM model added |

The clause was written for this repository and serves to illustrate the notation. It is not a specification for use.

Each folder has its own `_scheme.yaml`, so check them separately, from `packages/import`: `uv run openspecs-import check ../../examples/library --profile be`.
