# ElementSpecs

An optional extension of [OpenSpecs](openspecs-1.0.md): it adds the building element to a specification ordered by work section. Each article stays once, in its chapter, and a separate file says which elements of a building model it describes. The [introduction](elementspecs-introduction.md) explains it without technical detail.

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
  supplement: true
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

Of the doors with an Element ID `32_Pi*`, each goes to `demo:55-10`, divided by fire rating and width, and what that article selects in `c1` is compared with the ratings. A door with access control also goes to `demo:access`, which comes on top of the door article. Of a contour wall only the layers of tile are linked, to `demo:tiles`.

| Key | Type | Meaning |
|---|---|---|
| `spec_format` | text `1.x` | version, required |
| `models` | list | the models: `key` (required, each once) and `title` (may be left out). No file is named: which file or model stands behind a key is set on each computer |
| `properties` | mapping | the properties that the file declares (chapter 3) |
| `limits` | list | what is left out (chapter 5) |
| `defaults` | conditions | conditions of every link that does not name the property itself (chapter 5) |
| `links` | list | which articles belong to which elements (chapter 6) |
| `without_model` | list | articles that need no element (chapter 7) |

- A key that this text does not name is passed over, so that a later version or another program may add one. At the top level, and in a model, a limit, a link and an entry of `without_model`, it is passed over with a warning (`W-ELEM-KEY`), since a misspelt `part` or `limits` changes the result. A property may hold any other key, for a program (chapter 3.2).
- Programs write the file in block style, without `{…}` and `[…]`, as every YAML file of a project; a reader accepts both. An empty list or mapping is the exception, since block style has no form for it.
- Every value is the text as written: `01` stays `01`, `1.10` stays `1.10`, `no` stays `no`. An empty value, `null` or `~` is none.
- A key given twice, as `1` and `'1'` or `yes` and `Yes` are, an anchor, an alias or a merge key makes the file unreadable, as does a value of the wrong kind (`E-ELEM`).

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
| `host_layer` | the layer of the wall or roof that holds the element | `door`, `window`, `skylight` |
| `renovation` | `new`, `existing` or `demolish`; empty when not set | every kind but `zone` |
| `build_up` | the name of the composite or profile; empty for a basic element | `wall`, `slab`, `roof`, `column`, `beam` |
| `thickness` | nominal, in mm | `wall`, `slab`, `roof`, `column`, `beam` |
| `width` | nominal, in mm; of a door or window that of the leaf or frame | `door`, `window`, `skylight`, `curtain-wall`, `column`, `beam`, `object`, `other` |
| `height` | nominal, in mm | as `width`, and `wall`, `railing` |
| `material` | the building material of a layer | a layer, in `part` only |

A built-in property that does not belong to the kind of an element **does not apply** to it. The list of elements can say so of any other property of one element (chapter 11).

### 3.2 Declared

Every other property is declared under `properties`, by a name of your choice. A built-in name cannot be declared. A key is its text as written, as a value is: `1.1` and `1.10` under `values` are two codes.

| Key | Type | Meaning |
|---|---|---|
| `title` | mapping of language to text | the name that a person reads |
| `archicad` | text `Group/Name` | where Archicad holds the property |
| `ifc` | text `Set.Property` | where an IFC file holds it; `*` may stand for a part of the set name |
| other key, such as `revit` | text | where another program holds it |
| `values` | mapping of value to list of spellings | the accepted values, listed from the least to the most demanding (chapter 9). Without it every value is accepted |
| `empty` | list of texts | texts that mean "no value"; the first one labels a sub-post without a value |
| `unit` | text | the unit of a number that the model gives |
| `data_type` | text: an IFC type in capital letters only, such as `IFCLABEL` | for a program that writes an IDS (section 3.6) |

A property without the key of a program cannot be read by that program. Nothing is guessed from similar names.

### 3.3 Spellings

Spellings are compared without regard to capitals and blanks; accents count, however the program that wrote them encodes them. So `EI30`, `ei 30` and `EI1 30` may all be spellings of `EI₁ 30`. Since blanks are ignored, `EI1 20` and `EI 120` are the same spelling: one list should not hold both. A spelling that stands under two values of a property is an error.

Spellings carry local practice, so they belong in the file and not in the format. That a door marked `EI30` means EI₁ 30 is a Belgian rule; this text writes it EI₁ 30, and a file for another country writes other spellings. A property of another kind of element may read the same model property with other values: on a wall, `EI30` means EI 30.

With `values`, any other text is an unknown value. It is no spelling of any value, and it is reported (chapter 10).

### 3.4 Empty, unreadable, not applicable

The first row that holds decides:

| State of a property on an element | When |
|---|---|
| does not apply | a built-in property that does not belong to the kind, or a property in `not_applicable` (`kind` and `model` always apply) |
| not readable | the list leaves the property out |
| empty | the list holds `null` or a blank text, or a declared property holds a text of its `empty`, also one that `values` names |
| a value | the list holds a text, number or boolean |

A property that the list leaves out **cannot be read, and never counts as empty**. An unread fire rating thus never passes for "no rating".

### 3.5 Numbers

A size (`width`, `height`, `thickness`) is a JSON number in mm, or `null`; a text there is refused. It is rounded to 0.1 mm.

A declared property may hold a number, a text, `true` or `false`; the last two are compared as those texts. A number that is not whole is rounded to nine significant digits, which takes away the noise of a float. A property with `values` holds codes, not numbers.

A text of the model is read as a number where it is: a minus, if any; digits; then, if any, one comma or point with digits. Blanks around it are left out, and the unit of the property may stand behind it, with or without a blank. So `0,24`, `-2` and `35 dB` (where `unit` is `dB`) are read, and `.5`, `+2` and `1 000` are not. One to three digits of which the first is not 0, a point and exactly three digits are not read (`1.125`, `12.000`), since they may be a thousand; `0.125` is read, and `1,000` is 1.

### 3.6 An IDS

A program may write an IDS (Information Delivery Specification of buildingSMART) from `_elements.yaml`, so that a partner can check a model for the properties that the links use. The IDS is derived from this file and is never the source: an IDS has no place for an article, a sub-post or a group in which the first match counts, has no facet for the layer of a drawing, the name of a storey, the layer of the host or the model, cannot express `exclude`, and states only that a material is present, not in which layer of the build-up. A program that exports one names what it left out. IDS 1.0 accepts a value only together with its IFC type, which `data_type` gives; a property of a standard set (`Pset_…`) needs none. The reference implementation writes no IDS yet.

## 4. Conditions

`exclude`, `defaults`, `elements` and `part` hold conditions of one form: property and text, or property and list of texts. The examples in this chapter and in chapters 5 and 6 are fragments: the properties and models that they name have to be declared.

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
- A condition with nothing after it (`id:` or `id: ~`) is refused; write `''`.
- Capitals and blanks are ignored, and any spelling of a value will do: `EI30` and `EI₁ 30` mean the same. A text with `*` matches a value when it matches the value or one of its spellings.
- Conditions compare texts, also where they look like numbers. For a size, write the number as the model has it, without unit: `930`.
- An element on which the property does not apply counts as "has no value": `''` matches, `'*'` does not. A default is passed over instead (chapter 5).

The file is refused (`E-ELEM`) when a condition could never match or would take everything:

- a property that is neither built in nor declared, or `material` outside `part`, or another property inside it;
- for `width`, `height` or `thickness`, a text without `*` that is no size as the model can have it, in mm without unit and with at most one decimal (`930 mm`, `930.0`); `''` is accepted;
- for a property with `values`, for `kind`, `model` or `renovation`, a text without `*` that is none of the accepted ones (`model` and `renovation` also accept `''`);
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
| `key` | text, required, each once | name of the link |
| `article` | id, or list of ids; required | the article or articles |
| `elements` | conditions; required | the elements |
| `part` | conditions on `material` | only the layers of the build-up that match are linked |
| `group` | text | of the links with the same group, only the first that matches counts |
| `supplement` | `true` or `false` (also when left out; an empty value is refused) | the article comes on top of the article that describes the element, and does not describe it (chapter 8, rules 9 and 10) |
| `split` | list of properties | what divides the article into sub-posts (chapter 9) |
| `check` | mapping of property to id | what is compared with a choice, fill or property of the article (chapter 10). Only with one article |
| `quantity` | `count`, `length`, `area`, `volume`, `perimeter`, `wall_area` or `tile_area` | what is to be counted or measured when it does not follow from the unit. It is checked and not used yet |

A link is also called a rule, as in the report `rule-without-elements`; this text says link, and keeps "rule" with a number for the rules of chapter 8. A link may name several articles, and an article may have several links. An element may have several articles.

### 6.1 Groups

Links in one group exclude each other, as for wood and metal doors that have different articles. A link without group always adds its article, as access control does. Access control is also a **supplement**: its link says `supplement: true`, so that a door with access control and no door article is still reported. The links of one group are all supplements or none (`E-ELEM`), since a supplement that takes an element would keep the main article of its group away without a word.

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

A link whose articles are all absent from the project takes no part, so that one file can hold links for several libraries; it is not reported as `rule-without-elements`. A link with several articles takes part as soon as one of them is there. Each absent article is reported with `E-ELEM-ARTICLE`.

### 6.2 Layers

A link with `part` links layers of a build-up, by their building material. It reaches only walls, slabs, roofs, columns and beams, whatever a list says of the layers of another element.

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

A system sold as one article, such as a partition, has one link without `part`. Within a group with parts, the first match counts for each layer. An empty `build_up` is a state, not a gap: a basic wall has no composite, and no report asks for one.

Finishes come from zones, from contour elements drawn along a wall, or from both, as the project chooses. A link for zones says `kind: zone` and names a declared property such as the floor finish. A link for contour elements names their `build_up` and takes layers with `part`. A link for walls should then name `id` or another property, so that contour elements are not counted as walls too.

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

1. **Links that take part.** Only the links of which at least one article is in the project.
2. **Limits.** The first limit that matches, in the order of the file, takes the element out. An undecided limit does not, and is reported.
3. **Conditions.** The `elements` of a link, with the defaults added, are yes, no or undecided (chapter 4).
4. **Groups.** A link without `group` stands alone. The links of one group are taken in the order of the file.
5. **Whole element.** A link without `part` that matches takes the whole element and ends the group for it. Once a link of the group has taken a layer, a link without `part` is passed over, decided or not: nothing is reported for it, and the group goes on.
6. **Layers.** A link with `part` takes those of its matching layers that no earlier link of the group took or holds: these are its free layers. A link with `part` of which no free layer matches is passed over, also when undecided.
7. **Undecided.** An undecided link without `part` ends the group for the element. An undecided link with `part` holds its free matching layers: later links take only the others. On an element whose layers are not readable, a link with `part` whose conditions are not no is undecided on `material`, and ends the group. A link without `part` that comes after layers which only undecided links hold links nothing and ends the group; it is reported only if it is itself undecided.
8. **No value.** A link asks for a value when its condition holds a text other than `''` and `'*'`, on a property other than `build_up`. When that property is empty, no other condition is no or undecided, and no link of the group reaches the element, the element is reported as `no-value`, once for each such property. Through `part`, a value is asked only where a free layer matches, or the layers are not readable.
9. **Left over.** An element is without article when no limit takes it out, no link that is no supplement reaches it, and nothing is undecided for such a link or for a limit. An undecided supplement does not count. So a metal door with access control but no door article is reported, although the link for access control reaches it.
10. **Layers left over.** For an element that links which are no supplement reach only by `part`, each layer that no such link takes or may take is reported. For an element that only supplements reach no layer is listed: rule 9 says whether it is without article.

Nothing definite is said after an undecided link of a group. That link and the later ones of its group are not reported as `rule-without-elements`, their articles not as `article-without-element`, and in the comparison of those links each element in doubt counts as one whose value cannot be read.

## 9. Sub-posts

An article stands once in a project. What differs between its elements, such as the fire rating or the size of a door, divides it into **sub-posts**.

```yaml
split:
- door_fire
- width
```

```text
A   sans exigence · 830 mm 21 elements
B   sans exigence · not readable  1 element
C   EI₁ 30 · 930 mm        12 elements
D   EI₁ 60 · 930 mm         4 elements
```

- The properties are those of all links that name the article, in the order of the first link and then of the next ones. Each element is divided by those in the `split` of the link that reaches it.
- One sub-post holds the elements with the same values. With a unit (a size, or a declared `unit`) values are compared as numbers; without, as texts, so that the codes `01` and `1` stay apart. Of several spellings of one value of a property without `values`, the lowest by character code is shown. An empty value and one that does not apply are the same; an unreadable one is its own.
- With `part`, `thickness` is that of the layer. An element whose linked layers differ in thickness stands in more than one sub-post.
- The label joins the values with `·`. A number has its unit. An empty value reads as the first text of `empty`, else as "no value".
- Sub-posts are lettered `A`, `B`, ..., `Z`, `AA`, and stand in the order of their letters; those without a letter come last.
- Elements that are reached by links without `split` only are not divided, and have no letter.
- A count is of elements: one that two links reach counts once.

A combination with an empty value is a sub-post as well. It gives no `no-value` report, since `split` asks for nothing.

**Order.** New sub-posts run from general to specific: no requirement first, then the more demanding ones, then the larger sizes. This is a convention of this library, no part of the format: another program may order otherwise. The library takes the properties in turn: empty first; then the values of the list of the property in its order, which its author therefore writes from the least to the most demanding, also when they are numbers (for a thermal transmittance, a U-value, from high to low); then other texts by character code, among them every value that such a list lacks, also digits, and a text that is not read as a number; then numbers, ascending; then unreadable. On a property, a combination whose link does not split on it comes after all others.

**Letters stay.** The quantity files of a project hold the letters, each with the label of its sub-post (the columns `post` and `post_label` of [openspecs-project](../packages/project/README.md)). All of them are read, also those that no longer count.

- A sub-post whose label is that of a letter in these files, without regard to capitals and blanks, has that letter. One letter goes to one sub-post only: of two such letters, the first goes to the first sub-post with that label, the second to the next.
- Every other sub-post takes the next letter after the highest one in the files, in the order above. A letter that fell out is not used again.
- A letter that no quantity file holds may still change with the list of elements.
- The label is what is compared. A change of `split`, or of a spelling that a label shows, gives a new letter. So does another language for the words of an empty or unreadable value. A label that is typed by hand must therefore be written as the program writes it, as `82.5 mm`, not `82,5 mm`.
- Until a specification is sent out, a program may letter anew, without the quantity files (`openspecs elements --new-letters`); afterwards letters stay.

An article answers with every value that occurs: both `EI₁ 30` and `EI₁ 60` selected in one choice. The format allows several options in `sel`.

### 9.1 The view by element

The sub-posts show a specification from its articles. The same match read from the elements gives the specification **by element**: for each type of element, the articles that describe it.

```text
wall 21_Me_01: 8 elements
  1  Brick, 100 mm        demo:facing
  2  Insulation, 160 mm   demo:insulation   A  wood fibre
  3  Plaster, 15 mm       no article
```

- A **type of element** is a kind with an Element ID; the zones are one type. What a limit takes out is in no type. The types are ordered by Element ID, by character code, so that the elements of one class stand together; then come the elements without an Element ID, and then the zones. Kinds with the same Element ID, or without one, follow the order of section 3.1.
- Elements of one type are shown together when they have the same articles, supplements apart from others, and the same is said of them (without article, not decided); where layers are shown, these also agree in material and thickness, in the same order, each with the same articles and the same said of it. Where that is not so, the type is shown in parts, in the order of the list. Sub-posts make no difference: a part names all those in which its elements stand, and whether some are not divided.
- The articles of the element as a whole come first, in the order of the outline. Its layers are shown where a link takes at least one of them, in the order of the list of elements, each with its own articles.
- An article that only supplements lead to is marked as one.
- An element, or a layer, is **without article** as in rules 9 and 10 of chapter 8. It is **not decided** where no article describes it and an undecided link, or for an element an undecided limit, leaves that open. Of a layer nothing is said where the element as a whole has an article, or none that is no supplement.

The view adds no finding of its own: the reports of chapter 10 are the same in both.

## 10. Comparing and reports

### 10.1 What is compared

For each pair of `check`, the article in the main language of the project is read as it prints, with its review marks rejected. A choice, fill or property is found by its id.

| In the article | What counts |
|---|---|
| a choice, or a property with options | the options in `sel`. A default that nobody selected is no answer |
| a fill or a property with a value | its value, with the operator `op`: `=` (also when absent), `<=` or `>=`, where `≤` and `≥` are read as these |
| nothing selected or filled in, or a part that is not printed | the decision is open |

The values are those of every element that the links checking this id reach, taken together.

- **Options** agree when the selected options are exactly the values of the model, each through its spellings. An option that no element has and a value that no option names are both reported, by name.
- **A value** agrees when every value of the model satisfies `op`.
- **Units.** The values of the model are in the `unit` of the property, a size in mm. `mm`, `cm` and `m` are converted; any other unit must be the same. A number in a label may have its own unit (`93 cm`). A unit written against the digits counts only for `mm`, `cm` and `m`, or the unit that is asked for, so that `3M` is a text. A number in the article is read as section 6.6 of the format says: `1.000` is a thousand and `1,125` has three decimals.
- **Numbers in options.** The unit of a label is its own, else that of the construct, else that of the property. A label without any unit is compared as a text: `930` and `930.0` differ. A label with a unit is a number. Against a value that is a number it is compared as one, and is not comparable when the property has no unit. Against a text it is a difference (`930 mm` against `wide`); it is not comparable when the text may be a number (`1.000`), or begins with a digit and the property has no unit (`93cm`).
- **Numbers in a value.** The unit of a value is its own, else that of the construct; it does **not** take the unit of the property. Values are compared as numbers when either side has a unit or the operator is `<=` or `>=`, and otherwise as texts. As numbers, a text on one side only is not comparable, and so is a unit on one side only: `{fill#f1=930: width}` against `width`.
- **Codes** are compared as texts: the values of a list, a text with a superscript and a text of `empty`.
- **Empty values** count where the article offers an option that is one of the texts of `empty`; elsewhere an element without value is left out.
- **Unknown values** are left out: they have their own report. Where a value of the model cannot be read, or an element is undecided, an option or a value with `=` is not said to be lacking in the model.
- The comparison is **not made** where every value is unreadable or unknown, which `not-readable` or `unknown-value` says. A pair as a whole is not comparable where the property does not apply, no value is left to compare, the operator is unknown, the definition in the article cannot be read, or the id stands twice in the article with different answers.
- **A value that cannot be compared**, such as a text beside a number, a number in another unit or a text that differs under `<=` or `>=`, does not hide the others. Each different value of the model is first compared on its own. Those that cannot be are reported as `not-comparable` with their elements, one report for each reason. The others are compared as usual, and an option or a value with `=` is then not said to be lacking in the model. Where the value of the article is no number and no value of the model can be compared with it, the pair as a whole is not comparable, with the reason of the first value.

### 10.2 The reports

A report is data: a program words it. It is no error in a text.

| Kind | When | Gathered by | Fields |
|---|---|---|---|
| `element-without-article` | no link reaches the element, supplements aside (chapter 8, rule 9) | kind and Element ID; zones by kind | `elementKind`, `id`, `elements` |
| `layer-without-article` | a layer of an element linked by layer only that no link takes, supplements aside (chapter 8, rule 10) | material | `material`, `elements` |
| `article-without-element` | no element reaches the article, and it needs one (chapter 7) | article | `article` |
| `unknown-value` | a value that the list of a property lacks, where a link could use it: in a condition when no other condition is no, and in `split` or `check` on an element that the link reaches | property and value | `property`, `value`, `elements` |
| `no-value` | a link asks for a value that is empty (chapter 8, rule 8) | property, kind and Element ID | `property`, `elementKind`, `id`, `elements` |
| `not-readable` | a link or limit is undecided, or `split` or `check` cannot be read on an element | property and link or limit | `property`, `link` or `limit`, `elements` |
| `rule-without-elements` | no element reaches a link that takes part, and nothing is undecided for it | link | `link` |
| `values-differ` | article and model hold different values for a `check` | article, id and property | `article`, `construct`, `property`, `inArticle`, `inModel`, `elements` |
| `several-values` | a `check` property that is not in `split` holds more than one value within one link, no value counting as one. Not where the values all satisfy the `<=` or `>=` of the article | link and property | `link`, `article`, `construct`, `property`, `inModel`, `elements` |
| `counted-twice` | one article gets a zone and an element that is no zone on the same storey of one model, or where neither has a storey that can be read | article, model and storey | `article`, `model`, `storey`, `elements` |
| `decision-open` | the article has no answer yet; the values of the model are a proposal | article, id and property | `article`, `construct`, `property`, `inModel`, `elements` |
| `not-comparable` | the two sides, or some values of the model, cannot be compared | article, id, property and reason | `article`, `construct`, `property`, `reason`, `elements` |

The reports stand in this order, and within a kind in the order of the outline, of the file and of the list. Each has the field `kind`, and those of its row. `id` is left out for zones and where there is no Element ID, `material`, `model` and `storey` where there is none.

- `limit`: the place of the limit in the file, counted from 0.
- `construct`: the id in the article.
- `elements`: each element as `guid`, with `model` when the file has several models. In `values-differ`, those that hold a value of `inModel`, or all that were compared when that is empty. In `not-comparable`, those with a value that cannot be compared, or all where the pair as a whole cannot.
- `inArticle`: what the article selects, or its value with `=`, that no element has; nothing when a value cannot be read. With `<=` or `>=`, the limit with its sign, also then.
- `inModel`: in `values-differ`, the values of the model that do not agree. In `several-values`, all its values, `''` for none. In `decision-open`, the values that the list of the property knows, an empty one only as the option that says "no value".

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
- A material left out or `null` is empty; a thickness left out or `null` cannot be read.
- `width`, `height` and `thickness` are numbers in mm or `null`. `renovation` is exactly `new`, `existing`, `demolish`, `""` or `null`.
- `model` and `kind` are read from the element, not from `values`.
- A name that the file does not declare may hold anything, and a key that this text does not name is passed over.
- A list that breaks one of these rules is refused, with the place, and the `guid` and `model` of the element once the `guid` is read.

The format of the list does not carry quantities: a later version adds them.

## 12. Codes

| Code | Level | Given for | What follows |
|---|---|---|---|
| `E-ELEM` | error | the file is not well formed: a wrong kind of value, a key given twice, an unknown property, a spelling under two values, a condition that could never match, a group with supplements and other links | the file is not read |
| `E-ELEM-FORMAT` | error | no `spec_format`, or another major version | the file is not read |
| `W-ELEM-KEY` | warning | a key that the format does not name, at the top level or in a model, a limit, a link or an entry of `without_model` | the key is passed over; the file is read |
| `E-ELEM-ARTICLE` | error | a link names an article that is not in the project, once for each link and article | the rest is read and compared |
| `E-ELEM-CHECK` | error | `check` names an id that the article has no choice, fill or property with; a construct without its closing brace is none | that pair is not compared. A definition that is there and cannot be read gives `not-comparable` instead |

The messages name the place in the file, with the key of the link where it is in one, and a refusal its line where that can be told. None of these codes makes an article or a project less than *ready*. In a mother specification they are given as in a project.

## 13. What a mother specification holds

A mother specification is a folder from which an office copies articles into new projects. Its `_elements.yaml` is the same file, with general links by kind, SfB class and property, and without `models`:

- `properties` and `limits`, common to all libraries, with the spellings of the office's country;
- `defaults` and `without_model`;
- `links` per library. A mother may hold links for several libraries side by side: a project takes only the links of the articles that it has, and a group counts over those.

A library package holds no such file.

When an article is copied into a project, its rules come along:

- A program takes the nearest `_elements.yaml` from the folder of the article upwards, so one file may lie above several libraries.
- The links that name the article come along, each as a whole, also when it names other articles; `E-ELEM-ARTICLE` then tells of those that the project lacks.
- A project without `_elements.yaml` gets one, as the mother has it, without `models` and with these links only.
- A project that has the file gets these links, and the properties that their `elements`, `split` and `check` name. Its `limits`, `defaults` and `without_model` are not touched.
- What the project already has under the same key stays as it is. A program says so where the mother says otherwise.
- A link goes before the first link of the project that the mother has later; else behind the last one that the mother has earlier; else at the end. Properties follow the same rule. So the order of copying makes no difference to the links of the mother, whose order counts in a group, and the links that the project added stay where they are.
- Links and properties are taken over as they are written, with their comments: the one right above, and those below that are indented deeper. A comment between blank lines is a heading, and stays behind.

A program that cannot add to the file without rewriting it, as where the links stand in `[…]`, leaves it as it is and says so.
