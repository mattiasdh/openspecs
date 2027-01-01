# ElementSpecs

An optional extension of [OpenSpecs](openspecs-1.0.md): which article of a specification describes which elements of a building model.

By Mattias D'Hooghe. Version 0.1, a draft within the beta of OpenSpecs, 1 January 2027. Licence: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); the grammar and the examples also under the [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/), as in section 16 of the format.

Rules may still change while this is a draft; every change is listed in the changelog. The file carries `spec_format: '1.0'`, the number of the stable version to come.

## 1. Scope

A file `_elements.yaml` says which model elements count for a specification, which of their properties tell them apart, and which article describes them. From that file and a list of the elements of a model, a program finds the elements of each article, divides an article into sub-posts, and reports what model and specification do not agree on.

The extension is optional. A project or mother specification without the file is complete: no article, outline or measurement needs it. A program that does not know the file leaves it alone.

ElementSpecs does not read a model. A program that does writes the list of chapter 11. Nor does it write into a model or an article. A report is something for a person to decide: a colleague changes the article, the model or the rule.

## 2. The file

`_elements.yaml` stands beside `_project.yaml`, in a project or a mother specification (chapter 13). Only `spec_format` must be given.

```yaml
spec_format: '1.0'

models:
- key: main
  title: Main building

properties:
  door_fire:
    title:
      fr: Résistance au feu de la porte
      nl: Brandweerstand van de deur
    archicad: General/Fire rating
    ifc: Pset_*Common.FireRating
    values:
      EI₁ 30:
      - EI30
      - EI1 30
      EI₁ 60:
      - EI60
      - EI1 60
    empty:
    - sans exigence
  access:
    archicad: Doors/Access control

limits:
- exclude:
    layer:
    - TR_*
    - 00_*
  reason:
    fr: Calques de travail
- exclude:
    renovation: existing
  reason:
    fr: Existant conservé

defaults:
  renovation: new

links:
- key: door
  article: demo:55-10
  elements:
    kind: door
    id: 32_Pi*
  split:
  - door_fire
  - width
  check:
    door_fire: c1
- key: door-access
  article: demo:access
  elements:
    kind: door
    access: '*'
- key: wall-tiles
  article: demo:tiles
  elements:
    kind: wall
    build_up: Contour*
  part:
    material: Tile*

without_model:
- article: demo:site-installation
```

| Key | Type | Meaning |
|---|---|---|
| `spec_format` | text `1.x` | version, required |
| `models` | list | the models: `key` (required, each once) and `title` (may be left out). No file is named: which file or model stands behind a key is set on each computer |
| `properties` | mapping | the properties that the file declares (chapter 3) |
| `limits` | list | what is left out (chapter 5) |
| `defaults` | conditions | conditions of every link that does not name the property itself (chapter 5) |
| `links` | list | which article describes which elements (chapter 6) |
| `without_model` | list | articles that need no element (chapter 7) |

- A key that this text does not name is passed over, so that a later version or another program may add one.
- Programs write the file in block style, without `{…}` and `[…]`, as every YAML file of a project; a reader accepts both. An empty list or mapping is the exception, since block style has no form for it.
- Every value is the text as written: `01` stays `01`, `1.10` stays `1.10`, `no` stays `no`. An empty value, `null` or `~` is none.
- A key given twice, an anchor, an alias or a merge key makes the file unreadable, as does a value of the wrong kind (`E-ELEM`).

## 3. Properties

### 3.1 Built in

These properties are always there. The program that reads the model fills them.

| Property | Value | Applies to |
|---|---|---|
| `model` | a key of `models`; empty when the list names none | every kind |
| `kind` | `wall`, `slab`, `roof`, `column`, `beam`, `stair`, `railing`, `curtain-wall`, `door`, `window`, `skylight`, `zone`, `object`, `other` | every kind |
| `id` | the Element ID: in IFC `IfcElement.Name`; for a zone its number | every kind |
| `layer` | the layer in the model | every kind |
| `storey` | the storey in the model | every kind |
| `host_layer` | the layer of the wall that holds the element | `door`, `window`, `skylight` |
| `renovation` | `new`, `existing` or `demolish`; empty when not set | every kind but `zone` |
| `build_up` | the name of the composite or profile; empty for a basic element | `wall`, `slab`, `roof`, `column`, `beam` |
| `thickness` | nominal, in mm | `wall`, `slab`, `roof`, `column`, `beam` |
| `width` | nominal, in mm; of a door or window that of the leaf or frame | `door`, `window`, `skylight`, `curtain-wall`, `column`, `beam`, `object`, `other` |
| `height` | nominal, in mm | as `width`, and `wall`, `railing` |
| `material` | the building material of a layer | a layer, in `part` only |

A built-in property that does not belong to the kind of an element **does not apply** to it. The list of elements can say so of any other property of one element (chapter 11).

### 3.2 Declared

Every other property is declared under `properties`, by a name of your choice. A built-in name cannot be declared.

| Key | Type | Meaning |
|---|---|---|
| `title` | mapping of language to text | the name that a person reads |
| `archicad` | text `Group/Name` | where Archicad holds the property |
| `ifc` | text `Set.Property` | where an IFC file holds it; `*` may stand for a part of the set name |
| other key, such as `revit` | text | where another program holds it |
| `values` | mapping of value to list of spellings | the accepted values. Without it every value is accepted |
| `empty` | list of texts | texts that mean "no value"; the first one labels a sub-post without a value |
| `unit` | text | the unit of a number that the model gives |
| `data_type` | text, an IFC type such as `IFCLABEL` | for a program that writes an IDS (section 3.6) |

A property without the key of a program cannot be read by that program. Nothing is guessed from similar names.

### 3.3 Spellings

Spellings are compared without regard to capitals and blanks; accents count, however the program that wrote them encodes them. So `EI30`, `ei 30` and `EI1 30` may all be spellings of `EI₁ 30`. Since blanks are ignored, `EI1 20` and `EI 120` are the same spelling: one list should not hold both. A spelling that stands under two values of a property is an error.

Spellings carry local practice, so they belong in the file and not in the format. That a door marked `EI30` means EI₁ 30 is a Belgian rule; the office writes it as above, and a file for another country writes other spellings. A property of another kind of element may read the same model property with other values: on a wall, `EI30` means EI 30.

With `values`, any other text is an unknown value. It is no spelling of any value, and it is reported (chapter 10).

### 3.4 Empty, unreadable, not applicable

| State of a property on an element | When |
|---|---|
| a value | the list holds a text, number or boolean |
| empty | the list holds `null` or a blank text, or a declared property holds a text of its `empty` |
| not readable | the list leaves the property out |
| does not apply | a built-in property that does not belong to the kind, or a property in `not_applicable` |

A property that the list leaves out **cannot be read, and never counts as empty**. An unread fire rating thus never passes for "no rating".

### 3.5 Numbers

A size (`width`, `height`, `thickness`) is a JSON number in mm, or `null`; a text there is refused. It is rounded to 0.1 mm.

A declared property may hold a number or a text. A number that is not whole is rounded to nine significant digits, which takes away the noise of a float. A text is read as a number where it is digits, with at most one decimal comma or point, with the unit of the property behind it or no unit: `0,24`, `0.24`, and `35 dB` where `unit` is `dB`. `1.000` and `12.000` are not read, since they may be a thousand. A property with `values` holds codes, not numbers.

### 3.6 An IDS

A program may write an IDS (Information Delivery Specification of buildingSMART) from `_elements.yaml`, so that a partner can check a model for the properties that the rules use. The IDS is derived from this file and is never the source: an IDS has no place for an article, a sub-post or a group in which the first match counts, has no facet for the layer of a drawing, the name of a storey, the layer of the host or the model, cannot express `exclude`, and states only that a material is present, not in which layer of the build-up. A program that exports one names what it left out. IDS 1.0 accepts a value only together with its IFC type, which `data_type` gives; a property of a standard set (`Pset_…`) needs none. The reference implementation writes no IDS yet.

## 4. Conditions

`exclude`, `defaults`, `elements` and `part` hold conditions of one form: property and text, or property and list of texts.

```yaml
elements:
  kind:
  - wall
  - roof
  id: 21_Me*
  access: '*'
  finish: ''
```

- All properties must match. A list of texts means any of them.
- `*` stands for any characters. `'*'` alone means "has a value"; `''` means "has no value".
- A text from the `empty` of the property means "has no value" too.
- Capitals and blanks are ignored, and any spelling of a value will do: `EI30` and `EI₁ 30` mean the same. A text with `*` matches a value when it matches the value or one of its spellings.
- Conditions compare texts, also where they look like numbers. For a size, write the number as the model has it, without unit: `930`.
- An element on which the property does not apply counts as "has no value": `''` matches, `'*'` does not. A default is passed over instead (chapter 5).

The file is refused (`E-ELEM`) when a condition could never match or would take everything:

- a property that is neither built in nor declared, or `material` outside `part`, or another property inside it;
- for a property with `values`, for `kind`, `model` or `renovation`, a text without `*` that is none of the accepted ones;
- an empty list, or `exclude`, `elements` or `part` without a condition.

A condition is **yes**, **no** or **undecided**. It is undecided when the property cannot be read on the element. A set of conditions is no as soon as one of them is no; else undecided as soon as one is undecided; else yes. A value that the list of the property lacks matches only `'*'` or a pattern that fits it; it is no gap in reading, so it does not make a condition undecided.

## 5. Limits and defaults

A limit leaves elements out of everything that follows.

```yaml
limits:
- exclude:
    model: annex
    storey: B01
  reason:
    fr: Hors marché
```

The limits are tried in the order of the file, and the first that matches takes the element out, so a program can tell how many elements each leaves out. `reason` is shown with the number. A limit that is undecided does not take the element out; unless another limit does, it is reported as `not-readable`.

Demolition is not a limit: elements to demolish have articles of their own. `defaults` holds conditions that every link has, unless its `elements` name the property itself.

```yaml
defaults:
  renovation: new

links:
- key: door-removal
  article: demo:removal
  elements:
    kind: door
    renovation: demolish
```

With `renovation: new` in `defaults`, a link covers new work only, and a demolition link says `renovation: demolish`. A default is passed over where the property does not apply, such as the renovation status of a zone.

## 6. Links

| Key | Type | Meaning |
|---|---|---|
| `key` | text, required, each once | name of the rule |
| `article` | id, or list of ids; required | the article or articles |
| `elements` | conditions; required | the elements |
| `part` | conditions on `material` | only the layers of the build-up that match are linked |
| `group` | text | of the rules with the same group, only the first that matches counts |
| `split` | list of properties | what divides the article into sub-posts (chapter 9) |
| `check` | mapping of property to id | what is compared with a choice, fill or property of the article (chapter 10). Only with one article |
| `quantity` | `count`, `length`, `area`, `volume`, `perimeter`, `wall_area` or `tile_area` | what is to be counted or measured when it does not follow from the unit. It is checked and not used yet |

A rule may name several articles, and an article may have several rules. An element may have several articles.

### 6.1 Groups

Rules in one group exclude each other, as wood and metal doors that have different articles. A rule without group always adds its article, as access control does.

```yaml
links:
- key: door-wood
  group: interior-doors
  article: demo:door-wood
  elements:
    kind: door
    door_material: wood
- key: door-metal
  group: interior-doors
  article: demo:door-metal
  elements:
    kind: door
    door_material: metal
```

A rule whose articles are all absent from the project takes no part, so that one file can hold rules for several libraries. A rule with several articles takes part as soon as one of them is there. Both are reported with `E-ELEM-ARTICLE`.

### 6.2 Layers

A rule with `part` links layers of a build-up, by their building material. It reaches only walls, slabs, roofs, columns and beams, whatever a list says of the layers of another element.

```yaml
links:
- key: tiles
  group: wall-finish
  article: demo:tiles
  elements:
    kind: wall
  part:
    material: Tile*
- key: plaster
  group: wall-finish
  article: demo:plaster
  elements:
    kind: wall
  part:
    material: Plaster*
```

A system sold as one article, such as a partition, has one rule without `part`. Within a group with parts, the first match counts for each layer. An empty `build_up` is a state, not a gap: a basic wall has no composite, and no report asks for one.

Finishes come from zones, from contour elements drawn along a wall, or from both, as the project chooses. A zone rule says `kind: zone` and names a declared property such as the floor finish. A rule for contour elements names their `build_up` and takes layers with `part`. A rule for walls should then name `id` or another property, so that contour elements are not counted as walls too.

## 7. Articles without an element

`without_model` names the articles that no model shows: site installation, lump sums, studies. An entry holds either `article`, an id, or `code`, the code of the front matter with `*` allowed.

```yaml
without_model:
- article: demo:site-installation
- code: '00.*'
```

The report `article-without-element` leaves out these articles, those without a measurement, and those whose measurement in use has the nature `PM`. A lump sum is not left out by its nature: it is named here.

## 8. Matching

The rules, for one element:

1. **Rules that take part.** Only the links of which at least one article is in the project.
2. **Limits.** The first limit that matches, in the order of the file, takes the element out. An undecided limit does not, and is reported.
3. **Conditions.** The `elements` of a link, with the defaults added, are yes, no or undecided (chapter 4).
4. **Groups.** A link without `group` stands alone. The links of one group are taken in the order of the file.
5. **Whole element.** A link without `part` that matches takes the whole element, if no earlier link of the group took a layer, and ends the group for it.
6. **Layers.** A link with `part` takes those of its matching layers that no earlier link of the group took.
7. **Undecided.** A link that cannot be decided ends the group for the element: where it would take the whole element, nothing later in the group links it; where it takes layers, those layers are held, and later links take only the others. A link with `part` on an element whose layers are not readable is undecided on `material`. A link without `part` that comes after layers which undecided links only may have taken links nothing, and ends the group.
8. **No value.** A link asks for a value when its condition holds a text other than `''` and `'*'`, on a property other than `build_up`. When that property is empty, no other condition is no or undecided, and no link of the group reaches the element, the element is reported as `no-value`, once for each such property. Through `part`, a value is asked only where a free layer matches, or the layers are not readable.
9. **Left over.** An element that no limit takes out, that no link reaches and that has nothing undecided is without article. It is without article only when no link at all reaches it: an element that only the link of a supplement reaches, such as a metal door with access control but no door article, is not reported.
10. **Layers left over.** For an element reached only by links with `part`, each layer that no link takes or may take is reported.

Nothing definite is said after an undecided rule of a group. That rule and the later ones of its group are not reported as `rule-without-elements`, their articles not as `article-without-element`, and in the comparison of those rules each element in doubt counts as one whose value cannot be read.

## 9. Sub-posts

An article stands once in a project. What differs between its elements, such as the fire rating or the size of a door, divides it into **sub-posts**.

```yaml
split:
- door_fire
- width
```

```text
A   EI₁ 30 · 930 mm        12 elements
B   EI₁ 60 · 930 mm         4 elements
C   sans exigence · 830 mm 21 elements
D   sans exigence · not readable  1 element
```

- The properties are those of all links that name the article, in the order of the first link and then of the next ones. Each element is divided by those in the `split` of the link that reaches it.
- One sub-post holds the elements with the same values. With a unit (a size, or a declared `unit`) values are compared as numbers; without, as texts, so that the codes `01` and `1` stay apart. An empty value and one that does not apply are the same; an unreadable one is its own.
- With `part`, `thickness` is that of the layer. An element whose linked layers differ in thickness stands in more than one sub-post.
- The label joins the values with `·`. A number has its unit. An empty value reads as the first text of `empty`, else as "no value".
- Sub-posts are ordered by the properties in turn: the values in the order of the list of the property, then other texts, then numbers, then empty, then unreadable. They are lettered `A`, `B`, ..., `Z`, `AA`.
- Elements that are reached by links without `split` only are not divided, and have no letter.
- A count is of elements: one that two links reach counts once.

A combination with an empty value is a sub-post as well. It gives no `no-value` report, since `split` asks for nothing.

The letters are provisional: they follow the values of the list of elements. A later version records them in the quantity file, where a combination keeps its letter.

An article answers with every value that occurs: both `EI₁ 30` and `EI₁ 60` selected in one choice. The format allows several options in `sel`.

## 10. Comparing and reports

### 10.1 What is compared

For each pair of `check`, the article in the main language of the project is read as it prints, with its review marks rejected. A choice, fill or property is found by its id.

| In the article | What counts |
|---|---|
| a choice, or a property with options | the options in `sel`. A default that nobody selected is no answer |
| a fill or a property with a value | its value, with the operator `op`: `=` (also when absent), `<=` or `>=` |
| nothing selected or filled in, or a part that is not printed | the decision is open |

The values are those of every element that the links checking this id reach, taken together.

- **Options** agree when the selected options are exactly the values of the model, each through its spellings. An option that no element has and a value that no option names are both reported, by name.
- **A value** agrees when every value of the model satisfies `op`.
- **Numbers** are compared as numbers when a unit is known (that of the property, of the construct or of a label) or when the operator is `<=` or `>=`. `mm`, `cm` and `m` are converted; any other unit must be the same. A number with its own unit in a label, such as `93 cm`, is read with that unit. A number in the article is written with a decimal point. A unit written against the digits counts only for `mm`, `cm` and `m`, or the unit that is asked for, so that `3M` is a text.
- **Codes** are compared as texts: the values of a list, a text with a superscript, a text of `empty`, and a number without any unit when the operator is `=`.
- **Empty values** count where the article offers an option that is one of the texts of `empty`; elsewhere an element without value is left out.
- **Unknown values** are left out: they have their own report. Where a value of the model cannot be read, or an element is undecided, the article is not said to have a value that the model lacks.
- The comparison is **not made** where every value is unreadable or unknown, which `not-readable` or `unknown-value` says. A pair is not comparable where the property does not apply, no value is left to compare, one side is a number and the other not, the units differ, the operator is none of the three, or the id stands twice in the article with different answers.

### 10.2 The reports

A report is data: a program words it. It is no error in a text.

| Kind | When | Gathered by |
|---|---|---|
| `element-without-article` | no link reaches the element (chapter 8, rule 9) | kind and Element ID; zones by kind |
| `layer-without-article` | a layer of an element linked by layer only that no link takes | material |
| `article-without-element` | no element reaches the article, and it needs one (chapter 7) | article |
| `unknown-value` | a value that the list of a property lacks, where a link could use it: in a condition when no other condition is no, and in `split` or `check` on an element that the link reaches | property and value |
| `no-value` | a rule asks for a value that is empty (chapter 8, rule 8) | property, kind and Element ID |
| `not-readable` | a rule or limit is undecided, or `split` or `check` cannot be read on an element | property and rule |
| `rule-without-elements` | no element reaches the rule and nothing is undecided for it | rule |
| `values-differ` | article and model hold different values for a `check` | article, id and property |
| `several-values` | a `check` property that is not in `split` holds more than one value within one rule, no value counting as one. Not where the values all satisfy a limit | rule and property |
| `counted-twice` | one article gets a zone and an element that is no zone on the same storey of one model, or where neither has a storey that can be read | article, model and storey |
| `decision-open` | the article has no answer yet; the values of the model are a proposal | article, id and property |
| `not-comparable` | the two sides cannot be compared, with the reason | article, id and property |

The reports stand in this order, and within a kind in the order of the outline, of the file and of the list. Each has the field `kind`, and those of the following that apply:

| Meaning | Field |
|---|---|
| id of the article | `article` |
| key of the link, or the place of a limit in the file, counted from 0 | `link`, `limit` |
| the property, and the id in the article | `property`, `construct` |
| the kind and Element ID of the elements | `elementKind`, `id` |
| the material of a layer, or an unknown value | `material`, `value` |
| the model and storey | `model`, `storey` |
| what the article has that the model lacks, and the reverse | `inArticle`, `inModel` |
| why two sides cannot be compared | `reason` |
| the elements: `guid`, with `model` when the file has several models | `elements` |

**Example.** The file is that of chapter 2, the list that of chapter 11. The project holds the four articles that the file names, and `demo:55-10` has `{choice#c1 sel=o1: o1=EI₁ 30 | o2=EI₁ 60}`. The program gives `demo:55-10` two sub-posts, `A` (`EI₁ 30 · 930 mm`) and `B` (`EI₁ 60 · 1030 mm`), and two reports:

```text
layer-without-article   material Glue
values-differ           demo:55-10 c1, door_fire: only in the model EI₁ 60
```

## 11. The list of elements

The list is JSON, and is the border between the reader of a model and ElementSpecs. One list holds the elements of all models.

```json
{
  "spec_format": "1.0",
  "elements": [
    {
      "guid": "demo:door-1",
      "model": "main",
      "kind": "door",
      "values": {
        "id": "32_Pi_01",
        "layer": "Doors",
        "renovation": "new",
        "door_fire": "EI30",
        "access": null,
        "width": 930
      }
    },
    {
      "guid": "demo:door-2",
      "model": "main",
      "kind": "door",
      "values": {
        "id": "32_Pi_02",
        "layer": "Doors",
        "renovation": "new",
        "door_fire": "EI₁ 60",
        "access": "badge",
        "width": 1030
      }
    },
    {
      "guid": "demo:wall-1",
      "model": "main",
      "kind": "wall",
      "values": {
        "id": "42_WF_01",
        "layer": "Finishes",
        "renovation": "new",
        "build_up": "Contour tiles"
      },
      "parts": [
        {
          "material": "Tile 10 mm",
          "thickness": 10
        },
        {
          "material": "Glue",
          "thickness": 3
        }
      ]
    }
  ]
}
```

| Key | Type | May be left out | Meaning |
|---|---|---|---|
| `spec_format` | text `1.x` | no | version of the list |
| `elements` | list | no | the elements |
| `guid` | text, not empty | no | an identifier that stays; it may stand in two models, not twice in one |
| `model` | text | yes | a key of `models`; left out or `''` for none |
| `kind` | text | no | one of the kinds of section 3.1 |
| `values` | object | yes | the properties, by name: text, number, `true`, `false` or `null` |
| `not_applicable` | list of texts | yes | properties that do not apply to this element |
| `parts` | list or `null` | yes | the layers of the build-up; left out or `null` when they cannot be read |
| `parts[].material` | text or `null` | yes | the building material |
| `parts[].thickness` | number or `null` | yes | in mm |

- A property that `values` leaves out cannot be read. `null` is empty.
- `width`, `height` and `thickness` are numbers in mm or `null`. `renovation` is exactly `new`, `existing`, `demolish`, `""` or `null`.
- `model` and `kind` are read from the element, not from `values`.
- A name that the file does not declare may hold anything, and a key that this text does not name is passed over.
- A list that breaks one of these rules is refused, with the place.

The format of the list does not carry quantities: a later version adds them.

## 12. Codes

| Code | Level | Given for | What follows |
|---|---|---|---|
| `E-ELEM` | error | the file is not well formed: a wrong kind of value, a key given twice, an unknown property, a spelling under two values, a condition that could never match | the file is not read |
| `E-ELEM-FORMAT` | error | no `spec_format`, or another major version | the file is not read |
| `E-ELEM-ARTICLE` | error | a link names an article that is not in the project, once for each such article | the rest is read and compared |
| `E-ELEM-CHECK` | error | `check` names an id that is no choice, fill or property of the article that can be read | that pair is not compared |

The messages name the place in the file. None of these codes makes an article or a project less than *ready*. In a mother specification they are given as in a project.

## 13. What a mother specification holds

A mother specification is a folder from which an office copies articles into new projects. Its `_elements.yaml` is the same file, with general rules by kind, SfB class and property, and without `models`:

- `properties` and `limits`, common to all libraries, with the spellings of the office's country;
- `defaults` and `without_model`;
- `links` per library. A mother may hold links for several libraries side by side: a project takes only the links of the articles that it has, and a group counts over those.

A library package holds no such file.

Bringing the rules along with an article that is copied is a later step, which no program does yet. It is meant to work so that properties, limits, defaults and `without_model` come to a new project, an article brings the links that name it, in the order that they have in the mother, and what the project already has under the same key stays as it is.
