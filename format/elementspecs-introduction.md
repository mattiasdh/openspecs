# ElementSpecs: introduction

This introduction is intended for architects, specification writers, BIM coordinators and clients. It requires no knowledge of file formats. The complete rules are set out in [ElementSpecs](elementspecs.md).

## Summary

ElementSpecs is an optional extension of OpenSpecs for element-based specification. It adds the building element to a specification ordered by work section: each article remains in its own chapter, and a separate file, the element file, records which elements it describes. The specification can then be consulted by article and by element, and compared with the building model.

## Work sections and elements

A construction specification can be ordered in two ways.

- **By work section.** The chapters follow the trades, such as masonry, insulation and joinery. The Belgian model specifications CCTB and BBW are organised in this way. It corresponds to how contractors price and carry out the work.
- **By element.** The chapters follow the parts of the building, such as external walls, floors, roofs and doors. This corresponds to how a building is designed and modelled, and to element classifications such as SfB.

The two orders complement each other. An external wall consists of work from several sections, and one type of insulation may be used in walls, roofs and floors. A specification written entirely by element would therefore repeat the same clauses, with the risk that the copies diverge.

ElementSpecs combines both orders without duplicating text. The work sections hold the clauses; the elements refer to them.

## Principles

- **Each article occurs once.** An element refers to one or more articles, and an article may describe several elements.
- **Differences become sub-posts.** Doors that differ only in dimensions or fire resistance can be listed as sub-posts of a single article. They run from the general to the specific: no fire rating first, then the higher ratings, then the larger widths. Where the element file lists the values of a property, the sub-posts follow the order of that list, also for numbers: for a U-value, where lower is more demanding, the list runs from high to low.
- **The codes remain separate.** The element keeps its own code, for example an SfB code, and the article its own number.
- **The project decides.** The program reports findings. It does not modify the model or the specification.

## Example: an external wall

A school has two types of new external wall. Both consist of facing brick, insulation, concrete block and plaster. The first is insulated with wood fibre, the second with mineral wool. The specification contains an article for the brickwork, the insulation and the blockwork; in the insulation article, wood fibre has been selected.

**View by element.** Each type of wall is shown with the articles that describe its layers:

| Layer | 21_Wall-01 (8 walls) | 21_Wall-02 (2 walls) |
|---|---|---|
| Facing brick, 100 mm | 1.1.1 Facing brickwork | 1.1.1 Facing brickwork |
| Insulation, 160 mm | 1.2.1 Cavity wall insulation, A: wood fibre | 1.2.1 Cavity wall insulation, B: mineral wool |
| Concrete block, 140 mm | 1.1.2 Load-bearing blockwork | 1.1.2 Load-bearing blockwork |
| Plaster, 15 mm | **no article** | **no article** |

**View by article.** The same information is shown from the other side, with the number of elements that each article covers:

| Article | Elements |
|---|---|
| 1.1.1 Facing brickwork | 10 walls |
| 1.1.2 Load-bearing blockwork | 10 walls |
| 1.2.1 Cavity wall insulation | A: wood fibre, 8 walls; B: mineral wool, 2 walls |

**Findings.** The comparison identifies two points to be resolved before the tender:

- The plaster is modelled but not specified.
- Two walls are modelled with mineral wool, whereas the article prescribes wood fibre only.

## Content of the element file

The element file is a text file in the project folder, `_elements.yaml`. It contains:

| Part | Content | Example |
|---|---|---|
| Properties | the characteristics that distinguish elements, where the model holds them, and the spellings in use | the fire resistance of a door; `EI30` in the model stands for EI₁ 30 |
| Limits | the parts of the model that fall outside the specification | existing walls that are retained; working layers |
| Links | the article or articles for each type of element, or for one of its layers; where required, the properties that divide the article into sub-posts, and the options of the article to be compared with the model | the insulation layer of external walls: *Cavity wall insulation*, divided and compared by type of insulation |
| Articles without an element | the articles that no model shows | site installation |

An article may also supplement another. Access control, for example, is added to a door that has an article of its own. A door with access control only is reported as having no article.

## Use in a project

1. The office maintains an element file with its usual properties, limits and links alongside its standard specification. When an article is copied into a project, the links that name it come along, with the properties that they use; what the project already has stays as it is.
2. The BIM coordinator adapts the file to the structure of the project model.
3. The specification writer selects the articles and completes their options, as in any OpenSpecs project.
4. Both review the findings and correct the model, the specification or the element file.

## Limitations

- ElementSpecs does not replace the work sections, and it does not affect pricing or the division into lots.
- It compares the model with the specification, on the points that the element file names, but does not assess whether either meets the applicable requirements. An error that occurs in both is not detected.
- A value that cannot be read from the model is reported as such. It is not treated as the absence of a requirement.
- A sub-post keeps its letter once a quantity has been entered for it, as long as its description stays the same. Until then the letter may change with the model. As long as the specification has not been sent out, all sub-posts can be lettered anew, in order.
- Elements are counted. Areas, lengths and volumes are not yet calculated.

## Status

ElementSpecs is a draft, version 0.1. Both views and the comparison are available on the command line, for model elements exported to a data file, as described in [ElementSpecs](elementspecs.md). A program that makes this export from an Archicad, Revit or IFC model does not exist yet, and the rules have not been tested on a building project.

An example project is available in [`examples`](../examples/README.md).
