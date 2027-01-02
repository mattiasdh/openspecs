# OpenSpecs 1.0

Open Construction Specifications format: a Markdown format for the clauses of building specifications.

By Mattias D'Hooghe. Version 1.0, beta of 30 December 2026. Licence: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), see section 16.

This text is a beta, published with release 0.2.0 of OpenSpecs. Files carry the version number of the stable format to come, `1.0`. Until that is published, a rule may still change under the same number; every change is listed in the changelog.

## 1. What it is, and why

A building specification describes, clause by clause, what a contractor must supply and how the work is done. Most clauses start from a published model text. The model leaves decisions open: a list of materials to choose from, a thickness to fill in, a paragraph that applies only to flat roofs. Each project takes those decisions, and a later edition of the model may change the text around them.

In a word processor the decisions disappear as soon as they are taken. The options that were not chosen are deleted, and nobody can see afterwards what came from the model and what the project changed.

OpenSpecs keeps them. One file holds one clause in one language. It is a Markdown file that any text editor opens. A small notation marks the open decisions in the sentences where they belong:

```markdown
The insulation is of {choice#c1: o1=mineral wool | o2=wood fibre}, at least {fill#f1: thickness | unit=mm} thick.
```

A project records its answer in the same place, and the other options stay in the file:

```markdown
The insulation is of {choice#c1 sel=o2: o1=mineral wool | o2=wood fibre}, at least {fill#f1=160: thickness | unit=mm} thick.
```

```text project
The insulation is of wood fibre, at least 160 mm thick.
```

Three principles explain the rest of this text.

1. **An article is Markdown as Obsidian users write it.** Any note can be read without error, is kept character for character, and is never damaged. What OpenSpecs adds stays legible where no program knows it.
2. **Two questions have two checks.** *Readable* asks whether the notation of a file is well formed. *Ready* asks whether the clause is complete for a tender, by the rules of an office or a country. An ordinary note is always readable and seldom ready.
3. **Nothing is lost in silence.** What cannot be printed is kept in the file and reported.

### Words used here

| Word | Meaning |
|---|---|
| article | one file: one clause in one language |
| base, library | a published model text, as a folder of articles |
| project | a folder of articles copied from a base, or written for the project, with the decisions taken |
| rubric | a part of an article under a heading, such as materials or execution |
| block | a paragraph, list item, table, figure or other unit of text |
| construct | one piece of clause notation, from `{` to `}` |
| profile | the names and rules that an office or a country adds |

A whole article, small but complete:

```markdown
---
spec_format: "1.0"
id: demo:4711
scheme: DEMO
edition: "2026"
code: "32.10"
title: Pitched roof insulation
lang: en
main_lang: en
---

## Description {#scope}

Insulation between and under the rafters.

## Materials {#materials}

- {prop#p1: Thermal conductivity | op=<= | value=0.040 | unit=W/(m.K)}
- {choice#c1: o1=mineral wool | o2=wood fibre}

## Measurement {#measure}

- {measure#m1: Net area insulated | unit=m2 | nature=QF}
```

```text base
Description
Insulation between and under the rafters.
Materials
Thermal conductivity ≤ 0,040 W/(m.K)
mineral wool / wood fibre
Measurement
Unit: m²
Method: Net area insulated
Contract type: FH
```

## 2. Conformance

In this text, *must* states a requirement and *may* a freedom. A program can conform as a reader, a writer or a printing program, or as more than one.

**A reader**

- must read every UTF-8 text whose front matter and notation are well formed, and put every line in a block (section 4);
- must report a readable error at its line, and must not guess what was meant;
- must keep what it does not know: other front matter keys, other fields of a construct, other callout kinds;
- must read in a time that grows in proportion to the length of the text. The reference is that 1 MB of any repeated character or opening sign is read in less than 5 seconds.

**A writer**

- must write an article that was not edited exactly as it was read (for line ends see section 14);
- must leave the characters of a block alone when another block is edited, unless that block would otherwise change its meaning;
- must write an edited article so that reading it gives the same blocks as the model that was written;
- must write new blocks in the canonical form of section 4.8.

**A printing program**

- must print what this text says prints, and must report as a *gap* each thing that it keeps but cannot print (section 12);
- must never print a comment;
- must refuse an article that holds a review mark still to be decided.

The shared test cases of the reference implementations (readings, edits, printed text, checks) follow this text. Where a program and a case disagree, this text decides.

## 3. Front matter

An article may start with a block of YAML between two lines of three hyphens. The first must be the first line of the file. Obsidian shows it as the properties of the note.

- It has one level. A value is a text, `true` or `false`, or a list of texts. No other value is given a type: `32.10` stays the text 32.10, and `yes` is the text yes. An empty value is the empty text. A writer puts quotes around a text that YAML would read as another type, such as a number: Obsidian rewrites an unquoted `32.10` as `32.1` when someone edits any property.
- A key that OpenSpecs does not know is kept as written, in its place.
- A nested value (a mapping, or a list that holds a list or a mapping) is kept as written and gives the warning `W-FRONT-NESTED`. It is not read: the key counts as holding no text, and *ready* asks for text where the format names the key (`E-FRONT`).
- A key given twice, or text that looks like a mapping and is no valid YAML, is the error `E-PARSE`.
- A first block between hyphens that holds no mapping is ordinary Markdown: a rule, and text.

The keys of the format, in the order in which a writer puts new ones:

| Key | Meaning |
|---|---|
| `spec_format` | version of this format, always in quotes: `"1.0"` |
| `id` | identifier that never changes, the same in every language file of the article |
| `scheme`, `edition` | the published model and its edition |
| `code`, `parent` | code of the clause, and of the clause above it |
| `title` | title, in the language of the file |
| `kind` | `article`, or `general` for text that applies to a whole chapter |
| `lang`, `main_lang` | language of the file, and of the original |
| `classifications` | list of `"system: code"`, for example `"SfB: (21)"`; see section 3.1 |
| `translates_lang`, `translates_version` | in a translation: the language of the file it translates, and the version of that file at the time of translation: the first 12 hexadecimal digits, in lower case, of the SHA-256 of its bytes, line ends included |
| `project`, `project_lot` | in a project: its code, and the lot where the article stands |
| `project_number`, `project_number_manual`, `project_status` | number of the article in the project, whether it was set by hand (`true`), state of the text |
| `base_scheme`, `base_edition`, `base_code`, `base_id`, `base_commit`, `base_version` | in a project: the base article that was copied, and the revision it was copied from |
| `source_…` | where an import took the text from; the importer chooses the rest of the name |

A minor version of the format (`"1.1"`) is read as 1.0. Another major version is the error `E-FORMAT`, and nothing else of the file is then judged. A file without `spec_format` is readable, since every note is, but not ready.

### 3.1 Element codes

`classifications` holds any number of codes, of one system or of several, and one code may stand on any number of articles. The relation between building elements and articles is therefore many to many. Each entry is one text between quotes: without them YAML reads a mapping, a nested value (`W-FRONT-NESTED`), which *ready* refuses (`E-FRONT`).

```yaml
classifications:
  - "SfB: (21)"
  - "SfB: (27)"
```

| Line | What it says |
|---|---|
| `SfB: (21)` | the article applies to element (21) of SfB, the external walls |
| `SfB: (27)` | it also applies to element (27), the roofs |

`SfB` is the [joint classification for the Netherlands and Belgium](https://ketenstandaard.nl/sfb-facts/geschiedenis-en-beheer-van-de-sfb-standaard/) developed by Ketenstandaard, Buildwise and digiGO, earlier known as NLBE-SfB. Its version 1.0 is upcoming; the codes follow that version once it is published.

The system of a code is one that the profile or the `_scheme.yaml` declares under `classification_systems`; another gives `E-CLASS`.

Which model elements an article describes is no matter for its front matter: see the optional extension [ElementSpecs](elementspecs.md).

A program that collects the articles with one code gets the articles of that element. The codes do not record the order and thickness of layers, which stay in the model or the drawing. Quantities stay with the measurement of the article: a code adds none.

## 4. Blocks

The text below the front matter is read as [CommonMark 0.31.2](https://spec.commonmark.org/0.31.2/) and [GitHub Flavored Markdown 0.29](https://github.github.com/gfm/), with callouts, comments, embeds and block ids as Obsidian writes them. The sections below give what OpenSpecs adds or settles.

### 4.1 Rubrics

A heading of level 2 or 3 opens a rubric. Its key stands at the end of the line, and stays the same when the title changes or is translated:

```markdown
## Materials {#materials}

### Finishes {#materials.finish}
```

- Grammar: `{#` key, then any number of classes, each a blank and `.name`, then `}`. A key starts with a letter and holds letters, digits, `_` and `-`; its parts are separated by a dot.
- The class `.noprint` keeps the rubric, with its text, out of print.
- A malformed attribute (`{key}`, `{#1x}`) is a part of the title.
- A rubric without key is readable. It is not ready unless the profile allows it.
- Text before the first rubric belongs to a rubric without key or title.
- The title holds no construct: that is a readable error, `E-RUBRIC`.
- Headings of level 1, 4, 5 and 6 are blocks of text. So is every heading in a quote or callout, and a heading without key in a variant or optional part.
- A heading underlined with `===` or `---` has level 1 or 2 and follows the same rules.

### 4.2 The kinds of blocks

| Kind | Written | Printed |
|---|---|---|
| paragraph | any other text | paragraph |
| item | `- `, `* `, `+ `, `1. ` or `1) ` before the text | list item |
| table | a header row and a delimiter row, or lines that start with a vertical bar | table |
| figure | one image alone on its line: `![Section](media/roof.png)`, `![[roof.png\|300]]` | image with its caption |
| heading | a heading that opens no rubric | heading |
| code | between lines of three or more backticks or tildes, or indented by four blanks | in a fixed-width letter; `mermaid`, `dataview`, `dataviewjs` and `query` are gaps |
| rule | three or more `-`, `*` or `_` alone on a line | a line |
| formula | between two `$$` | gap |
| HTML | a line that opens an HTML block in CommonMark | gap |
| comment | from `%%` to `%%`, or from `<!--` to `-->` | never, and no gap |
| embed | `![[note]]` alone on its line | gap |
| footnote | `[^1]: text` | where it stands, with its label raised |
| link definition | `[label]: address "title"` | never; gives its address to `[text][label]` |

Where this differs from CommonMark:

- A line that starts with a vertical bar is a table row, with or without a delimiter row.
- An image or embed alone on its line is a block of its own, also directly under a paragraph.
- A comment stands above the block structure: until it is closed, every line belongs to it. What follows its closing sign on the same line is a new paragraph. A comment that is never closed hides the rest of the article and gives the warning `W-COMMENT` at the line where it opens.
- Quotes and items stand in each other up to 100 deep. A sign beyond that is text.

### 4.3 Lists

Items may be nested, numbered and mixed, as in CommonMark. An item prints the number that Markdown shows: the first number of the list, then one more for each item. `- [ ]` and `- [x]` make a task.

```markdown
## Execution {#execution}

3. Clean the deck.
3. Lay the vapour barrier:
    - seams lapped by 100 mm
    - edges turned up
```

```text base
Execution
3. Clean the deck.
4. Lay the vapour barrier:
seams lapped by 100 mm
edges turned up
```

To print another number, escape its sign: `7\. text` is a paragraph that starts with 7.

### 4.4 Quotes and callouts

Lines that start with `>` are a quote. With `[!kind]` on its first line, the quote is a callout: a framed text with a title.

```markdown
## Execution {#execution}

> [!warning] Hot work
> No open flame within 1 m of the façade.
>
> - nor under the eaves
```

```text base
Execution
Hot work
No open flame within 1 m of the façade.
nor under the eaves
```

- The kind is kept as written and compared in lower case. A sign `+` or `-` directly after the bracket tells whether Obsidian shows the callout open or folded.
- Quotes and callouts may nest and may hold any block, except variants and optional parts.
- A callout without title prints the label that the profile has for its kind, else the kind itself. `W-CALLOUT-KIND` reports a kind without label.
- Constructs, review marks and block ids do not work in a title: `E-CALLOUT`.

### 4.5 Ids

**Constructs, variants, optional parts and measurements** always have an id: the word after `#` in `{choice#c1: …}` or `:::variant#v1`. A selection, a `when` or another program names them by it. In a library a new one counts on from the highest number with its letter; what a project adds has a `p` before it, so that it is never taken for something of its base:

| | Variant | Optional part | Choice | Fill | Property | Measurement |
|---|---|---|---|---|---|---|
| in a library article | `v1` | `x1` | `c1` | `f1` | `p1` | `m1` |
| in a project article (front matter `project`) | `pv1` | `px1` | `pc1` | `pf1` | `pp1` | `pm1` |

**Blocks** need no id. One is written in two cases: a link points to the block (section 5.3), or the article has a translation, whose blocks then have the same ids. It is `^` followed by letters, digits and hyphens.

- A paragraph, item, figure or heading holds it at the end of its last line, after a blank: `Text. ^b12`.
- A table, code, formula, HTML block, embed, quote or callout has it on a line of its own, after a blank line. Directly under the block is read too.

```markdown
## Materials {#materials}

| Layer | Thickness |
|---|---|
| Wood fibre | 160 mm |

^b1
```

A new block id is `b` and the number after the highest one, in a project `p` and a number. A program or an author may leave out all others: a comparison finds a block without id by its rubric and its text.

An id is unique in the article (`E-BLOCKID-DUP`), and one that the article or its base has used is not given again. Ids that stand in an article stay as they are. Text of a project that goes into a library article gets ids of a library there, and the project keeps its own.

A profile may ask for a form of block id: the reference profile wants one of the two above, or `m` or `pm` and a number, as the block of a measurement may have. Text that would be read as an id by accident needs a backslash: `10 \^3`.

### 4.6 Variants

A group of variants holds several texts of which the project takes one:

```markdown
## Materials {#materials}

:::variant#v1 label="Mineral wool" default

Rolls or slabs, clamped between the rafters.

:::

:::variant#v2 label="Wood fibre" sel

Slabs with tongue and groove, laid over the rafters.

:::
```

```text project
Materials
Slabs with tongue and groove, laid over the rafters.
```

```text base
Materials
Mineral wool: Rolls or slabs, clamped between the rafters.
Wood fibre: Slabs with tongue and groove, laid over the rafters.
```

- Variants that follow each other form one group. A comment, a rule or a link definition between two of them does not part them.
- `label` is the name that is shown and that prints in a base. `default` is what the base proposes. `sel` is what the project takes. A variant that a project adds has `+` after its id: `:::variant#v3+ label="Cork"`.
- In a project the selected variant prints. Without selection the default prints. Without either, a visible remark prints in its place.

### 4.7 Optional parts

```markdown
## Execution {#execution}

:::optional#x1 keep

The seams are taped on the inside.

:::

:::optional#x2 drop

A mock-up of 1 m² is made on site.

:::
```

```text project
Execution
The seams are taped on the inside.
```

`keep` and `drop` are the two answers. Until one is given, the part prints and counts as an open decision.

A variant or optional part opens at the start of a line outside every list, quote and other part, and closes at a line that holds only `:::`. A line that starts with `:::variant#` or `:::optional#` and is malformed, nested or never closed is the error `E-PARSE`. Any other line that starts with `:::` is ordinary text and gives the warning `W-DIV`.

### 4.8 What a writer puts in the file

- An edited block keeps its own marker, indentation and quote signs.
- A new block is written in canonical form: `- ` for a bullet, `1. ` for a number, four blanks for each level of a list, one blank line between blocks and none between the items of a list.
- Text that would be read as something else in its new place gets a backslash before the character that causes it. A paragraph that says only `---` is written `\---`.
- A code block, comment, formula or HTML block that an edit left without closing sign is written with it.

## 5. Text

### 5.1 Order of reading

A program reads the text of a block in this order: backslash escapes, code spans, comments, constructs, review marks, links and images, then emphasis and the rest. So a construct in a code span is text, and so is one in a comment.

### 5.2 Emphasis, links and the rest

| Written | Prints |
|---|---|
| `*italic*`, `_italic_` | italic, italic |
| `**bold**`, `__bold__` | bold, bold |
| `~~struck~~` | struck |
| `==highlight==` | highlight |
| `` `code` `` | code |
| `one ~ two`, `~x~` | one ~ two, ~x~ |
| `B<sub>fl</sub>-s1`, `10<sup>3</sup>` | Bfl-s1, 103 |
| `[the site](https://example.org)` | the site |
| `[[note\|its text]]`, `[[note]]` | its text, note |
| `a%%hidden%%b` | ab |
| `&lt; 5&nbsp;mm`, `< 5 mm` | < 5 mm, < 5 mm |
| `<u>under</u>`, `<b>bold</b>` | under, bold |
| `{free braces}` | {free braces} |
| `\*literal\*` | \*literal\* |

The table gives the text without its style.

- Emphasis follows the rules of CommonMark.
- **A highlight prints highlighted**, in every place where text stands, the title of a rubric or callout included. The reference implementation prints it yellow in a Word file; an output without styles gives the text without its signs. The review mark `{==text==}` is no highlight but a remark that waits for a decision (section 8).
- **Subscript and superscript** are written `<sub>` and `<sup>`, in capitals or not. They may hold blanks and emphasis, and no construct. A tag that is not closed, or that crosses another, prints as typed and is the error `E-SCRIPT`. A single `~x~` or `^x^` is text, and *ready* asks about it (`W-SCRIPT-OLD`), since it is a script in other dialects of Markdown.
- **Other HTML in a line.** `<br>` breaks the line. The tags `u`, `b`, `i`, `em`, `strong`, `mark`, `s`, `del`, `kbd` and `span` are left out and their text prints, bold or italic where the tag says so. Any other tag prints as typed and is a gap.
- **Formulas** between single `$` print as typed and are a gap. So are an embed and an image within a line.
- **Line breaks.** Two blanks or a backslash at the end of a line break it. A printing program may also keep the other line ends of a paragraph as breaks; the reference implementations do.

### 5.3 Links to clauses

`[[DEMO 32.10]]` names a clause by its scheme and code. `[[DEMO 32.10#^b2]]` names one of its blocks, and `[[DEMO 32.10#^b2|the roof]]` prints another text. The brackets are those of Obsidian; the target is not a file name. A link without `#` before the `^` is read and gives `W-LINK`.

### 5.4 Escapes

In ordinary text a backslash makes the next punctuation character literal, as in CommonMark. Braces need one only where they would open notation: `\{choice#`.

## 6. Constructs

### 6.1 Grammar

A construct opens with `{choice#`, `{fill#`, `{prop#`, `{ref#` or `{measure#`. Any other brace is text. Once open, a construct must be well formed, or the file has the error `E-PARSE`.

```ebnf
construct = choice | fill | prop | prop-again | ref | measure ;

choice     = "{choice#" id { " multi" | " sel=" ids } ": " option { sep option } "}" ;
fill       = "{fill#" id [ "=" value ] ": " text { sep field } "}" ;
prop       = "{prop#" id [ "=" value ] [ " sel=" ids ] ": " text
             { sep ( field | option | "fill" ) } "}" ;
prop-again = "{prop#" id "}" ;
ref        = "{ref#" id "}" ;
measure    = "{measure#" id [ " sel" ] ": " [ text ]
             { sep ( field | "when=" ids | "default" ) } "}" ;

option = "o" digits [ "+" ] "=" [ text ] [ "*" ] ;
field  = name "=" [ text ] ;
name   = ( letter | "_" ) { letter | digit | "_" | "-" } ;
ids    = [ id { "," id } ] ;
id     = one or more characters, none of them a blank or one of  = : { } | # \ ;
sep    = " | " ;
text   = characters, where \ { } | and a final * of an option are escaped ;
value  = as text, where : and = are escaped too ;
```

- `multi` and `sel` stand in a choice at most once each, in either order. An id in a list of `ids` holds no comma.
- A field named `o` and digits is an option. Each field of a measurement stands at most once. `sel=` with nothing after it means that nothing is selected.
- A measurement without method has its first field directly after the colon: `{measure#m1: | unit=st}`. Only a measurement may be written so; a fill says what it asks.
- Inside a construct a backslash is an escape before `\`, `|`, `{`, `}`, `*`, `:` and `=`. Before any other character it is a backslash.
- A construct holds no other construct. It may stand inside a review mark.
- The text of a construct is not Markdown. `<sub>`, `<sup>` and `\<` work in it; a star prints as a star.
- Identifiers are free. A choice is usually named `c1`, a fill `f1`, a property `p1`, a measurement `m1`.

**In a table**, a vertical bar ends a cell, as in GitHub Flavored Markdown. The separator is written ` \| ` there, and a literal bar inside a construct `\\\|`.

```markdown
## Materials {#materials}

| Layer | Material |
|---|---|
| Insulation | {choice#c1: o1=cork \| o2=wood fibre} |

^b1
```

```text base
Materials
Layer | Material
Insulation | cork / wood fibre
```

These are malformed:

| Written | Result |
|---|---|
| `{choice#c1}` | E-PARSE |
| `{choice#c1: cork}` | E-PARSE |
| `{fill#f1: thickness` | E-PARSE |
| `{fill#f1: thickness \| mm}` | E-PARSE |
| `{measure#m1: area \| unit=m2 \| unit=m3}` | E-PARSE |
| `{choice#c1: o1={fill#f1: x}}` | E-PARSE |

### 6.2 Choice

`{choice#c1 sel=o3: o1=cork* | o2=wood fibre | o3+=sheep's wool}`

A star at the end of an option marks the default that the base proposes. `sel` holds the answer of the project, one or more options. `+` marks an option that the project added. `multi` says that several answers are expected, and allows several defaults.

A base prints all options, the default marked. A project prints the selected ones, else the default, else an ellipsis.

### 6.3 Fill

`{fill#f1=160: thickness | unit=mm}`

The text after the colon tells what is asked. The value stands after the id. `type` may be `number`, `text` or `date`. An empty fill prints an ellipsis and its unit.

### 6.4 Property

A property is a requirement with a name, so that a program can collect it.

| Written | Prints |
|---|---|
| `{prop#p1: Density \| op=>= \| value=140 \| unit=kg/m³}` | Density ≥ 140 kg/m³ |
| `{prop#p2: Reaction to fire \| std=EN 13501-1 \| o1=A1 \| o2=B-s1,d0}` | Reaction to fire A1 / B-s1,d0 (EN 13501-1) |
| `{prop#p3: Thickness \| unit=mm \| fill}` | Thickness … mm |

- It has one of three forms: a fixed `value`, options as in a choice, or `fill` for a value to give, written after the id as in a fill.
- `op` is `=`, `<=` or `>=`. `std` names the standard. `bsdd` and `ifc` may hold the address of a bSDD property and the name of an IFC property. Other fields are kept.
- `{prop#p1}` alone repeats a property that is defined elsewhere in the article.

### 6.5 Reference

`{ref#EN-13171}` names a standard or document by a key of `_references.yaml`, the list beside the articles. It prints the code found there, else the key.

### 6.6 Numbers

A number in a construct is written as French and Dutch write it: with a comma as decimal sign, and with its thousands parted by a dot or a blank, or not at all: `1000`, `1.000` and `1 000` are a thousand. A point is a decimal sign too. It is read as follows:

- A comma is a decimal sign.
- A dot or a blank before exactly three digits parts thousands when everything before it is the start of such a number: a first group of one to three digits that does not begin with `0`, then any number of groups of three. So `1.000`, `1 000` and `1.234.567`.
- Any other dot is a decimal sign: `2.5`, `1.25`, `0.035`, `00.035`, `1234.567`.
- A blank may also be a no-break or thin one, or `&nbsp;`. It parts no thousands when a letter leads the first group (`EI1 120` holds 1 and 120) or when that group stands behind a point or comma (`2,5 000`).
- Blanks are read before dots: `1 000,5` is 1000,5, and `1 234.567` is 1234,567.
- A number has at most one decimal sign. With two or more, a text is no number: `1.5.000`, `1,5.000`, `1234.567.890`.

A program that writes a number uses a decimal comma or point and does not part thousands: `0,25`, `1000`. Before exactly three decimals it uses the comma, as in `1,125`, since `1.125` is a thousand and more.

The reference implementations print a value of a fill or property with `unit` or `type=number` that is wholly such a number, with an optional `-` before it, in the Belgian way: `1000` prints 1.000, `1000,5` prints 1.000,5 and `0.25` prints 0,25. Blanks around the value are trimmed and zeros before the whole part are dropped: `007` prints 7 and `00.035` prints 0,035. Decimals stay as written, and are left out where all are zero. Every other value prints as typed.

This rule is for the values in an article; a text from a model or a quantity file follows the program that writes it.

## 7. Measurements

A measurement says how the work is counted for payment. It stands in the rubric with key `measure`, usually as a list item:

`{measure#m1: Net area insulated | unit=m2 | nature=QF}`

| Part | Meaning |
|---|---|
| text after the colon | the method: what is counted, and how. It may be empty |
| `unit` | key of a unit in the profile. Only the nature `PM` (for the record: listed, not measured) may go without |
| `nature` | key of a contract type in the profile, such as a fixed quantity |
| `when` | the variants or options that this measurement goes with |
| `default` | the one proposed when several apply |
| `sel` | in a project: the one in use |

**The measurement in use.** A project counts by one measurement. It is the first of these that exists:

1. the one with `sel`;
2. among those whose `when` holds something selected, the default, else the only one;
3. among those without `when`, the default, else the first;
4. the first of all.

*Selected* means `sel`, or the default of a group in which nothing is selected, since that is what prints. A measurement in a variant or optional part that does not print does not count. When step 2 leads to several measurements with a different `when`, or to several with the same `when` and no default, none is in use: this is the error `E-MEASURE` in a project, and a quantity is never dropped in silence.

```markdown
## Materials {#materials}

{choice#c1 sel=o2: o1=blown wool | o2=slabs}

## Measurement {#measure}

- {measure#m1: Volume in place | unit=m3 | nature=QF | when=o1}
- {measure#m2: Net area | unit=m2 | nature=QF | when=o2}
```

```text project
Materials
slabs
Measurement
Unit: m²
Method: Net area
Contract type: FH
```

**One source.** Unit, method and nature stand in the measurement and nowhere else in the article. A program prints them from there, a line each, behind the labels of the profile (`measure_labels`). A part that is missing is left out; what is not measured (`PM`) prints a dash for its unit:

| Language | Printed |
|---|---|
| French | `Unité de mesure : m²`, `Code de mesurage : Surface nette`, `Nature du marché : QF` |
| Dutch | `Meeteenheid: m²`, `Meetcode: Netto oppervlakte`, `Aard van de overeenkomst: FH` |
| English | `Unit: m²`, `Method: Net area`, `Contract type: FH` |

A base prints every measurement, and says which is the default at the end of its first line; a project prints the one in use. In a method, `<br>` is a line break.

**Text beside the data.** Sentences that no measurement can hold, such as a remark or a rule for all alternatives, are ordinary text of the rubric. When such text names another unit or nature than the measurement in use has, a project gets the error `E-MEASURE-TEXT`, with the article, the printed value and the value in the data. The check compares only words that it knows for certain, and stays silent when a choice is open or the text leaves a doubt: no error is no proof.

**Not settled.** A published text may leave open which unit, method and nature go together. The library then keeps that text and has no measurement: nobody guesses. In a project this is `E-MEASURE`, until a person writes the measurement in the place of the text.

**Quantities** stand outside the article, in CSV files. A line names the article by `id` and the measurement by its id, in the column `measure`.

**A lump sum** is a global price, counted in the currency: `{measure#m1: | unit=EUR | nature=PG}` in the reference profile. It needs no line in the quantity file: without one its quantity is 1. A line for it wins, and is checked like any other. Any other measurement without a line, also a fixed quantity (`QF`) in the currency, has no quantity, and a program must say so.

`E-MEASURE` also reports a measurement outside its rubric, an id given twice, two with `sel`, two defaults with the same `when`, and a `when` that names nothing. The language files of an article must hold the same measurements, with the same units and natures, and lead to the same one.

## 8. Review marks

A review mark is a change or remark that waits for a decision. The marks are those of [CriticMarkup](https://github.com/CriticMarkup/CriticMarkup-toolkit), with the author and date of the [Track Changes](https://github.com/philphilphil/obsidian-track-changes) plugin for Obsidian, read as its version 2.4.0 reads them.

| Mark | Written | Accepted | Rejected |
|---|---|---|---|
| insertion | `{++new++}` | new | |
| deletion | `{--old--}` | | old |
| substitution | `{~~old~>new~~}` | new | old |
| comment | `{>>why<<}` | | |
| highlight | `{==text==}` | text | text |
| text by an AI | `{=+text+=}` | text | |

- **Prefix.** `{author="Ann" date="2026-12-24"++new++}`. Pairs of a key and a value in double quotes stand between the brace and the sign. A value holds no `"`, no brace and no line end. Keys are read in capitals or not; blanks between pairs and before the sign are allowed. A writer uses lower case, one blank between pairs and none before the sign. Of a key given twice the first counts.
- **Reason.** A comment behind a mark, with only blanks between them on the line, is the reason for that mark and goes with it.
- **Extent.** A mark ends at the first closing sign of its kind that no code protects, also in a later paragraph. A mark inside a mark is a part of its text. A backslash before the brace or the sign makes it literal.
- **Not marks.** Marks in code and in comments are text.
- **After a decision.** A paragraph, item or heading left without text goes, with its id. One of which text remains keeps its id.
- An opening sign without closing sign is the readable error `E-CRITIC`. A mark that is still open is the warning `W-CRITIC` of *ready*, and stops printing.

The plugin gives no decision on `{=+text+=}`: there it only colours the text. OpenSpecs counts it as a mark to review.

## 9. The two checks

**Readable** covers the notation: `E-PARSE`, `E-CRITIC`, `E-FORMAT`, notation in a rubric title, and the warnings `W-DIV`, `W-COMMENT` and `W-FRONT-NESTED`. No profile can change the level of its errors.

**Ready** includes *readable* and adds the rules of a profile. A file with a readable error gets no other code, since its content is not known.

| Subject | Codes |
|---|---|
| Front matter: required keys, names that look misspelled, classification systems | `E-FRONT`, `W-FRONT-TYPO`, `E-CLASS` |
| Rubrics: without key, or with a key that the profile does not know | `E-RUBRIC` |
| Block ids: twice, of another form | `E-BLOCKID-DUP`, `W-BLOCKID-FORM` |
| Constructs: a selection that is no option, too many defaults, an unknown property or reference | `E-SEL`, `E-DEFAULT`, `E-PROPREF`, `E-REF` |
| Measurements | `E-MEASURE`, `E-MEASURE-LANG`, `E-UNIT`, `E-NATURE` |
| Text: links, scripts, callouts | `W-LINK`, `E-SCRIPT`, `W-SCRIPT-OLD`, `E-CALLOUT`, `W-CALLOUT`, `W-CALLOUT-KIND` |
| Text that contradicts the measurement in use, in a project | `E-MEASURE-TEXT` |
| Marks to review | `W-CRITIC` |
| Translations: other ids than the original, other answers, out of date | `E-TRANSL-IDS`, `W-ANSWER-LANG`, `W-TRANSL-STALE` |
| Language files that disagree on a number set by hand (`project_number_manual`) | `W-MANUAL` |
| A file in the folder of a lot whose name is not `<name>.<lang>.md`, such as a copy that a shared folder makes of a conflict; not a README, nor a name that starts with `_` or `.` | `W-ARTICLE-FILE` |
| Decisions still open in a project | `W-OPEN` |
| Several measurements in an article of a project of which nothing says which is in use, so that the first is | `W-MEASURE-OPEN` |
| The outline of a project: its form, more than 8 levels, its version, a measurement at level 1 | `E-PROJECT`, `E-PROJECT-DEPTH`, `E-PROJECT-FORMAT`, `E-PROJECT-LEVEL1` |

`W-OPEN` is given once for each article of a project, with the number of open decisions and all of their ids: a choice, property or fill without answer, a group of variants without `sel`, an optional part without `keep` or `drop`, several measurements of which none is selected or follows from a selection. A default is a proposal and not a decision. An article is in a project when its front matter has `project`.

The codes of the outline (section 11.2) and `W-MEASURE-OPEN` concern the project as a whole: its bill of quantities would count by a measurement that nobody chose. A program that gets one article alone does not give them; there `W-OPEN` counts the open measurement.

## 10. Profiles

The format itself knows no Belgian, German or office rule. These stand in a profile, a YAML file. An office elsewhere writes its own:

```yaml
name: atelier-nord
main_lang: de
rubrics:
  scope:
    de: Beschreibung
  materials:
    de: Baustoffe
  measure:
    de: Aufmaß
  notes:
    de: Hinweise
    print: false
units:
  m2:
    de: m²
  st:
    de: St
unit_aliases:
  Stk: st
natures:
  EP:
    de: Einheitspreis
measure_labels:
  unit:
    de: Einheit
  method:
    de: Aufmaßregel
  nature:
    de: Vertragsart
classification_systems:
- DIN 276
required_front_matter:
- spec_format
- id
- code
- title
- lang
block_id: "[a-z]+-[0-9]+"
callouts:
  note:
    de: Hinweis
levels:
  W-LINK: "off"
```

| Key | Meaning |
|---|---|
| `name`, `extends` | its name, and a profile that it builds on: a built-in name or a file beside it |
| `main_lang` | language of the original texts |
| `rubrics` | key of each rubric, with its title per language. `print: false` keeps it out of print |
| `units`, `natures` | keys, with the code that prints per language |
| `measure_labels` | what stands before the unit, method and nature of a measurement in print |
| `unit_aliases`, `nature_aliases` | other spellings that are read as a key |
| `classification_systems` | the systems that `classifications` may name |
| `required_front_matter` | keys that an article must have to be ready |
| `block_id` | regular expression of a whole block id. Without it every form is good |
| `callouts` | labels of callout kinds per language |
| `allow_unkeyed_rubrics` | `true` when a rubric needs no key |
| `levels` | another level for a code: `error`, `warning`, `info` or `off` |

With `extends`, mappings are merged key by key and lists are joined. A key that starts with `x-` is free, for a rubric too; any other unknown key of a profile is an error, so that a misspelling does not pass unnoticed.

The reference implementation holds two profiles: `be`, for Belgian practice, and `aa`, which extends it for one office. The file `_scheme.yaml` of a library or project may add to its profile, and names it with `profile: be`.

## 11. Folders

An article can stand alone. Programs that work on many expect:

| File | Content |
|---|---|
| `_scheme.yaml` | `scheme`, `edition`, `title`, `order`, and what the library adds to its profile |
| `_references.yaml` | the documents that `{ref#…}` names: `code`, `title`, `date`, `publisher`, `link` |
| `_project.yaml` | in a project: its outline, see section 11.2 |
| `_elements.yaml` | optional, in a project or a mother specification: which article describes which model elements, see [ElementSpecs](elementspecs.md) |
| `<name>.<lang>.md` | the articles. The language files of one article share their `id` |

In a translation the ids of constructs, variants and measurements are those of the original. So are those of its blocks: they are written in both files when the translation is made. The quantity files that the reference implementation reads are outside this version of the text.

The answers of a translation are those of the original: the same options, parts and numbers. Otherwise `W-ANSWER-LANG`.

- An answer is a selected option of a choice or property, the `sel` of a variant, the `keep` or `drop` of an optional part, or the value of a fill or property. A default that is not selected is no answer, and neither is `sel=` with nothing after it, nor a value that is empty or only blanks and line breaks.
- Answers are matched by id. A given answer against none differs. Pending marks (section 8) are read as rejected. What only one file has is the matter of `E-TRANSL-IDS`, and a measurement that of `E-MEASURE-LANG`.
- Two values are compared by their numbers, in order, each read as section 6.6 says. Two values without any number are not compared, so words alone never differ.
    - A number with two separators or more that are no separators of thousands, such as a date, is read as its parts: `02.01.2027` gives 2, 1 and 2027.
    - Digits in superscript or subscript are a number of their own.
    - A `-` counts as a minus when it does not stand directly behind a digit, a letter or `+/`. A hyphen or dash at the start of a value counts too, also with one blank behind it.
    - Zeros before a whole part and after the decimals do not count.
- Not compared: signs such as ≥ and ≤, units typed in a value, and the texts of options.

`_scheme.yaml` may hold `order`: the list of the codes of the top level, the articles without a parent, in the order in which the publisher prints them. Codes that are not in the list follow, in code order. Below the top level, and without `order`, articles stand in code order: part by part, the parts being separated by dots, numbers by value, digits before letters, the shorter code first. A program that prints a library follows this order. Where two numbers have the same value, the one with fewer leading zeros comes first (`0` before `00`); letters compare by code point, so upper case comes before lower case.

```yaml
scheme: CCTB
edition: '01.13'
order:
- A
- '0'
- '1'
- '2'
- '3'
- '4'
- '5'
- '6'
- '7'
- '8'
- '9'
```

### 11.1 The `.spec` package

A library, such as one edition of a published model, can travel as one file with the extension `.spec`. It is a zip archive of the library folder that cannot be edited in place: whoever wants to change a text copies the article to a project.

Its entries stand in this order:

| Entry | Content |
|---|---|
| `mimetype` | the text `application/vnd.aa.spec+zip`, without a line end, stored without compression |
| `_manifest.json` | the list of what the package holds, UTF-8 |
| the other files | the files of the folder with their paths: `_scheme.yaml`, `_references.yaml`, `_index.csv`, the articles and their images |

The manifest is one JSON object:

```json
{
  "format": 2,
  "status": "reference",
  "title": "DEMO 2026",
  "scheme": "DEMO",
  "edition": "2026",
  "languages": ["en"],
  "order": ["32", "31"],
  "created": "2026-12-27T09:00:00Z",
  "created_by": "atelier-nord",
  "files": [
    {"path": "32/32-10.en.md", "sha256": "<64 hexadecimal digits>", "size": 812}
  ],
  "articles": [
    {"path": "32/32-10.en.md", "code": "32.10", "id": "demo:4711", "parent": "32",
     "kind": "article", "lang": "en", "title": "Pitched roof insulation"}
  ]
}
```

| Key | Meaning |
|---|---|
| `format` | version of the package, a whole number. This text defines version 2, which holds articles in format 1.x |
| `status` | `reference`: a text to copy from, not to edit |
| `title`, `scheme`, `edition`, `languages` | what the library is |
| `order` | the `order` of `_scheme.yaml`, its codes as text; left out when the library has none |
| `created`, `created_by` | when it was packed, in UTC, and by whom |
| `files` | every entry except `mimetype` and `_manifest.json`, with the SHA-256 of its bytes in lower case and its size in bytes |
| `articles` | the front matter that a program needs to show the outline without opening every article. `parent` is `null` at the top |

A program that writes a package

- must refuse an article without `id`, `code`, `title` or `spec_format`;
- must leave out locks, hidden files, symbolic links, the history of the folder and the files of an import, `_review.csv` and `_import.csv`; `_index.csv` is taken along.

A program that reads one

- must check the order of the first two entries, the text of `mimetype` and that it is stored without compression, the version, and that the entries and `files` name the same paths, each once;
- must refuse a path that is empty, starts with `/` or a drive letter, or holds `\`, a control character, or a part that is empty or `..`;
- must check the size and the SHA-256 of every file;
- must refuse the whole package, with the reason, when one of these checks fails;
- must not write in the package.

A reader ignores an `order` in the manifest that is not a list of different codes, as if the package had none; the package stays readable.

The checksums show damage. They do not prove who made the package. A package for a project under way is outside this version of the text.

### 11.2 The outline of a project

The file `_project.yaml` says which articles a project holds, in which order and under which titles:

```yaml
spec_format: '1.0'
code: DEMO
title: Demonstration project
languages:
- fr
- nl
lots:
- key: lot-01
  code: '1'
  title:
    fr: Toitures
    nl: Daken
  children:
  - title:
      fr: Toitures plates
      nl: Platte daken
    children:
    - article: cctb:147355
```

| Key | Meaning |
|---|---|
| `spec_format` | version of this format, required |
| `code`, `title` | code and title of the project, each a text |
| `languages` | the languages in which the project is written |
| `lots` | the nodes of level 1, required: lots, chapters or tomes. The list may be empty |

A node holds:

| Key | Meaning |
|---|---|
| `key` | at level 1 only, and required there: the name of the folder, beside `_project.yaml`, with the article files of the lot |
| `code` | a code of its own, such as that of the published model |
| `title` | a mapping: the title per language. It may be empty (`{}`) |
| `article` | the `id` of an article: the text of the node |
| `children` | the nodes below it |

- **Order.** The order in the file is the order of the project. A program never sorts it.
- **Level 1.** Every lot has a `key` and a `title`. A key is the name of one folder: it is not empty, holds none of `/ \ : < > " | ? *` and no control character, does not start with `_` or `.`, and does not end in `.` or a blank. A name that Windows keeps for a device, such as `CON`, `NUL`, `COM1` or `LPT1`, also with an extension (`nul.txt`), is no key. Nor is `quantities`, the folder where a project may keep its quantity files. Capitals make no difference for these names. No two lots have the same key, also when capitals are not told from small letters, since they would share a folder on Windows and macOS.
- **Below level 1** a node has a title, an article or both. Without a title it takes that of its article. The text of a node comes before its children.
- **Once.** An article stands in one place of the outline only.
- **Depth.** The outline has at most 8 levels; the lot is level 1.
- **Numbers** follow from the position: `1.2.3` is the third node in the second node of the first lot. Every node counts, with or without text. An article with `project_number_manual: true` keeps the number of its front matter, and still counts for its neighbours.
- **Text at level 1** may hold every rubric, but no measurement: what is measured starts at level 2.
- **Other keys**, at the top or in a node, are kept with their values, in their place. Below level 1, `key` is such a key.
- **No anchors.** The file holds no anchors (`&a`), aliases (`*a`) or merge keys (`<<`).

Programs write the YAML files of a project in block style, without `{…}` and `[…]`; a reader accepts both. Only an empty list or mapping is written `[]` or `{}`, since block style has no form for it.

A code, a key, an `id` or a title that YAML would read as a number is written between quotes. A program that reads one without quotes takes the characters as they stand: `1.10` is the text 1.10. A program that writes the file may lay out the YAML anew, and need not keep its comments.

| Code | Given for |
|---|---|
| `E-PROJECT` | a file that is no valid YAML or holds an anchor, alias or merge key; a value of the wrong kind; a `key` that is missing, repeated or no folder name; a lot without title; a node without title or article; an article that stands twice |
| `E-PROJECT-DEPTH` | a node below level 8 |
| `E-PROJECT-FORMAT` | no `spec_format`, or another version than 1.x. Nothing else of the file is then judged |
| `E-PROJECT-LEVEL1` | a measurement in the text of a node of level 1 |

A program does not read an outline that has one of the first three.

## 12. Printing

A program prints an article in one of two modes. *Base* shows every option, for someone who reads the model. *Project* shows the decisions, for the tender.

Rubrics whose profile says `print: false`, and those with the class `.noprint`, do not print. Everything else prints in the order of the file.

A gap is something that is kept in the file but does not reach the paper, or reaches it as typed: an embedded note, a formula, an HTML block or unknown tag, a drawing in code (`mermaid`), an image within a line. A printing program lists the gaps with their article and rubric. It treats an image file that it cannot find, and an address that is no valid link, in the same way. Comments, link definitions, the class `.noprint` and what the project dropped are no gaps.

## 13. What Obsidian shows without a plugin

OpenSpecs is made to be edited in Obsidian. The notation was tried in Obsidian 1.15.0 and 1.16.2 on Linux in December 2026, beside version 2.4.0 of the Track Changes plugin. The plugin for OpenSpecs has also been tried on Android, by hand. The notation has not yet been tried on macOS, Windows or iOS. The table also draws on the help pages of Obsidian.

| In the file | What to expect in Obsidian |
|---|---|
| text, lists, tables, code, callouts, comments, footnotes | as in any note |
| front matter | properties, since it has one level |
| `^b12` at the end of a block | a block id, that a link can point to. The help says that parts of a quote, callout or table cannot be linked to |
| `{#materials}` after a title | the characters themselves, as part of the title |
| constructs, `:::variant#v1` | the characters themselves |
| review marks | the characters themselves; the Track Changes plugin draws them |
| `[[DEMO 32.10]]` | a link to a note of that name, which does not exist unless someone makes it |
| a callout of an unknown kind | drawn as a note |
| `<sub>`, `<sup>` | lowered and raised text, as the trial showed; the help on HTML does not name these tags |

The trial showed three things to know when no plugin for OpenSpecs is active:

- The star of a default option can start italics: `{choice#c1: o1=0.25*}` and a second such choice in the same paragraph put the text between them in italics.
- In a variant or optional part without blank lines inside, Obsidian reads the fences and the text as one paragraph and does not see the block id.
- A change in the Properties panel rewrites the whole front matter, and an unquoted number loses its last zero (section 3).

Two readings of this format are not documented by Obsidian. That a single `~x~` is literal text was seen in the trial (GitHub Flavored Markdown reads it as struck). That a comment that is never closed hides what follows is still an assumption.

## 14. Versions and compatibility

- `spec_format` holds a major and a minor number. A minor version adds, and does not change the meaning of a file that was valid. A program that knows 1.0 reads every 1.x, and keeps what it does not know.
- A major version may change meanings. A program refuses a major version that it does not know.
- LF and CRLF line ends are both read, and mean the same. An editor keeps those of the file. A tool that generates files may write LF.

## 15. Sources

| Construct | Source | What OpenSpecs changes |
|---|---|---|
| paragraphs, headings, lists, code, rules, HTML, escapes | [CommonMark 0.31.2](https://spec.commonmark.org/0.31.2/) | headings of level 2 and 3 open a rubric |
| emphasis | [CommonMark, emphasis](https://spec.commonmark.org/0.31.2/#emphasis-and-strong-emphasis) | nothing |
| links, link definitions, images | [CommonMark, links](https://spec.commonmark.org/0.31.2/#links) | an image alone on its line is a block |
| tables | [GFM, tables](https://github.github.com/gfm/#tables-extension-) | a line that starts with a bar is a row, also without delimiter row |
| struck text | [GFM, strikethrough](https://github.github.com/gfm/#strikethrough-extension-) | two tildes only; GFM also reads one |
| tasks | [GFM, task list items](https://github.github.com/gfm/#task-list-items-extension-) | any one character in the box |
| bare addresses | [GFM, autolinks](https://github.github.com/gfm/#autolinks-extension-) | nothing |
| highlight, comments, footnotes | [Obsidian, basic syntax](https://obsidian.md/help/syntax) | a highlight prints highlighted |
| callouts | [Obsidian, callouts](https://obsidian.md/help/callouts) | an unknown kind keeps its name |
| block ids, links to notes | [Obsidian, links](https://obsidian.md/help/links) | ids also within quotes and callouts; a link may name a clause |
| front matter | [Obsidian, properties](https://obsidian.md/help/properties) | values are text |
| block style of YAML files | [StrictYAML](https://hitchdev.com/strictyaml/) | programs write block style; a reader also accepts flow style |
| formulas, diagrams | [Obsidian, advanced syntax](https://obsidian.md/help/advanced-syntax) | kept, not printed |
| `<sub>`, `<sup>` | HTML, as [users of Obsidian advise](https://forum.obsidian.md/t/question-about-superscripts-and-subscripts/25941) | no construct inside |
| `{#key}` after a heading | [Pandoc, header attributes](https://pandoc.org/MANUAL.html#extension-header_attributes) | key and classes only |
| `:::variant#v1` | modelled on [Pandoc, fenced divs](https://pandoc.org/MANUAL.html#extension-fenced_divs) | another way to write name and attributes; not valid Pandoc |
| review marks | [CriticMarkup](https://github.com/CriticMarkup/CriticMarkup-toolkit) | see section 8 |
| author and date of a mark, `{=+text+=}` | [Track Changes for Obsidian](https://github.com/philphilphil/obsidian-track-changes) | the AI text can be accepted or rejected |
| constructs, measurements, rubric keys, profiles, the two checks | OpenSpecs | |

## 16. Licence and credit

This text is by Mattias D'Hooghe and is available under the [Creative Commons Attribution-ShareAlike 4.0 International licence](https://creativecommons.org/licenses/by-sa/4.0/). You may copy and adapt it, also commercially, if you give this credit, say what you changed and share the result under the same licence.

> OpenSpecs 1.0, by Mattias D'Hooghe, CC BY-SA 4.0

The grammar and the examples in this text are also available under the [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/), so that a program can take them over. The shared test cases and the programs of the repository have that licence alone. All carry the same credit.

The licence of this text covers the text. It says nothing about the content of an article written in the format: a published model specification keeps the rights and conditions of its publisher.
