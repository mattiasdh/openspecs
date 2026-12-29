# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Reader and lossless writer of article bodies: beyond the shared cases of ``tests/conformance``."""
import copy
import os
import random
import re
import time
from pathlib import Path

import pytest

from openspecs_import.writer import _whole_comment
from openspecs_import.article import (Article, ArticleError, Block, Div, Quote, Rubric, ensure_block_ids, load_article,
                             parse_article, save_article, write_article)
from openspecs_import.blocks import INDENTED_RAW, TEXT_KINDS
from openspecs_import.inline import Choice, Fill, Text, open_comment

CASES = Path(__file__).parents[3] / "conformance"
INPUTS = {str(p.parent.relative_to(CASES)): p.read_text(encoding="utf-8") for p in sorted(CASES.glob("*/*/input.md"))}


def read(text):
    """The article, or None when its notation is malformed."""
    try:
        return parse_article(text)
    except ArticleError:
        return None


def code(raw):
    """The lines of code; code by indentation may be written with a fence, and a fence may be made longer."""
    lines = raw.split("\n")
    if raw.startswith((" ", "\t")):
        return [re.sub(r"^(?: {4}| {0,3}\t| {0,3}$)", "", ln) for ln in lines]
    sign = lines[0].strip()[0]
    fence = re.match(rf"{sign}*", lines[0].strip())[0]
    return lines[1:-1] if lines[1:] and re.fullmatch(rf" {{0,3}}{fence}{sign}*[ \t]*", lines[-1]) else lines[1:]


def plain(text, joined=False):
    """Text without the backslashes and closing comment signs that the writer may add."""
    if op := open_comment(text):
        text += op[1]
    text = re.sub(r"\\([!-/:-@\[-`{-~])", r"\1", text)
    text = re.sub(r"(?:\s*(?:%%|-->|\\))+\s*$", "", text).strip("\n")
    return (" " if joined else "\n").join(ln.strip(" \t") for ln in text.split("\n"))


def hidden(raw):
    """A comment without its signs: one that has none gets them when the block that opened it goes."""
    return re.sub(r"%%|<!--|-->", "", raw).strip("-> \t\n")


def model(a):
    """What the article says, without what follows
    from position (numbers, lines), and with the depths that Markdown can say."""
    quotes, out, titles = {}, [], []
    filled = {id(q) for b in a.blocks() if not b.is_empty_callout for q in b.quote}
    for r in a.rubrics:
        items, r_open = [], []
        for it in r.items:
            div = isinstance(it, Div)
            inside, last = [], None
            open_items = []  # (depth in the model, quotes around it) of the items that may go on
            for b in it.blocks if div else [it]:
                if b.is_empty_callout and id(b.quote[-1]) in filled:
                    continue
                around = tuple(quotes.setdefault(id(q), len(quotes)) for q in b.quote)
                titles += [(q.kind, q.fold, plain(q.title), q.id) for q in b.quote[len(b.quote) - len(quotes) + len(titles) :]]
                if div or not items or isinstance(items[-1], tuple) and items[-1][0] in ("variant", "optional"):
                    before = inside if div else []
                else:
                    before = items
                if not div:
                    open_items = r_open if before else []
                while open_items and not (open_items[-1][0] < b.depth and around[: len(open_items[-1][1])] == open_items[-1][1]):
                    open_items.pop()
                raw = (code(b.raw) if b.kind == "code" else plain(b.raw, b.kind == "heading") if b.kind in TEXT_KINDS
                       else hidden(b.raw) if b.kind == "comment"
                       else re.sub(r"(%%|-->)+(?=[ \t|]*$)", "", b.raw.lstrip(" \t|"), flags=re.M) if b.kind == "table"
                       else b.raw.lstrip(" \t") + "\n" + b._src.closer if b._src and b._src.closer and b.kind in ("html", "math")
                       else b.raw.lstrip(" \t") if b.kind in INDENTED_RAW else b.raw)
                entry = [b.kind, raw, b.id, len(open_items), b.task, b.level, b.info, b.label, around]
                if b.kind == "item" and b.id is None and _whole_comment(b.raw):  # an empty item that holds the comment
                    entry[1] = ""
                    (inside if div else items).append(entry)
                    open_items.append((b.depth, around))
                    r_open = open_items
                    entry = ["comment", hidden(b.raw), None, len(open_items), None, None, None, None, around]
                last = before[-1] if before else None
                if b.kind == "para" and last and last[0] == "item" and not last[1] and last[2] is None and last[4] is None \
                        and last[3] == entry[3] - 1 and last[8] == around:
                    last[1:3] = raw, b.id  # the first paragraph of an empty item is its text
                else:
                    (inside if div else items).append(entry)
                if entry[0] == "item":
                    open_items.append((b.depth, around))
                r_open = open_items
            if div:
                items.append((it.kind, it.id, it.attrs, inside))
        if items or r.level:
            out.append((r.key, plain(r.title), r.level, r.classes, r.id, items))
    return out, titles


def body(text):
    return parse_article("## D {#scope}\n\n" + text)


def shape(text):
    return [(b.kind, b.raw, b.depth, b.id) for b in body(text).blocks()]


# --- lossless -------------------------------------------------------------------


def test_every_shared_input_is_kept():
    assert len(INPUTS) > 280
    read_ones = 0
    for name, text in INPUTS.items():
        for s in (text, text.rstrip("\n"), text + "\n \n", "\ufeff" + text):
            if a := read(s):
                read_ones += 1
                assert write_article(a) == s, name
    assert read_ones > 1000


def splices(n, seed):
    """Texts put together from lines of the shared inputs, some of them cut, indented or quoted."""
    rnd = random.Random(seed)
    lines = [ln for t in INPUTS.values() for ln in t.split("\n")]
    for _ in range(n):
        out = []
        for _ in range(rnd.randint(1, 25)):
            ln = rnd.choice(lines)
            how = rnd.random()
            if how < 0.15:
                ln = rnd.choice(["  ", "    ", "\t", "> ", ">", "- ", "1. ", "   > ", " \t"]) + ln
            elif how < 0.2:
                ln = ln[: rnd.randint(0, len(ln))]
            elif how < 0.25:
                ln += rnd.choice(["  ", " ", "\t", "\\", " ^x1", "%%", "\u00a0"])
            out.append(ln)
            if rnd.random() < 0.3:
                out.append(rnd.choice(["", "", "  ", ">"]))
        yield "\n".join(out) + rnd.choice(["", "\n", "\n\n"])


def test_random_splices_are_kept():
    kept = 0
    for s in splices(int(os.environ.get("OPENSPECS_SPLICES", 300)), 1):
        try:
            a = parse_article(s)
        except ArticleError as e:
            assert 1 <= e.line <= s.count("\n") + 1
            continue
        kept += 1
        assert write_article(a) == s, repr(s)
        assert write_article(copy.deepcopy(a)) == s
    assert kept > 100


@pytest.mark.skipif("OPENSPECS_LIBRARIES" not in os.environ, reason="set OPENSPECS_LIBRARIES to the library folders, separated by ':'")
def test_library_articles_are_kept():
    n = 0
    for root in os.environ["OPENSPECS_LIBRARIES"].split(":"):
        for path in Path(root).rglob("*.md"):
            text = path.read_text(encoding="utf-8")
            assert write_article(parse_article(text)) == text, path
            n += 1
    print(f"{n} articles")
    assert n > 1000


def test_a_callout_with_a_comment_never_closed_in_its_title():
    text = "> [!danger] Titre%%\n\n\n"
    a = parse_article(text)
    assert [b.is_empty_callout for b in a.blocks()] == [True] and write_article(a) == text


def test_line_ends_and_byte_order_mark():
    assert write_article(parse_article("## D\r\n\r\nTexte.\r\n")) == "## D\n\nTexte.\n"
    a = parse_article("\ufeff---\nid: x\n---\n\nTexte.")
    assert a.meta == {"id": "x"} and [b.raw for b in a.blocks()] == ["Texte."]
    a.meta["id"] = "z"
    assert write_article(a) == "\ufeff---\nid: z\n---\n\nTexte."


# --- edits ------------------------------------------------------------------------


def places(a):
    """``(list, index)`` of every block."""
    for r in a.rubrics:
        for n, it in enumerate(r.items):
            if isinstance(it, Div):
                for k in range(len(it.blocks)):
                    yield it.blocks, k
            else:
                yield r.items, n


SEED = int(os.environ.get("OPENSPECS_SEED", 2))


def edited_inputs():
    """Every block of the shared inputs, and one block of each splice, in an article read anew."""
    rnd = random.Random(SEED)
    texts = [(t, False) for t in INPUTS.values() if read(t)]
    texts += [(t, True) for t in splices(int(os.environ.get("OPENSPECS_SPLICES", 400)), SEED)]
    for s, one in texts:
        a = read(s)
        if a and any(b.kind == "para" and b.raw.startswith(("%%", "<!--")) for b in a.blocks()):
            continue  # text only through its place, behind 4 blanks under a table: elsewhere it is a comment block
        blocks = range(len(list(a.blocks())) if a else 0)
        for n in rnd.sample(blocks, 1) if one and blocks else blocks:
            a = parse_article(s)
            where, k = list(places(a))[n]
            yield s, a, where, k


def half_marks(text):
    """Whether a mark opens in one block and ends in another: without one of them the other is malformed."""
    return any(getattr(x, "kind", None) == "mark" for b in parse_article(text).blocks() for x in b.segments) or any(
        "{" in t for t in [r.title for r in parse_article(text).rubrics] + [b.raw for b in parse_article(text).blocks() if b.kind == "table"])


def same_again(s, a):
    """Write the edited article, read it, and compare; returns what was written."""
    out = write_article(a)
    again, said = read(out), model(a)
    listed = [x for r in said[0] for e in r[5] for x in ([e] if isinstance(e, list) else e[3])]
    if any(x[0] == "heading" and x[5] in (2, 3) and not x[3] and not x[8] for x in listed):
        return out  # out of its list or quote it opens a rubric
    if again is None:
        assert half_marks(s), (s, out)
        return out
    assert model(again) == said, (s, out)
    assert write_article(again) == out
    return out


def test_a_new_id_or_text_leaves_every_other_character():
    seen = 0
    for s, a, where, k in edited_inputs():
        b = where[k]
        src = b._src
        if src is None:
            continue
        if b.takes_id and b.id is None and src.closer is None and not a.open_comment:
            b.id = "new-1"
            out = same_again(s, a)
            assert out.startswith(s[: src.start]) and out.endswith(s[src.end :]), (s, out)
            seen += 1
        if b.kind in ("para", "item", "heading"):
            b.raw, b.segments = "Autre *texte*", []
            out = same_again(s, a)
            # a comment sign that was in the text may have paired with one elsewhere
            if "%%" not in s and "<!--" not in s and "$$" not in s:
                assert out.startswith(s[: src.start]), (s, out)
            seen += 1
    assert seen > 500


def shared_quote(a, b, up):
    """Whether another depth takes the block out of a quote that others stand in: that would be two quotes."""
    blocks = list(a.blocks())
    n = next(n for n, x in enumerate(blocks) if x is b)
    def share(k):
        return 0 <= k < len(blocks) and any(p is q for p in blocks[k].quote for q in b.quote)
    return share(n + 1) or share(n - 1) and up < 0


ODD = ["---", "- b", "1. b\nc", "# t", "> q", "| a |", "```", "$$ a", "$$a$$", "%%c%%", "50 %% a", "<div>", "<br>", "^b1", "a\n---",
       "a\n- b\n# c", "a | b\n--- | ---", "x ^3", "[x] a", "[a]: b", "[^1]: n", "![[n]]", ":::variant#v1", "===", "\u00a0", "2. a"]


def test_inserting_removing_and_moving_a_block():
    seen = others = lost = 0
    rnd = random.Random(3)
    for s, a, where, k in edited_inputs():
        b = where[k]
        new = Block(None, "para", "Texte neuf.", depth=b.depth, quote=b.quote[:])
        where.insert(k, new)
        out = same_again(s, a)
        if not any(x in s for x in ("%%", "<!--", "$$", "{++", "{--", "{~~", "{==")) and not any(x.is_empty_callout for x in a.blocks()):
            for x in a.blocks():  # the characters of the others are still there
                if x._src and x._src.content and x._src.extra < 4 and s[: x._src.start].endswith("\n") and not x.raw.startswith("^"):
                    others += 1
                    lost += s[x._src.content : x._src.end].rstrip() not in out
        new.raw = rnd.choice(ODD)
        if rnd.random() < 0.3:
            new.kind = "item"
        same_again(s, a)
        del where[k]
        assert write_article(a) == s
        b.raw, raw = rnd.choice(ODD), b.raw
        if b.kind in ("para", "item", "heading") and b._src:
            segments, b.segments = b.segments, []
            same_again(s, a)
            b.segments = segments
        b.raw = raw
        up = rnd.choice((-1, 1))
        if not shared_quote(a, b, up):
            depth, b.depth = b.depth, max(0, b.depth + up)
            same_again(s, a)
            b.depth = depth
        assert write_article(a) == s
        del where[k]
        same_again(s, a)
        if b.is_empty_callout:
            continue
        other, n = rnd.choice(list(places(a)) or [(where, 0)])
        b.quote = other[n].quote[:] if other and isinstance(other[n], Block) else []  # a quote in two places would be two quotes
        if b.quote:
            b.depth = other[n].depth  # as would one of which a part stands in an item
        other.insert(n, b)
        same_again(s, a)
        seen += 1
    # a neighbour is written anew only where it would be read otherwise, as a paragraph above a new line ``-``
    assert seen > 300 and lost * 1000 < others, (lost, others)


ARTICLE = """---
id: x  # le code
tags: [a, b]
---
## Un {#scope}
Texte un.  ^b1


* a ^b2
   * dans a ^b3

     suite de a
* b ^b4

> [!NOTE]- Titre
>cité ^b5
>
> - c ^b6

^q1

:::variant#v1   label="A"

Texte ^b7
:::
```
code
```
^b8
## Deux {#materials}  ##

fin
"""


def edit(change):
    a = parse_article(ARTICLE)
    by_id = {b.id or b.raw: b for b in a.blocks()}
    change(a, by_id)
    out = write_article(a)
    assert model(parse_article(out)) == model(a)
    return out


@pytest.mark.parametrize("change,old,new", [
    (lambda a, b: setattr(b["b1"], "raw", "Autre."), "Texte un.  ^b1", "Autre. ^b1"),
    (lambda a, b: setattr(b["b3"], "raw", "neuf\nsuite"), "   * dans a ^b3", "   * neuf\n     suite ^b3"),
    (lambda a, b: setattr(b["suite de a"], "id", "b9"), "suite de a", "suite de a ^b9"),
    (lambda a, b: setattr(b["b4"], "task", "x"), "* b ^b4", "* [x] b ^b4"),
    (lambda a, b: setattr(b["b4"], "marker", "2."), "* b ^b4", "2. b ^b4"),
    (lambda a, b: setattr(b["b5"], "raw", "un\ndeux"), ">cité ^b5", ">un\n> deux ^b5"),
    (lambda a, b: setattr(b["b5"].quote[0], "title", "Autre"), "> [!NOTE]- Titre", "> [!NOTE]- Autre"),
    (lambda a, b: setattr(b["b5"].quote[0], "id", "q2"), "^q1", "^q2"),
    (lambda a, b: setattr(b["b5"].quote[0], "id", None), "\n\n^q1", ""),
    (lambda a, b: setattr(b["b8"], "id", "b10"), "```\ncode\n```\n^b8", "```\ncode\n```\n\n^b10"),
    (lambda a, b: next(a.divs()).attrs.update(sel=True), ':::variant#v1   label="A"', ':::variant#v1 label="A" sel'),
    (lambda a, b: setattr(a.rubrics[1], "title", "Trois"), "## Deux {#materials}  ##", "## Trois {#materials}"),
    (lambda a, b: setattr(a.rubrics[1], "id", "r1"), "## Deux {#materials}  ##", "## Deux {#materials} ^r1"),
    (lambda a, b: a.meta.update(tags=["c"], x="01.10"), "tags: [a, b]\n", "tags:\n- c\nx: '01.10'\n"),
    (lambda a, b: a.meta.pop("id"), "id: x  # le code\n", ""),
    (lambda a, b: a.rubrics[1].items.append(Block("b9", "table", "| a |\n| --- |")), "\nfin\n", "\nfin\n\n| a |\n| --- |\n\n^b9\n"),
    (lambda a, b: a.rubrics[0].items.insert(2, Block("b9", "item", "neuf", depth=1)),
     "* a ^b2\n   * dans a ^b3", "* a ^b2\n    - neuf ^b9\n   * dans a ^b3"),
    (lambda a, b: a.rubrics[0].items.insert(3, Block("b9", "item", "neuf", depth=1)),
     "   * dans a ^b3\n\n     suite de a", "   * dans a ^b3\n   - neuf ^b9\n\n     suite de a"),
    (lambda a, b: a.rubrics[0].items.insert(4, Block(None, "item", "neuf", marker="*")),
     "     suite de a\n* b", "     suite de a\n\n* neuf\n* b"),
    (lambda a, b: a.rubrics[0].items.remove(b["b1"]), "Texte un.  ^b1\n\n\n", "\n"),
])
def test_an_edit_changes_its_own_characters(change, old, new):
    assert ARTICLE.count(old) == 1
    assert edit(change) == ARTICLE.replace(old, new)


def test_what_would_be_read_otherwise_in_its_new_place():
    def without_first(text):
        a = body(text)
        del a.rubrics[0].items[0]
        return write_article(a).removeprefix("## D {#scope}\n\n")
    assert without_first("a\n>\n> [!note] b\n") == ">\n> [!note] b\n"
    assert without_first("a\n\n> [!note] b\n") == "> [!note] b\n"

    def filled(text):
        a = body(text)
        next(a.blocks()).raw = "a"
        return write_article(a).removeprefix("## D {#scope}\n\n")
    assert filled("- \n\n\tcode\n") == "- a\n\n```\ncode\n```\n"
    assert filled("- \n\n  > b\n\n  c\n") == "- a\n\n> b\n\n  c\n"
    assert without_first("a\n\n\tb\n") == "\tb\n"
    a = body("\ta\n\nb\n\n\tc\n")
    del a.rubrics[0].items[1]
    assert write_article(a) == "## D {#scope}\n\n\ta\n\n```\nc\n```\n"
    a = body("- a\n\nb\n\n  ## C {#materials}\n")
    del a.rubrics[0].items[1]
    assert write_article(a) == "## D {#scope}\n\n- a\n\n## C {#materials}\n"
    a = parse_article("a\n\n---\n\n---\n")
    del a.rubrics[0].items[0]
    assert write_article(a) == "\n---\n\n---\n"
    assert filled("- 3. b\n") == "- a\n\n  3. b\n"
    assert filled("- 1. b\n") == "- a\n  1. b\n"


def test_moving_blocks():
    def swap(a, b):
        items = a.rubrics[0].items
        items.insert(0, items.pop(items.index(b["b4"])))
    out = edit(swap)
    assert "## Un {#scope}\n\n* b ^b4\n\nTexte un.  ^b1\n\n\n* a ^b2\n" in out

    def out_of_the_quote(a, b):
        b["b5"].quote = []
    assert "\n\ncité ^b5\n\n> [!NOTE]- Titre\n> - c ^b6\n\n^q1\n" in edit(out_of_the_quote)

    def deeper(a, b):
        b["b4"].depth = 1
    assert "     suite de a\n   * b ^b4\n" in edit(deeper)  # beside the other item of that depth


def test_a_block_copied_to_another_article_is_written_whole():
    a, b = parse_article(ARTICLE), body("Texte.\n")
    for x in a.rubrics[0].items[4:8]:
        b.rubrics[0].items.append(copy.deepcopy(x))
    out = write_article(b)
    assert out.startswith("## D {#scope}\n\nTexte.\n\n* b ^b4\n")
    assert [x.id for x in read(out).blocks()][1:3] == ["b4", "b5"]


def test_what_follows_a_block_never_closed():
    for text, closed in (("```\na", "```\na\n```"), ("%% a", "%% a\n%%"), ("Un %% a\n\nb", "Un %% a\n\nb\n%%"), ("<pre>\na", "<pre>\na\n</pre>")):
        a = body(text)
        a.rubrics[0].items.append(Block("b1", "para", "Fin."))
        assert write_article(a) == f"## D {{#scope}}\n\n{closed}\n\nFin. ^b1\n"


def test_an_article_made_in_memory():
    q, inner = Quote("note", "-", "Titre", id="q1"), Quote()
    a = Article({"id": "x"}, [
        Rubric(None, "", 0, items=[Block(None, "heading", "Un", level=1)]),
        Rubric("scope", "Description", 2, ["annexe"], [
            Block("b1", "item", "un"),
            Block("b2", "item", "deux", marker="1.", number=1, depth=1),
            Block("b3", "para", "suite", depth=2),
            Block("b4", "item", "trois", task="x"),
            Block("b5", "code", "```\na\n\nb\n```", depth=1),
            Block("b6", "para", "cité", quote=[q]),
            Block("b7", "item", "point\nsuite", quote=[q, inner]),
            Block(None, "para", "", quote=[Quote("warning")]),
            Block(None, "footnote", "note\nsuite", label="1"),
            Block(None, "rule", "---"),
        ], id="r1"),
        Rubric(None, "Libre", 3),
    ])
    want = """---
id: x
---

# Un

## Description {#scope .annexe} ^r1

- un ^b1
    1. deux ^b2

        suite ^b3

- [x] trois ^b4

    ```
    a

    b
    ```

    ^b5

> [!note]- Titre
> cité ^b6
>
> > - point
> >   suite ^b7

^q1

> [!warning]

[^1]: note
    suite

---

### Libre
"""
    assert write_article(a) == want
    assert model(parse_article(want)) == model(a)


def test_a_selection_in_a_quoted_item():
    a = body("> * Classe {choice#c1: o1=a | o2=b} ^b1\n>  * autre ^b2\n")
    c = next(a.choices())
    assert isinstance(c, Choice)
    c.sel = ["o2"]
    assert write_article(a) == "## D {#scope}\n\n> * Classe {choice#c1 sel=o2: o1=a | o2=b} ^b1\n>  * autre ^b2\n"


def test_saving_keeps_what_was_not_edited(tmp_path):
    path = tmp_path / "a.fr.md"
    path.write_text(ARTICLE, encoding="utf-8", newline="\n")
    a = load_article(path)
    a.meta["id"] = "z"
    save_article(a)
    assert path.read_text(encoding="utf-8") == ARTICLE.replace("id: x  # le code", "id: z  # le code")


def test_new_ids():
    a = body("Un. ^mon-id\n\nDeux. ^b4\n\n> a\n\n^b7\n\n---\n\n%% c %%\n\n[^1]: n\n\n- - x\n")
    assert ensure_block_ids(a) == ["b8", "b9"]
    assert write_article(a) == "## D {#scope}\n\nUn. ^mon-id\n\nDeux. ^b4\n\n> a ^b8\n\n^b7\n\n---\n\n%% c %%\n\n[^1]: n\n\n- - x ^b9\n"


# --- reading ----------------------------------------------------------------------


@pytest.mark.parametrize("text,want", [
    # an image under a paragraph, ids directly under their block
    ("Un.\n![a](b.png) ^b1\nDeux.", [("para", "Un.", 0, None), ("figure", "![a](b.png)", 0, "b1"), ("para", "Deux.", 0, None)]),
    ("```\na\n```\n^b1", [("code", "```\na\n```", 0, "b1")]),
    ("$$\na\n$$\n^b1", [("math", "$$\na\n$$", 0, "b1")]),
    ("<div>\na\n^b1\nb", [("html", "<div>\na", 0, "b1"), ("para", "b", 0, None)]),
    ("- > a", [("item", "", 0, None), ("para", "a", 1, None)]),
    ("- # a", [("item", "", 0, None), ("heading", "a", 1, None)]),
    ("- ```\n  a\n  ```", [("item", "", 0, None), ("code", "```\na\n```", 1, None)]),
    ("<?a\n\nb?>", [("html", "<?a\n\nb?>", 0, None)]),
    # tabs
    ("-\ta\n\n\tb", [("item", "a", 0, None), ("para", "b", 1, None)]),
    ("\tcode\n\t\tb", [("code", "\tcode\n\t\tb", 0, None)]),
    (">\t\tcode", [("code", "  \tcode", 0, None)]),
    # lists
    ("- ^b1\n- b", [("item", "", 0, "b1"), ("item", "b", 0, None)]),
    ("-\n  a\n-\n\n  b", [("item", "a", 0, None), ("item", "", 0, None), ("para", "b", 0, None)]),
    ("- a\n  # T\n  b", [("item", "a", 0, None), ("heading", "T", 1, None), ("para", "b", 1, None)]),
    ("- a\n  ---\n- b\n\n---", [("item", "", 0, None), ("heading", "a", 1, None), ("item", "b", 0, None), ("rule", "---", 0, None)]),
    ("- a\n---", [("item", "a", 0, None), ("rule", "---", 0, None)]),
    ("- a | b\n  --- | ---\n  c | d", [("item", "", 0, None), ("table", "a | b\n--- | ---\nc | d", 1, None)]),
    ("- | a |", [("item", "| a |", 0, None)]),
    # tables
    ("Un\na | b\n--- | ---", [("para", "Un", 0, None), ("table", "a | b\n--- | ---", 0, None)]),
    ("a | b\n---", [("para", "Un", 0, None)][:0]),
    ("| a |\ntexte", [("table", "| a |", 0, None), ("para", "texte", 0, None)]),
    ("| a |\n| - |\n- b", [("table", "| a |\n| - |", 0, None), ("item", "b", 0, None)]),
    # ids
    ("Un.\n^b1", [("para", "Un.\n^b1", 0, None)]),
    ("| a |\n\n^b1\n\n^b2", [("table", "| a |", 0, "b1"), ("para", "^b2", 0, None)]),
    (r"Un. \^b1", [("para", r"Un. \^b1", 0, None)]),
    # comments
    ("%% a %% %% b %%\nUn.", [("comment", "%% a %% %% b %%", 0, None), ("para", "Un.", 0, None)]),
    ("%%\na\n%% Un.\nDeux.", [("comment", "%%\na\n%%", 0, None), ("para", "Un.\nDeux.", 0, None)]),
    ("Un %% a\n\n- b %% deux\n\nTrois.", [("para", "Un %% a\n\n- b %% deux", 0, None), ("para", "Trois.", 0, None)]),
    # formulas
    ("$$ sans fin\n\nUn.", [("para", "$$ sans fin", 0, None), ("para", "Un.", 0, None)]),
    ("$$a$$ texte", [("para", "$$a$$ texte", 0, None)]),
    # footnotes
    ("[^1]: a\nb\n\n    c\n\nd", [("footnote", "a\nb\n\nc", 0, None), ("para", "d", 0, None)]),
])
def test_reading(text, want):
    if want:
        assert shape(text) == want
    assert write_article(body(text)) == "## D {#scope}\n\n" + text


def test_containers_of_quotes_in_lists():
    a = body("- a\n\n  > un\n  >\n  > - b\n  >   > deux\n\n  ^q1\n- c\n")
    blocks = list(a.blocks())
    assert [(b.raw, b.depth, len(b.quote)) for b in blocks] == [("a", 0, 0), ("un", 1, 1), ("b", 1, 1), ("deux", 2, 2), ("c", 0, 0)]
    assert blocks[1].quote[0].id == "q1" and blocks[3].quote[0] is blocks[1].quote[0]


def test_rubric_ids_and_titles():
    a = parse_article("## Un {#a.b .c} ^b1\n\n### Deux ^b2\n\n## {#seul}\n\n##\n\n## C\\# {#x} ##\n")
    assert [(r.title, r.key, r.classes, r.id) for r in a.rubrics] == [
        ("Un", "a.b", ["c"], "b1"), ("Deux", None, [], "b2"), ("", "seul", [], None), ("", None, [], None), ("C\\#", "x", [], None)]


@pytest.mark.parametrize("text,line,blocks", [
    ("## D\n\nUn.\n\n%%\n\n## Caché\n", 5, ["Un.", "%%\n\n## Caché"]),
    ("## D\n\nUn <!-- a\n\n> b ^b1\n", 3, ["Un <!-- a\n\n> b ^b1"]),
    ("## D\n\n> Un\n> deux %% a\n\n## Caché\n", 4, ["Un\ndeux %% a\n\n## Caché"]),
    ("## D %% a\n\nCaché.\n\n- b\n", 1, ["\nCaché.\n\n- b"]),
    ("## D\n\n| a %% b |\n| c |\n\n:::\n", 3, ["| a %% b |", "| c |\n\n:::"]),
    ("## D\n\nUn `%%` \\%% deux %%a%%.\n", None, ["Un `%%` \\%% deux %%a%%."]),
])
def test_a_comment_never_closed_hides_the_rest(text, line, blocks):
    a = parse_article(text)
    assert a.open_comment == line
    assert [b.raw for b in a.blocks()] == blocks and len(a.rubrics) == 1
    assert write_article(a) == text


@pytest.mark.parametrize("text,line,message", [
    ("Un.\n\n- a\n  :::variant#v1\n", 4, "div inside a list item"),
    ("> :::optional#x1\n", 1, "div inside a quote or callout"),
    (":::variant#v1 a=\n:::\n", 1, "malformed div attributes"),
    ("Un.\n\n| a | {fill#f1: b |\n", 3, "unclosed '{'"),
    ("| {choice#c1: o1=a | o2=b} |\n", 1, r"in a table, write \|"),
    ("> Un\n> {fill#f1 b}\n", 2, "fill needs ': hint'"),
    ("Un {++a\n\n~~~\n{fill#\n~~~\n", 1, "no closing '++}'"),
])
def test_errors(text, line, message):
    with pytest.raises(ArticleError) as e:
        parse_article(text)
    assert e.value.line == line and message in str(e.value)


def test_an_obsidian_note_is_read_without_error():
    text = "---\n\nUn {b} et [[lien\n\n:::note\n\n#### Titre {#x}\n\n1986\\. Fin }\n:::\n"
    assert write_article(parse_article(text)) == text


def test_lines_of_the_elements():
    a = parse_article(ARTICLE)
    assert [b.line for b in a.blocks()] == [6, 9, 10, 12, 13, 16, 18, 24, 26, 32]
    assert [r.line for r in a.rubrics] == [5, 30] and next(a.divs()).line == 22
    assert next(b for b in a.blocks() if b.id == "b5").quote[0].line == 15
    assert Block(None, "para", "x").line is None


def test_text_of_a_segment():
    assert next(body("a {b} c").blocks()).segments == [Text("a {b} c")]


def test_the_text_of_a_heading_block_is_read():
    a = body("#### Titre {fill#f1: x} {ref#r1}\n\n> ## Autre *a*\n")
    assert [f.id for f in a._segments(Fill)] == ["f1"]
    assert [b.segments[0] for b in a.blocks()] == [Text("Titre "), Text("Autre *a*")]


@pytest.mark.parametrize("text,line", [
    ("#### Titre {fill#f1\n", 3), ("## Titre {++a\n", 3), ("Titre\nsur {++deux\n---\n", 4), ("| a |\n| {++b |\n", 4),
])
def test_malformed_notation_in_headings_and_tables(text, line):
    with pytest.raises(ArticleError) as e:
        body(text)
    assert e.value.line == line


def test_a_mark_that_ends_in_a_later_heading_or_cell_is_text():
    for text in ("Un {++a\n\n#### b++}\n", "#### a {--b\n\nc--}\n", "| {++a | b++} |\n"):
        assert write_article(body(text)) == "## D {#scope}\n\n" + text


def test_a_selection_beside_the_half_of_a_mark():
    a = body("a {fill#f1: x} {++neuf\n\n{fill#f2: y} suite++} b\n")
    for f in a._segments(Fill):
        f.value = "9"
    assert write_article(a) == "## D {#scope}\n\na {fill#f1=9: x} {++neuf\n\n{fill#f2=9: y} suite++} b\n"


def test_no_id_after_a_comment_never_closed():
    for text in ("50 %% a\n", "- 50 <!-- a\n", "| a %% b |\n"):
        a = body(text)
        assert ensure_block_ids(a) == [] and write_article(a) == "## D {#scope}\n\n" + text
    assert ensure_block_ids(body("a %% b\nc %% d\n\n| `%%` |\n")) == ["b1", "b2"]


def test_new_text_with_a_comment_never_closed_does_not_hide_the_rest():
    a = body("Un.\n\n#### T\n\nDeux.\n")
    items = a.rubrics[0].items
    items[0].raw, items[0].id = "50 %% a", "b1"
    items[1].raw, items[1].segments = "T <!-- a", []
    assert write_article(a) == "## D {#scope}\n\n50 %% a%% ^b1\n\n#### T <!-- a-->\n\nDeux.\n"


def test_fields_that_follow_from_raw():
    a = body("```md\na\n```\n\n[a]: /u\n")
    code_block, definition = a.blocks()
    for b, field in ((code_block, "info"), (definition, "label")):
        old = getattr(b, field)
        setattr(b, field, "autre")
        with pytest.raises(ValueError, match=field):
            write_article(a)
        setattr(b, field, old)
    code_block.info = None
    with pytest.raises(ValueError, match="info"):
        write_article(a)
    code_block.raw, code_block.info = "```py\na\n```", "py"
    definition.raw, definition.label = "[b]: /u", "b"
    assert write_article(a) == "## D {#scope}\n\n```py\na\n```\n\n[b]: /u\n"
    a.rubrics[0].items.append(Block(None, "code", "```\nb\n```", info="py"))
    with pytest.raises(ValueError, match="info"):
        write_article(a)


def test_a_closing_div_line_as_text():
    a = parse_article(":::variant#v1\n\nUn.\n\n:::\n")
    a.rubrics[0].items[0].blocks.append(Block(None, "para", "a\n:::\nb"))
    a.rubrics[0].items.append(Block(None, "para", ":::"))
    assert write_article(a) == ":::variant#v1\n\nUn.\n\na\n\\:::\nb\n\n:::\n\n:::\n"


def test_an_underlined_title_that_would_name_the_quote_before_it():
    a = body("> a\n\nb\n\n^x\n---\n\n> c\n\nd\n\n^y\n===\n")
    del a.rubrics[0].items[1], a.rubrics[1].items[1]
    assert write_article(a) == "## D {#scope}\n\n> a\n\n## \\^x\n\n> c\n\n# \\^y\n"


def test_code_without_an_end_and_one_empty_line():
    a = body("> ```\n\n```\n\n")
    code_block = a.rubrics[0].items[0]
    code_block.quote = []
    assert [b.raw for b in read(write_article(a)).blocks()] == ["```\n```", "```"]


def test_a_table_whose_first_row_would_open_a_block_gets_a_pipe():
    a = body("Un.\n2. | b\n--- | ---\n")
    table = a.rubrics[0].items[-1]
    assert table.kind == "table"
    a.rubrics[0].items = [table]
    assert write_article(a) == "## D {#scope}\n\n| 2. | b\n--- | ---\n"


def test_a_paragraph_after_a_new_one_keeps_the_blanks_of_its_lines():
    a = body("Un.\n\nDeux\n    | a | b |\n    - c\n")
    a.rubrics[0].items.insert(1, Block(None, "para", "Neuf."))
    assert write_article(a) == "## D {#scope}\n\nUn.\n\nNeuf.\n\nDeux\n    | a | b |\n    - c\n"


def test_a_paragraph_with_a_blank_line_is_refused():
    for kind in ("para", "item"):
        a = body("Un.\n")
        a.rubrics[0].items.append(Block(None, kind, "x\n\ny"))
        with pytest.raises(ValueError, match="blank line"):
            write_article(a)
        a.rubrics[0].items[1].raw = "x %%c\n\nd%% y"
        assert [b.raw for b in read(write_article(a)).blocks()] == ["Un.", "x %%c\n\nd%% y"]


def test_indented_code_that_would_become_text():
    a = body("-\n- b\n\n        code\n")
    del a.rubrics[0].items[1]
    assert write_article(a) == "## D {#scope}\n\n-\n  code\n"  # the first text in an empty item becomes its own
    a = body("Un.\n\n    code\n")
    a.rubrics[0].items.insert(1, Block(None, "item", "a"))
    assert write_article(a) == "## D {#scope}\n\nUn.\n\n- a\n\n```\ncode\n```\n"
    a = body("> [!note] T\n> a\n>\n>     code\n")
    del a.rubrics[0].items[0]
    assert write_article(a) == "## D {#scope}\n\n> [!note] T\n> ```\n> code\n> ```\n"
    a = body("\tcode\n")
    a.rubrics[0].items[0].quote = [Quote()]
    assert [b.kind for b in read(write_article(a)).blocks()] == ["code"]


def test_a_rubric_title_that_ends_like_syntax():
    a = body("Un.\n")
    r = a.rubrics[0]
    for title, key, want in (("C #", None, "## C \\#"), ("C #", "x", "## C # {#x}"), ("C {#y}", None, "## C \\{#y}"),
                             ("C ^b1", None, "## C \\^b1"), ("a\nb", "x", "## a b {#x}")):
        r.title, r.key = title, key
        assert write_article(a) == want + "\n\nUn.\n"


@pytest.mark.parametrize("unit", [
    ">", "> ", "- ", "- a\n", "[", "[[", "`", "` ", "`` ` ", "%%", "%%a", "<!--", "{", "{++", "{++a ", "{~~", "#", "# a %%\n", "$$\n", "|",
    "a %%b%%\n", "`` %%\n", "[a]: b\n", "[a]:\n", "a {++\n", "\\", "\n", " ", "\t", "<a ", "*", "=", "_ ", "> - ", "1. > "])
def test_reading_time_grows_with_the_length_only(unit):
    # A tenth of the 1 MB named there, with a wide margin: what is quadratic takes minutes
    text = unit * (100_000 // len(unit))
    start = time.perf_counter()
    read(text)
    assert time.perf_counter() - start < 5


def test_quotes_and_items_have_a_deepest_level():
    text = "> - " * 25_000 + "x\n"
    start = time.perf_counter()
    a = parse_article(text)
    assert max(b.depth + len(b.quote) for b in a.blocks()) == 99  # around it, itself the hundredth
    assert write_article(a) == text
    list(a.blocks())[-1].raw += " y"
    assert write_article(a).replace("\\", "") == text[:-1] + " y\n"  # with a backslash that is not needed there
    assert time.perf_counter() - start < 5


def test_long_lines_with_blanks_and_deep_lists():
    for text in ("## a" + " " * 100_000 + "x {#k}", "[" + "a" * 100_000, "".join("  " * n + "- a\n" for n in range(300))):
        start = time.perf_counter()
        assert write_article(parse_article(text)) == text
        assert time.perf_counter() - start < 5


def test_an_empty_callout_moved_into_a_list():
    a = body("- Un.\n\n> [!note] T\n\n\t## A\n")
    b = list(a.blocks())[1]
    assert b.is_empty_callout
    b.depth = 1
    assert model(read(write_article(a))) == model(a)
    a = body("- Un.\n- Deux.\n>\n\n  > [!note] T\n")
    list(a.blocks())[2].depth = 1
    assert write_article(a) == "## D {#scope}\n\n- Un.\n- Deux.\n\n  > [!note] T\n"


def test_an_escape_that_would_complete_a_link_definition():
    a = body("Un.\n")
    a.rubrics[0].items.append(Block(None, "para", "[b]:\n--"))
    assert model(read(write_article(a))) == model(a)
