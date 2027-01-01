# ElementSpecs: an introduction

For architects, specification writers and BIM coordinators. No knowledge of file formats is needed. The exact rules are in [ElementSpecs](elementspecs.md).

## Two ways to order a specification

**By work section.** Most specifications follow the trades: masonry, insulation, plastering, joinery. So do the Belgian model specifications CCTB and BBW. This suits contractors, who price and carry out the work by trade.

**By element.** Designers think in parts of the building: an external wall, a floor, a roof, a door. The building model is made of the same parts. An element-based specification says for each part what it is made of and what it has to achieve.

One external wall shows the difference. In a specification by work section it is spread over several chapters. By element, it is described in one place:

| By element | By work section |
|---|---|
| **External wall** (SfB 21) | |
| facing brick | Masonry: *Facing brickwork* |
| insulation | Insulation: *Cavity wall insulation* |
| concrete block | Masonry: *Load-bearing blockwork* |
| plaster | Plastering: *Interior plaster* |

Rewriting a specification by element would mean repeating articles: the same insulation stands in the wall, the roof and the floor.

## What ElementSpecs does

ElementSpecs adds the element to a specification by work section. **Every article stays once, in its own chapter, and a separate list says which elements it describes.** The same specification can then be followed both ways: from an article to its elements, and from an element to its articles.

An element may have several articles, as the wall above, and an article may serve several elements, as the insulation does. Codes such as SfB tell what kind of element it is. The article keeps its own number.

Since the model is made of elements too, the list also links the specification to the model. A program can then compare the two before the tender, which is otherwise done by eye.

ElementSpecs is an optional part of OpenSpecs. A specification without it is complete.

## An example: the external walls of a school

The model has fourteen external walls. Four exist and stay. The ten new ones have the layers of the table above: eight with wood fibre insulation, two with mineral wool.

The specification has articles for the brick, the insulation and the blocks. In the insulation article, wood fibre is chosen.

The list of the project says: in new external walls, the layer of brick belongs to *Facing brickwork*, the layer of insulation to *Cavity wall insulation*, and the layer of block to *Load-bearing blockwork*. The comparison then shows:

- **The four existing walls are left out.**
- **Each of the three articles has its ten walls.** The insulation article is divided into two sub-posts: A, wood fibre, eight walls; B, mineral wool, two walls.
- **Model and article differ.** Two walls have mineral wool, and the article asks for wood fibre only. Is the model wrong, or the article incomplete?
- **The plaster has no article.** It is drawn in ten walls, and nobody has specified it.

The last two are what a contractor would otherwise find, or price wrongly.

## What you write down

The list is one text file of the project, `_elements.yaml`. It answers four questions.

1. **Which elements are there, and what tells them apart?** Their code, and the properties that matter, such as the insulation or the fire rating of a door. Also how your office writes them in the model.
2. **Which articles describe them?** One rule for each case, for a whole element or for one of its layers.
3. **What does not count?** Working layers, existing parts that stay, a neighbouring building.
4. **Which articles have no element?** Site installation or a study is never drawn.

An office can keep such a file beside its standard specification, with its usual elements and rules. A project starts from a copy, made by hand for now.

## Good to know

- **No copies of articles.** Doors that differ only in size or fire rating are sub-posts of one article.
- **Some articles come on top.** Access control is added to a door that already has an article. If such a *supplement* is all that a door has, the door is still reported as having no article.
- **A missing value is not a "no".** When the fire rating of a door cannot be read, the report says so. It never assumes that the door needs none.

## What it does not do

- It does not replace the work sections, and it does not change how the work is priced or divided into lots.
- It changes nothing in the model or in the specification. It lists differences, and you decide which side is right. If both make the same mistake, they agree.
- It does not calculate quantities. It counts elements; areas and lengths are a later step.

## What works today

ElementSpecs is a draft. The comparison works from the command line, on a list of model elements, and shows its result **by article**. The list of rules holds what a view **by element** needs, but no program prints that view yet. Nor does any program make the list of elements from an Archicad, Revit or IFC model. The rules have not been tried on a real project.

Those who want to try it find a small project in [`examples`](../examples/README.md).
