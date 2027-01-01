# ElementSpecs: an introduction

For architects, specification writers and BIM coordinators. No knowledge of file formats is needed. The exact rules are in [ElementSpecs](elementspecs.md).

## What it is for

A building is described twice: in the model and in the specification. Different people often work on the two, at different moments. At tender they have to agree, and that is usually checked by eye.

ElementSpecs writes down, once per project, **which article describes which elements of the model**. With that, a program can compare the two and list where they differ. The aim is fewer contradictions in the tender documents.

It is an optional part of OpenSpecs. A specification without it is complete.

## One door, from model to article

A school has an article *Wooden fire door*. In it, the specification writer has chosen a fire resistance of EI₁ 30.

The model holds twenty doors:

| Doors in the model | Number | Material | Fire rating | Status |
|---|---|---|---|---|
| Door-01 | 12 | wood | EI30 | new |
| Door-02 | 1 | wood | EI60 | new |
| Door-03 | 2 | metal | EI30 | new |
| Door-04 | 5 | wood | none | existing, stays |

The project has one rule: *new wooden doors with a fire rating belong to the article "Wooden fire door"*. It also has one limit: *existing doors that stay are left out*.

The comparison then says:

- **Five doors are left out**, since they exist and stay.
- **Thirteen doors belong to the article.** They form two sub-posts: twelve of EI₁ 30 and one of EI₁ 60, all 930 mm wide.
- **Model and article differ.** Door-02 is EI₁ 60 in the model, and the article asks for EI₁ 30 only. Is the door drawn wrongly, or is the article incomplete?
- **Two doors have no article.** Nobody has specified the metal doors yet.

The last two are what a contractor would otherwise find, or price wrongly.

## What you write down

Everything stands in one text file of the project, `_elements.yaml`. It answers four questions.

1. **What tells elements apart?** The properties that matter, such as the fire rating or the material, and where the model keeps them. Also how your office writes them: in the example, `EI30` on a door means EI₁ 30.
2. **What does not count?** Working layers, existing parts that stay, a neighbouring building.
3. **Which article describes which elements?** One rule for each case, such as the one above.
4. **Which articles have no element?** Site installation or a study is never drawn, so its absence from the model is no mistake.

## Who does what

- **The office** can keep such a file beside its standard specification: its properties, its ways of writing and its usual rules. A project starts from a copy, made by hand for now.
- **Whoever coordinates the model** checks that the rules fit the way this project is drawn.
- **The specification writer** chooses the articles and makes the choices in them, as before.
- **Together** they go through the differences before the tender.

## Good to know

- **One article, several sub-posts.** Doors that differ only in size or rating do not need copies of the article. They become sub-posts A, B, C of one article.
- **Some articles come on top.** Access control is added to a door that already has an article. If such a *supplement* is all that a door has, the door is still reported as having no article.
- **Finishes** can come from zones, from contour elements drawn along the walls, or from both.
- **A missing value is not a "no".** When the fire rating of a door cannot be read, the report says so. It never assumes that the door needs none.

## What it does not do

- It changes nothing in the model or in the specification. It lists differences, and you decide which side is right.
- It does not judge whether a door should be EI₁ 30 or EI₁ 60. If model and article make the same mistake, they agree.
- It does not calculate quantities. It counts elements; areas and lengths are a later step.

## What works today

ElementSpecs is a draft. The comparison works from the command line, on a list of model elements. **No program makes that list from an Archicad, Revit or IFC model yet**, and the rules have not been tried on a real project. The file is written by hand.

Those who want to try it find a small project in [`examples`](../examples/README.md). All reports and rules are described in [ElementSpecs](elementspecs.md).
