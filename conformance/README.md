# Conformance cases

Texts and what a program must make of them, shared by every program that reads OpenSpecs. By
Mattias D'Hooghe, under the Mozilla Public License 2.0 (`LICENSE`). `openspecs-import` below is the program of this
repository in Python (`packages/import/`); the core library runs the same cases (`packages/core/tests/`).

The cases follow the rules of OpenSpecs 1.0: a tool that disagrees with a case is wrong, unless the
rules say otherwise. All files are UTF-8 with LF; codes
of issues (`readable`, `ready`, `issues`) are listed sorted, each once. The core library compares the
codes `E-PARSE`, `E-CRITIC`, `E-FORMAT` and `E-RUBRIC` of `readable` in `markdown/`; the other codes are for Python only.

## `markdown/`: blocks, printed text, checks

- `<NNN-slug>/input.md`: an article, front matter optional. Reading then writing it gives it back
  byte for byte (every case without `error`).
- `<NNN-slug>/expected.json`:

```json
{
  "rubrics": [{"key": "materials", "title": "Matériaux", "level": 2, "classes": []}],
  "blocks": [{"id": "b1", "kind": "item", "raw": "texte", "rubric": 0, "div": null, "depth": 0,
              "marker": "-", "number": null, "task": null, "quote": [0]}],
  "quotes": [{"callout": "note", "fold": null, "title": "Titre"}],
  "titles": [[["Matériaux", ""]]],
  "callouts": [[["Titre", ""]]],
  "runs": [[["texte", ""]]],
  "gaps": [{"block": 0, "kind": "embed"}],
  "error": null,
  "readable": [],
  "ready": []
}
```

  - `rubrics`: in order. `key` is `null` without a well-formed `{#key}`. Text before the first
    heading stands in a rubric `{"key": null, "title": "", "level": 0, "classes": []}`. `id` only
    when the heading ends with one (`## Titre {#key} ^b3`); it is no part of the title.
  - `blocks`: in document order, those of variants and optional parts included.
    - `kind`: `para`, `item`, `table`, `figure`, `heading`, `code`, `rule`, `math`, `html`,
      `comment`, `embed`, `footnote`, `linkdef`.
    - `raw`: the source without the block id, the `>` of the quotes around it and the indentation
      of the items around it. A `para`, an `item` and a `footnote` also lose the blanks that start
      a line, and hold no marker, task box or label; a `heading` is its title, the lines of an underlined
      one joined by one blank; a `linkdef` over several lines loses the blanks around each; fenced code and math
      lose the indentation of the opening fence; indented code keeps its four blanks.
    - `rubric`: index in `rubrics`. `div`: `variant#v1` or `optional#x1`, or `null`.
    - `depth`: 0 at the top; an item in an item 1; a block that continues an item, the depth of
      that item + 1.
    - `quote`: indices in `quotes` of the quotes around the block, outside in.
    - Only on an `item`: `marker` as written, `number` as printed (`null` for a bullet), `task`
      (the character between the brackets, or `null`). Only on a `heading`: `level`; on `code`:
      `info` (`null` when there is none); on a `footnote`: `label`.
  - `quotes`: in order of appearance; `callout` is the kind as written, `null` for a plain quote;
    `fold` is `"+"`, `"-"` or `null`; `id` only when a line `^id` under the quote names it.
  - `titles`: the runs of each rubric title as printed, one entry per rubric, in the form of `runs`;
    `null` for level 0 and for a hidden rubric (`.noprint`, or a key the scheme does not print), of
    which no block prints either.
  - `callouts`: the runs of the title line that prints above each callout, one entry per quote: its
    title, else the label of its kind, else the kind as written; `null` for a plain quote.
  - `runs`: one entry per block, in base mode, in French: a list of `[text, style]`. `style` holds
    the words that apply among `bold code highlight italic link strike sub sup`, sorted, with one blank
    between them; two runs in a row never have the same style. `link` stands for a web or mail
    address, not for `[[…]]` or a link to a note. A line break, hard or not, is `\n` in the text.
    - A `table` has a list of rows, each a list of cells, each a list of runs; the delimiter row is
      left out. The first block of a variant starts with the variant's label.
    - `null` for a block without text of its own (`figure`, `rule`), one that does not print
      (`comment`, `linkdef`, those of a hidden rubric) and one that cannot be printed (see `gaps`).
      An item without text has `[]`.
    - `null` in place of the whole list, and of `titles`, `callouts` and `gaps`, when the article
      holds marks to review: the export refuses it.
  - `gaps`: what cannot be printed, one entry per block and kind, sorted. `kind`: `embed`, `math`,
    `html`, `code` (`mermaid`, `dataview`, `dataviewjs`, `query`), and within text `embed`, `image`,
    `math`, `html` (an unknown tag): the text is then printed as typed.
  - `open_comment`: only with a comment that is never closed: the 1-based line where it opens, which
    is also the line of `W-COMMENT`. Opened within text, it leaves the rest of the article, ids
    included, in the `raw` of its block.
  - `error`: `null`, or `{"code": "E-PARSE", "line": 3}` (`E-CRITIC` for a mark), `line` 1-based in
    `input.md`. With an error the only other fields are `readable` and `ready`.
  - `readable`, `ready`: the codes of each check; `ready` holds those it adds to `readable`,
    without the codes about the front matter (`E-FRONT`, `W-FRONT-TYPO`). Nothing is checked for
    `ready` in a file with a readable error. No block needs an id.
- **Comparing what prints.** The whole printed article is one list of lines `[style, number,
  content]`, which each program makes from its own printing (base mode, French) and compares, in
  order, with the list built from the case:
  1. For each rubric whose `titles` entry is not `null`: `["heading2", null, title]`, or `heading3`.
     A rubric of level 2 or 3 with `null` is hidden: skip it and its blocks.
  2. Then for each of its blocks: for each callout around it, outside in, that no earlier block stood
     in, `["callout", null, its callouts entry]`; then the block itself:
     - `figure`: `["figure", null, raw]`;
     - `rule`: `["rule", null, []]`;
     - any other kind: `[kind, number, its runs entry]`, or nothing when that entry is `null`.

  So `style` is the kind of the block, `heading` included, and `number` that of a numbered item, else
  `null`; the number is no part of the content. A program whose styles also tell the frame
  (`callout-para`) compares what follows the hyphen. Not compared: the frame or indentation of quotes,
  the depth of items and the box of tasks, which the tests of the Word export read back.
- A case whose name ends in `-crlf` (`043`) is read with every `\n` of `input.md` turned into `\r\n`;
  `raw` and the other fields hold `\n`, line numbers are the same. Written back, it is compared without
  regard to the line ends: keeping them is the matter of what saves the file.
- `021`, `040`, `044`, `045`: a block comment ends at its closing sign; what follows on that line is a
  new paragraph, whatever it looks like, also when the comment stands under a paragraph.
- `007`, `008`, `009`: a key given twice in the front matter is an error at the line of the second; what
  stands between two `---` lines and is no mapping is Markdown; so is a line starting with `#`, which YAML
  would skip as a comment (`052`), and a mark there is a mark (`615`).
- `054`: quotes and items stand in each other up to 100 deep, both counted; a sign or marker beyond that is
  text. Without a limit the reading time would grow with the square of the length.
- `535`: an entity that ends a bare address, or that stands for a blank, is no part of it. `536`: an escaped
  bracket does not close `[[`.
- `216`: notation in the title of a rubric is a *readable* error (`E-RUBRIC`), yet the article is read and prints as
  typed, so `error` is `null`. `217`, `412`: in a sub-heading or a table cell it counts as an open decision (`W-OPEN`).
- `537`: formatting that stops before a construct and goes on after it, the form in which an editor writes what crosses
  the edge of one; formatting around a whole construct needs no pieces.
- `504`, `538`: `==text==` is highlighted, in every place where text is read, and its signs do not print. The review mark
  `{==text==}` is none: `critic/005`.
- `616`: a variant whose label starts with the number of the item that it stands before (`1. fft`): the number prints
  once, before the label.
- `539`: the values of a property with a unit, typed in several ways, print in one form; one without a unit or
  `type=number` prints as typed.
- Numbers: `0xx` blocks and ids, `1xx` lists, `2xx` headings, `3xx` quotes and callouts, `4xx`
  tables, `5xx` inline text, `6xx` variants, errors and marks, `7xx` whole notes. No case holds a
  `{measure#…}`: see `measure/`.

## `edit/`: what the writer does with an edited article

- `<NNN-slug>/input.md`: an article; `edits.json`: a list of edits, applied in order to the model that
  was read; `expected.md`: the text then written, byte for byte. Reading `expected.md` gives the blocks
  of the edited model, where the text of a block may hold the backslashes that the writer added.
- An edit names blocks by their index in `blocks` of `markdown/` (document order, those of variants and
  the stand-in block of an empty callout included), counted in the model as the edits before it left it.
  - `{"op": "insert", "at": 1, "block": {…}, "quote_of": 0}`: a new block directly before block `at`, in
    the same rubric or variant; with `at` equal to the number of blocks, at the end of the last rubric.
    `block` holds `kind` and `raw`, and may hold `id`, `depth`, `marker`, `task`, `level`, `label`. With
    `quote_of` (an index before the insertion) the block stands in the quotes of that block, else in none.
  - `{"op": "replace", "at": 1, "set": {…}}`: sets the named fields of the block, `null` included; the
    block stays the one that was read, so it keeps its own marker, indentation and quote signs.
  - `{"op": "delete", "at": 1}`.
  - `{"op": "move", "at": 2, "to": 0}`: takes the block out, then puts it as `insert` does before the
    block that now has index `to`. It keeps its fields, its quotes included.
- `006` to `017`, `022`: text that would be read as another block gets a backslash before the character
  that opens it: the first of the line, or the `.` or `)` of a number. Text that is safe where it stands
  gets none (`2. c` in `010`, `^b9` in `011`). A comment also gets one at its closing `%%`, which would
  open a comment of its own (`009`).
- `019`, `020`: a depth that Markdown cannot say. `023`: the fence of the code is made longer.
- `029` to `033`: a comment, code, formula or HTML that an edit, or a new block, leaves without its closing sign is
  written with it, before its id. HTML that ends at a blank line (`<div>`, in `032`) needs none.
- `034`: a comment that lost half of its `%%` gets a blank before the new one; `%%%` would close it one character
  early. `035`: a comment that is all the text of an item with an id stays a comment. `036`: also without
  an id, and without its closing sign, which it gets; without an id it is then read as an empty item that holds a comment.
- Not a case: a paragraph or item whose `raw` holds a blank line outside a comment is refused.

## `frontmatter/`: front matter

- `<NNN-slug>/input.md`: an article with one rubric and one block. Reading then writing it gives it
  back byte for byte, whatever its front matter.
- `<NNN-slug>/expected.json`: `meta` (the values as read: text, `true`/`false`, a list of texts; a
  nested value as nested, and kept), `readable` and `ready` (as in
  `markdown/`, front matter codes included), and `written`: the whole text of a **new** article
  that has `meta` and no rubric, that is the front matter in canonical order and quoting.

## `ids/`: the ids of what is new

- `<NNN-slug>/input.md`: an article, front matter included, with blocks that have no id.
- `<NNN-slug>/expected.json`: `used`, ids not to be given although the article does not hold them (its base does, or it did
  before an edit); `blocks`, the ids that its blocks without one get, in document order; `measure`, the id of a measurement
  that is added after that; `others`, not in each case, the ids of a variant, optional part, choice, fill or property that is
  added.
- In a library article a new block gets `b` and a number, a new measurement `m` and a number; in a project (front matter
  `project`) `p` and `pm`, which no library uses, and the block of a measurement of its own (`pm1`) the id of that (`003`),
  unless it was used before (`004`). The number is one more than the highest with those letters; one of more than nine
  digits does not count (`005`).
- A new variant, optional part, choice, fill or property gets `v`, `x`, `c`, `f` or `p` and a number in a library (`006`), in a
  project `pv`, `px`, `pc`, `pf` or `pp` (`007`, `008`): the property `p7` of a library is no block `p7`.

## `measure/`: measurements

- `<NNN-slug>/input.md`: an article, front matter included; reading then writing it gives it back.
- `<NNN-slug>/expected.json`:
  - `measures`: every `{measure#…}` in document order: `id`, `method` (`""` when absent; tags of
    sub- and superscripts kept, escapes resolved), `unit`, `nature` (`null` when absent), `when`
    (list of ids), `default`, `sel`, and `attrs`, the other `k=v` fields.
  - `in_use`: id of the measurement in use, `null` when there is none.
    It follows what a project prints: the `default` of a group counts where nothing of the group is selected
    (`008`, `014`, `025`, `035`), an option in a variant that does not print does not (`036`), nor does a
    measurement in a variant or optional part that does not print (`037` to `039`), even with `sel`.
    What is selected leading to several measurements puts none in use, unless they share one `when` and one of them is the
    default (`029`, `045`, `047`); then a project prints none. `sel` settles it (`046`). A choice in a table counts (`044`).
  - `lump_sums`: only where there are any, the ids of the lump sums, which are `PG` in `EUR`: such a measurement has the
    quantity 1 where no quantity line says otherwise. A `QF` in `EUR` is none (`050`).
  - `print_base`, `print_project`: for `fr`, `nl` and `en`, the plain text of each block that prints
    under the heading of the rubric `measure`, in order. The clause text is the same in the three.
    A measurement prints a line for its unit, its method and its nature, behind the labels of the profile, without what it does
    not have; a `PM` without unit has a dash (`003`, `049`). In a base the default has its mark at the end of the first line. `<br>` in the
    method is a line break, `\<br>` is text (`016`). Text only: scripts lose their tags. A measurement in another rubric (`021`) prints
    there, so its lists are empty whatever is printed: that case checks reading and `ready` only.
  - `error`: as in `markdown/`; the only other field is then `ready`, which is compared too (`[]`).
    An alias of a unit or nature prints as the code of the language, while `measures` holds it as typed (`043`); a sum to
    justify (`SAJ`) prints in euro when it has a unit (`048`).
  - `ready`: as in `markdown/`. An article is in a project when its front matter has `project`; only there are several
    measurements for what is selected an `E-MEASURE`. A lone variant that is only the default is open (`035`). A `PM` may go without a unit (`049`), which also
    holds the ids `^m1`, `^m2` of blocks that the converter made; other natures may not (`003`). In a project, published
    labels without any measurement are an `E-MEASURE`: not settled (`028`). `noprint` is no field of a measurement (`015`). A lump sum is a global price in euro (`050`).

## `measure-text/`: what a rubric prints beside its measurement

- `cases.json`: a list of cases, each with a `name`, the Markdown of the `rubric` (`## Mesurage {#measure}` stands above it, in
  an article of a project, scheme `be`), and `differs`: for `unit` and `nature`, `[the word that prints, the key of the
  measurement in use]` where the two are certainly not the same. `{}` is the answer for whatever leaves a doubt: an open choice,
  two units, a unit for a part of the work, a word that is not known.
- A measurement prints its own data and is not compared with itself.
- `openspecs-import` gives `E-MEASURE-TEXT` for an article of a project where `differs` is not empty.

## `answers/`: the answers of two languages

- `<NNN-slug>/main.md` and `translation.md`: the main-language file of an article and a translation of it.
- `<NNN-slug>/expected.json`: the answers that differ, `[{"kind": "choice", "id": "c1"}]`, in the order of the main file.
  `kind`: `choice`, `prop`, `fill`, `variant` or `optional`. `openspecs-project` and `openspecs-import` run these cases;
  `openspecs-import` gives `W-ANSWER-LANG` where the list is not empty.
- An answer is the selection of a choice, property or variant, `keep` or `drop` of an optional part, and the value of a fill or
  property. A default that is not selected is no answer, and neither is `sel=` without an option, or a value that is empty or
  only blanks and line breaks (`011`). A given answer against none differs. Pending marks are read as
  rejected (`008`). What only one file has is not listed, and neither is a measurement (`010`).
- Two given values are compared by their numbers, in order, so words alone never differ (`005`, `013`). The rules for
  reading a number are those of section 6.6 of the format. `1 000`, `1.000` and `1000` are one number, without a unit
  (`004`) and with one (`012`), where `1.125` is `1125` and differs from `1,125`.
- A minus counts when not directly behind a digit, letter or `+/`, and digits in superscript or subscript are numbers of
  their own (`009`, `014`). A number with two separators or more is read as its parts (`013`).

## `critic/`: CriticMarkup « à relire » marks

Grammar and resolution: the marks of the Track Changes plugin for Obsidian 2.4.0, compared with its
`src/parser.ts`. OpenSpecs differs from it on purpose in five places: a backslash escapes the next
character (`018`, `043`), a blank may stand before the first pair of a prefix (`062`), marks in
comments are text (`064`), AI text may have a reason (`067`), and a
substitution ends at its first `~~}`, even without a `~>` before it (`072`; the plugin reads on).

- `_article.md`: a minimal valid article with one rubric heading and a `{{body}}` line.
- `<NNN-slug>/input.md`: the lines of an article body (no front matter), UTF-8, LF, final
  newline. It sits under `_article.md`'s heading, so a case holds no `## ` heading.
- `<NNN-slug>/expected.json`:

```json
{
  "marks": [{"line": 1, "kind": "sub", "meta": {"author": "Ann"}, "raw": "{...}",
             "text": "old", "new": "new", "rationale": "why"}],
  "count": 1,
  "accept": "...",
  "reject": "...",
  "issues": ["W-CRITIC"]
}
```

  - `kind`: `ins`, `del`, `sub`, `comment`, `hl` or `ai`. `meta`: the keys as written.
  - `line`: 1-based line of `input.md`. Never an offset (Python counts code points, JS
    UTF-16 units). `raw` is the mark's own text, its rationale excluded.
  - `text`: the first part (the old side of a substitution, the comment of a comment);
    `new`: the new side of a substitution, else `null`; `rationale`: the text of the
    comment after the mark, with only blanks between them on the line, else `null`. A rationale is not listed on its own.
  - `count`: number of marks to review (a rationale counts with its mark).
  - `accept`, `reject`: the whole of `input.md` resolved. Escapes are not removed.
  - `issues`: sorted codes that `openspecs-import check` gives for `_article.md` with `{{body}}`
    replaced by `input.md`, without `E-FRONT`. Python only; other programs ignore it.
- A case whose directory name ends in `-crlf` (`052`, `069`, `092`) is run with every `\n` of `input.md`
  turned into `\r\n` (the file stays LF, the repo normalises line endings); its `accept` and
  `reject`, and the `raw` and `text` of a mark over several lines, hold `\r\n`, and so does the
  article written for `validate`. `line` numbers are the same as for LF.
- `073`, `075`: a closing sign in a code span closes nothing. `074`: of a key given twice the first counts.
- `088`, `089`: nor does one in a code block, fenced or by indentation. `090`: a comment protects nothing.
  `091`: a mark behind a comment is a mark.
- What resolving leaves empty (`076` to `087`, `091`, `092`), read as blocks and not as lines at the margin:
  - a line of a block that keeps text goes, however it is indented or quoted (`076`, `078`). When it was the first
    line of an item, the next one takes its place behind the marker (`080`). The id goes to the end of the text
    that is left (`076`), without the hard break that stood there (`085`), unless an id stands there (`087`);
  - a paragraph, item or heading without text goes whole, with its marker and its id, also one on a line of its
    own (`086`), and with one blank line beside it (`077`, `079`, `082` to `084`). Where only an emptied heading
    parted two paragraphs, a blank line takes its place (`084`);
  - an item that holds other blocks keeps its marker alone, blanks included, and the blank lines under it go, so
    that they stay in it (`080`); it gets a blank line above where it would be read as text (`081`).
- Cases `029`, `031`, `033`, `034`, `049`, `050`, `072`, `075` and `089` hold an `E-CRITIC` (`049` in a heading, `050` in
  a table cell): the broken opener stays literal text and only valid marks are listed.
  `issues` has no `W-CRITIC` then: a file with a readable error gets no *ready* code.
- A mark ends at the first closing sign of its kind; whatever stands between is its text. Resolving
  a case with `-nested-` in its name can reveal the inner mark, so the check that resolving twice
  changes nothing skips it.
- `093`: formatting written in pieces, closed before a mark and opened again in it and after it: whole, accepted or rejected.
- `053`, `054`, `071`: marks in callouts (`> ` lines); `055`: sub- and superscripts inside marks.
- Further cases:
  - `012`: a comment after a blank is the reason of the mark.
  - `027`: a capital in a key is allowed (`{Author="x"++…}`); what is no opener is plain text, no
    `E-PARSE`.
  - `028`: blanks between the pairs and before the sign.
  - `030`: a mark may span lines.
  - `032`, `035`: a mark inside a mark is text of the outer one.
  - `034`, `049`, `050`: `E-CRITIC` alone, without `W-CRITIC`.
  - `044`: the choice in the table is written with `\|`. `055`: `<sub>`, `<sup>`.
  - `_article.md` has `spec_format`.

## `elements/`: ElementSpecs

The rules of [ElementSpecs](../format/elementspecs.md). Each case is a folder `<NNN-slug>/` with `_elements.yaml` and
`expected.json`; the hundred in its number says what is compared.

- `0xx`, reading the file. `expected.json`: `issues`, empty or the one code with which the file is refused
  (`E-ELEM`, `E-ELEM-FORMAT`), and with such a code `where`, the place: `links[0].elements.door_fire`, `line 3`, or `''`
  for the file as a whole. For a file that is read and holds keys that are not, `issues` is `W-ELEM-KEY` and `unread`
  lists their places, as `links[0].demo_note` (`023`).
- `1xx`, matching. Beside the file stands `elements.json`, a list of model elements. `expected.json`:
  - `articles`: the ids that the project holds; without it, every article that a link names is there (`114`).
  - `reached`: by link, the guids that it reaches, in the order of the list; `W1#0,2` stands for the layers 0 and 2
    of `W1`, counted from 0. Only links that reach something stand in it.
  - Then, each only where it is not empty: `excluded`, the guids that each limit leaves out, one list per limit;
    `undecided`, `"<guid> <property>"` for a rule or limit that cannot be decided; `noValue`,
    `"<guid> <property>"`; `alone`, the guids without article; `partsAlone`, the layers without article, as in
    `reached`. A link that is a supplement counts for neither (`118`, `119`).
- `2xx`, checks and reports. Beside the file stand `elements.json` and a small project: `_project.yaml` and the
  articles in `lot-01/`. `expected.json`:
  - `issues`: `W-ELEM-KEY` (`227`), with its `link` where it stands in one, then `E-ELEM-ARTICLE` and `E-ELEM-CHECK`,
    each as `code`, `link` and `article`, in the order of the links.
  - `reports`: every report in order, with the fields of section 10 that it has.
  - `posts`, only in some cases: by article id, its sub-posts as `[letter, label, number of elements]`, with
    `no value` and `not readable` as words of a label. The letters and their order are those of the library in this
    repository (chapter 9).
  - `quantities/`, only in `231`: quantity files of the project, whose letters the sub-posts keep.
  - `types`, only in `230`: the view by element, one entry for each way in which the elements of a type are described:
    `kind`, `id`, the guids in `elements`, `state`, `articles` as `[article, supplement, letters of its sub-posts]`, `null` for what is not divided, and
    `layers`, `null` or `[material, thickness, state, articles]`. A state is `described`, `open` or `undecided`, or
    `null` for a layer of which nothing is said.

## `notation/`: sub- and superscripts, callouts

- `<NNN-slug>/input.md`: an article body, rubric heading included; reading then writing it gives it
  back byte for byte.
- `<NNN-slug>/expected.json`:
  - `quotes`: as in `markdown/`.
  - `blocks`: `id`, `kind`, `raw`, `quote` as in `markdown/`; `spans`, the sub- and superscripts of
    the text outside constructs as `[sub|sup, source with its tags]`; `open`, the number of tags
    without a partner, opening or closing (a construct never stands between two tags of a pair).
  - `values`, only when the block has constructs: their visible values in order (choice: option
    labels; fill: value, prompt; property: value, name, `value=`, option labels; empty ones left
    out), each as `plain` (what a plain-text target gets), `spans` = `[sub|sup, text between the
    tags]` and `open`.
  - `issues`: the codes among `E-SCRIPT`, `W-SCRIPT-OLD`, `W-CALLOUT` and `W-CALLOUT-KIND` that
    *ready* gives; other codes are not compared.
- `017`: of two equal opening tags the outer one takes the closing tag; the inner one is open.
- `0xx`: scripts in text, `02x` and `03x`: callouts, `04x`: values of constructs.
- `024`: `> [!note]Titre`, without a blank, is a plain quote by the notation of the rules
  (`> [!kind]± Title`). What Obsidian shows for it has not been checked in the application.
- `004` holds `~x~` and `^x^`, which are plain text with a warning.

## `project/`: the outline of a project

- `<NNN-slug>/_project.yaml`: the outline (section 11.2). Reading then writing a file without issues gives it back byte
  for byte, or gives `written`. The files are laid out as PyYAML writes them.
- `<NNN-slug>/expected.json`:
  - `issues`: the sorted codes. A file with `E-PROJECT`, `E-PROJECT-DEPTH` or `E-PROJECT-FORMAT` is not read;
    `E-PROJECT-LEVEL1` concerns an article file beside it.
  - `numbers`, `outline`: only without issues. `numbers` gives the number of each article: by position, or the one set by hand in
    its file. `outline` gives `[number, level, code, article]` for each node in the order of the file, those of level 1
    included, with the number by position.
  - `written`: only where the text written is another than the text read.
- `005`, `006`: eight levels and nine. `010`: a node with neither title nor article. `019`: two lots with one key; `022`: keys that
  differ in capitals only; `023`: a key that is no folder name; `028`, `029`: `quantities`, and
  a name that Windows keeps for a device. `021`: an article that stands twice. `024`: a lot without title.
  `025`: an anchor and its alias.
- `020`: keys that the format does not name, at the top, in a lot and in a node: no issue, and they keep their
  place. `012`: a `title` at the end of the file stays there.
- `013` to `015`: the text of a node of level 1, `lot-01/cctb-t4.fr.md`, may hold every rubric, `measure` with text only
  included (`015`), but no measurement (`014`).
- `016`, `017`: without `spec_format`, and with version 2.0. `018`: version 1.3 is read, and written back as it was.
- `026`: a code and an `id` without quotes are the text as it stands, and get quotes. `027`: a number set by hand.
