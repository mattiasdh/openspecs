# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

from pathlib import Path

import pytest

from openspecs_import.article import (
    Article,
    ArticleError,
    Block,
    Div,
    Rubric,
    ensure_block_ids,
    load_article,
    parse_article,
    save_article,
    write_article,
)
from openspecs_import.inline import Choice, Fill, Measure, Prop, Ref, Text
from openspecs_import.measures import measures

FIX = Path(__file__).parent / "fixtures"
BASE = FIX / "base_31-12-2.fr.md"
PROJECT = FIX / "project_4-2-3.fr.md"


def base_text() -> str:
    return BASE.read_text(encoding="utf-8")


def project_text() -> str:
    return PROJECT.read_text(encoding="utf-8")


# --- plan tests -------------------------------------------------------------


def test_parse_base_fixture():
    a = parse_article(base_text())
    assert [r.key for r in a.rubrics] == [
        "scope", "location", "materials", "materials.general", "materials.extra",
        "execution", "measure", "help",
    ]
    assert [r.level for r in a.rubrics] == [2, 2, 2, 3, 3, 2, 2, 2]
    help_ = a.rubrics[-1]
    assert help_.title == "Aide (non imprimée)"
    assert help_.classes == ["noprint"]
    assert all(r.classes == [] for r in a.rubrics[:-1])

    general = a.rubrics[3]
    variants = [i for i in general.items if isinstance(i, Div) and i.kind == "variant"]
    assert [v.id for v in variants] == ["v1", "v2"]
    v1 = variants[0]
    assert v1.attrs == {"label": "Argile expansée", "default": True}
    assert [b.id for b in v1.blocks] == ["b5", "b7"]
    assert isinstance(v1.blocks[1].segments[1], Ref)

    assert a.block_ids() == [
        "b1", "b13", "b2", "b5", "b7", "b6", "b10", "b11", "b12", "b14", "b15",
        "b3", "b4", "b9", "b8", "b17", "b18", "b16",
    ]
    assert a.meta["id"] == "cctb:147355"
    assert a.meta["edition"] == "01.13"
    assert list(a.meta)[-1] == "x-totem"
    assert measures(a)[1] == Measure(
        "m2", "Volume net de béton léger", {"unit": "m3", "nature": "QF"}, ["v2"])


def test_roundtrip_fixtures():
    for s in (base_text(), project_text()):
        assert write_article(parse_article(s)) == s


def test_ensure_block_ids_keeps_existing():
    s = base_text().replace(" ^b5\n", "\n")
    a = parse_article(s)
    before = a.block_ids()
    assert "b5" not in before
    new = ensure_block_ids(a)
    assert new == ["b19"]  # max existing is b18
    after = a.block_ids()
    assert after == ["b1", "b13", "b2", "b19", "b7", "b6", "b10", "b11", "b12",
                     "b14", "b15", "b3", "b4", "b9", "b8", "b17", "b18", "b16"]
    assert ensure_block_ids(a) == []
    assert "Le béton léger à base d'argile expansée répond à la classe" in write_article(a)
    assert " ^b17\n" in write_article(a)


def test_list_items_and_tables():
    a = parse_article(base_text())
    extra = a.rubrics[4]
    kinds = [(b.kind, b.id) for b in extra.items]
    assert kinds == [("item", "b10"), ("item", "b11"), ("item", "b12"),
                     ("table", "b14"), ("figure", "b15")]
    item = extra.items[0]
    assert item.raw.startswith("{prop#p3: ")
    assert not item.raw.startswith("- ")
    assert isinstance(item.segments[0], Prop)
    table = extra.items[3]
    assert table.raw == "| Classe | Résistance au feu |\n|---|---|\n| A | R 15 / R 30 |"
    assert table.segments == []
    fig = extra.items[4]
    assert fig.raw == "![Coupe type](img/31-12-2-coupe.png)"
    assert fig.segments == []


def test_text_before_first_rubric_stands_in_a_rubric_without_heading():
    s = "---\nid: x\n---\n\nStray text.\n\n## Description {#scope}\n\nOk. ^b1\n"
    a = parse_article(s)
    assert [(r.key, r.level, [b.raw for b in r.items]) for r in a.rubrics] == [
        (None, 0, ["Stray text."]), ("scope", 2, ["Ok."])]
    assert write_article(a) == s


# --- project fixture -----------------------------------------------------------


def test_parse_project_fixture():
    a = parse_article(project_text())
    assert a.meta["project_number"] == "4.2.3"
    assert a.meta["base_commit"] == "8f2c1e4"
    divs = list(a.divs())
    assert [(d.kind, d.id) for d in divs] == [
        ("variant", "v1"), ("variant", "v2"), ("variant", "v3"),
        ("optional", "x1"), ("optional", "x2"),
    ]
    assert divs[2].attrs == {"added": True, "label": "Granulats de liège", "sel": True}
    assert divs[3].attrs == {"keep": True}
    assert divs[4].attrs == {"drop": True}
    c1 = next(c for c in a.choices() if c.id == "c1")
    assert c1.sel == ["o3"] and c1.options[2].added
    p5 = next(p for p in a.props() if p.id == "p5")
    assert p5.fill and p5.value == "50"
    assert [f.value for f in a._segments(Fill)] == ["40"]


def test_helpers():
    a = parse_article(base_text())
    assert [c.id for c in a.choices()] == ["c1", "c2", "c3"]
    assert [p.id for p in a.props()] == ["p3", "p4", "p5"]  # {prop#p3} ref excluded
    assert [f.id for f in a._segments(Fill)] == ["f1"]
    assert [b.id for b in a.blocks()][:3] == ["b1", "b13", "b2"]


def test_escapes_kept_in_raw():
    a = parse_article(base_text())
    b4 = next(b for b in a.blocks() if b.id == "b4")
    assert b4.raw == r"Les accolades littérales \{x\} restent du texte."
    assert b4.segments == [Text("Les accolades littérales {x} restent du texte.")]


# --- writer ------------------------------------------------------------------


def test_segment_edit_is_written():
    a = parse_article(base_text())
    b2 = next(b for b in a.blocks() if b.id == "b2")
    c1 = b2.segments[1]
    assert isinstance(c1, Choice)
    c1.sel = ["o2"]
    out = write_article(a)
    assert "{choice#c1 sel=o2: o1=argile expansée* | o2=chanvre" in out
    assert write_article(parse_article(out)) == out


def test_build_from_model():
    a = Article(
        meta={"id": "x1", "lang": "fr"},
        rubrics=[
            Rubric("scope", "Description", 2, [], [
                Block("b1", "para", "", [Text("Texte "), Fill("f1", "hint")]),
            ]),
            Rubric("help", "Aide", 2, ["noprint"], [
                Div("optional", "x1", {"drop": True}, [Block(None, "item", "Un point.", [])]),
            ]),
        ],
    )
    out = write_article(a)
    assert out == (
        "---\nid: x1\nlang: fr\n---\n\n"
        "## Description {#scope}\n\nTexte {fill#f1: hint} ^b1\n\n"
        "## Aide {#help .noprint}\n\n:::optional#x1 drop\n\n- Un point.\n\n:::\n"
    )


def test_non_canonical_layout_is_kept():
    s = (
        "---\nid: x\n---\n"
        "## Description {#scope}\n"
        "Ligne un ^b1\n"
        "\n\n\n"
        "- a ^b2\n\n- b ^b3\n"
        ":::optional#x1\nDedans ^b4\n:::\n"
        "| a |\n|---|\n^b5\n"
        "## Aide {#help}\nFin ^b6"
    )
    a = parse_article(s)
    assert [b.id for b in a.blocks()] == ["b1", "b2", "b3", "b4", "b5", "b6"]
    assert write_article(a) == s


def test_crlf_and_no_front_matter():
    a = parse_article("## Description {#scope}\r\n\r\nTexte. ^b1\r\n")
    assert a.meta == {}
    assert write_article(a) == "## Description {#scope}\n\nTexte. ^b1\n"


def test_multiline_paragraph_and_item_continuation():
    s = "## D {#scope}\n\nLigne un\nligne deux ^b1\n\n- point\n  suite ^b2\n"
    a = parse_article(s)
    b1, b2 = a.rubrics[0].items
    assert b1.raw == "Ligne un\nligne deux" and b1.id == "b1"
    assert b2.kind == "item" and b2.raw == "point\nsuite" and b2.id == "b2"
    assert write_article(a) == s


def test_div_attrs_unknown_and_quoted_label():
    s = '## D {#scope}\n\n:::variant#v1 label="Dit \\"x\\"" default foo=bar\n\nT ^b1\n\n:::\n'
    a = parse_article(s)
    d = a.rubrics[0].items[0]
    assert d.attrs == {"label": 'Dit "x"', "default": True, "foo": "bar"}
    assert write_article(a) == s


def test_load_save(tmp_path):
    a = load_article(BASE)
    assert a.path == BASE
    out = tmp_path / "a.fr.md"
    save_article(a, out)
    assert out.read_text(encoding="utf-8") == base_text()


# --- errors --------------------------------------------------------------------


@pytest.mark.parametrize("s,line", [
    ("## D {#scope}\n\n:::optional#x1\n\nT ^b1\n", 3),                        # unclosed
    ("## D {#scope}\n\n:::optional#x1\n\n:::variant#v1\n\n:::\n", 5),         # nested
    ("## D {#scope}\n\n:::optional#x1\n\n## E {#execution}\n\n:::\n", 5),     # heading in div
    ("## D {#scope}\n\n:::variant#\n\nT\n\n:::\n", 3),                        # div without id
    ("## D {#scope}\n\nOk.\n\nLine {choice#c1: o1=a\nmore ^b1\n", 5),         # inline error
    ("## D {#scope}\n\nLigne\nx {choice#c1 o1=a} ^b1\n", 4),                 # inline, 2nd line
    ("---\nid: [x\n---\n", 2),                                               # bad yaml
    ("---\nid: x\nid: y\n---\n", 3),                                          # key given twice
    ("---\nid: x\ny:\n  a: 1\n  a: 2\n---\n", 5),                            # also in a nested value
    ("---\nid: &a [*a]\n---\n", 2),                                         # a value that holds itself
])
def test_errors(s, line):
    with pytest.raises(ArticleError) as e:
        parse_article(s)
    assert e.value.line == line
    assert isinstance(e.value, ValueError)


@pytest.mark.parametrize("s,expected", [
    ("## D {#scope}\n\n:::\n", [("para", ":::")]),                             # closes nothing
    ("## D {#scope}\n\n:::weird#x1\n\nT\n", [("para", ":::weird#x1"), ("para", "T")]),
    ("#### D {#scope}\n", [("heading", "D {#scope}")]),
    ("---\nid: x\n", [("rule", "---"), ("para", "id: x")]),                   # never closed: no front matter
])
def test_other_markdown_is_readable(s, expected):
    a = parse_article(s)
    assert [(b.kind, b.raw) for b in a.blocks()] == expected
    assert write_article(a) == s


@pytest.mark.parametrize("s,title", [("## D {#Bad Key}\n", "D {#Bad Key}"), ("## D\n", "D")])
def test_heading_without_a_key(s, title):
    a = parse_article(s)
    assert [(r.key, r.title, r.level) for r in a.rubrics] == [(None, title, 2)]
    assert write_article(a) == s


def test_frontmatter_unquoted_numeric_looking_loads_as_str():
    a = parse_article("---\nparent: 31.10\nedition: 01.10\ncode: 31.12.2\n---\n\n## T {#k}\n\nText. ^b1\n")
    assert a.meta == {"parent": "31.10", "edition": "01.10", "code": "31.12.2"}
    assert all(isinstance(v, str) for v in a.meta.values())


def test_frontmatter_writer_quotes_numeric_looking_strings():
    s = "---\nparent: 31.10\nedition: 01.10\ncode: 31.12.2\n---\n\n## T {#k}\n\nText. ^b1\n"
    a = parse_article(s)
    assert write_article(a) == s             # what was not edited keeps its characters
    out = write_article(Article(dict(a.meta), a.rubrics))
    assert "parent: '31.10'\n" in out and "edition: '01.10'\n" in out
    assert "code: 31.12.2\n" in out          # not a number for any tool: stays plain
    assert write_article(parse_article(out)) == out


_AMBIGUOUS = [
    "31.10", "01.13", "2025", "1e3", "1E-3", "0o17", "0x1F", ".5", "-3", "+1.5", "1_000",
    "1:30", "2025-12-11", "2025-12-11 10:00:00", ".inf", ".nan",
    "yes", "no", "on", "off", "true", "false", "True", "null", "~", "y", "n",
]


def test_frontmatter_safe_load_gives_same_strings():
    import yaml

    meta = {f"k{i}": v for i, v in enumerate(_AMBIGUOUS)}
    meta["plain"] = "31.12.2"
    out = write_article(Article(meta, []))
    fm = out.split("---\n")[1]
    assert yaml.safe_load(fm) == meta
    assert parse_article(out).meta == meta


def test_frontmatter_typed_values_stay_numbers():
    import yaml

    out = write_article(Article({"num": 3, "f": 1.5, "b": True, "z": None}, []))
    assert "num: 3\n" in out and "f: 1.5\n" in out and "b: true\n" in out
    assert yaml.safe_load(out.split("---\n")[1]) == {"num": 3, "f": 1.5, "b": True, "z": ""}
    # read, every scalar is text but true and false (rules, sections 2 and 12.12)
    assert parse_article(out).meta == {"num": "3", "f": "1.5", "b": True, "z": ""}


def test_frontmatter_scalars_are_text_but_true_and_false():
    a = parse_article("---\nx: true\ny: null\nz:\nb: 'false'\nt: !foo x\n---\n\n## T {#k}\n\nA. ^b1\n")
    assert a.meta == {"x": True, "y": "null", "z": "", "b": "false", "t": "x"}


@pytest.mark.parametrize("s", ["---\n- a\n---\n", "---\nFoo\n---\nBar\n", "---\n*a* b\n---\n", "---\n[^1]: f\n---\n",
                               "---\n" + "[" * 5000 + "\n---\n"])
def test_two_rules_with_text_between_are_no_front_matter(s):
    a = parse_article(s)
    assert a.meta == {} and next(a.blocks()).kind == "rule" and write_article(a) == s
    a.meta["id"] = "x"
    assert write_article(a) == "---\nid: x\n---\n\n" + s


def test_two_rules_that_an_edit_puts_first_do_not_become_front_matter():
    a = parse_article("a\n\n---\n\nid: x\n\n---\n")
    del a.rubrics[0].items[0]
    out = write_article(a)
    assert parse_article(out).meta == {} and out.startswith("\n---\n")


def _para(a):
    return next(b for b in a.blocks() if b.id == "b1")


def test_raw_only_edit_is_written():
    a = parse_article("## T {#k}\n\nOld text. ^b1\n")
    _para(a).raw = "New text."
    assert "New text. ^b1" in write_article(a)


def test_segments_only_edit_is_written():
    a = parse_article("## T {#k}\n\nOld text. ^b1\n")
    _para(a).segments = [Text("Other.")]
    assert "Other. ^b1" in write_article(a)


def test_raw_and_segments_disagree_raises():
    a = parse_article("## T {#k}\n\nOld text. ^b1\n")
    b = _para(a)
    b.raw = "New text."
    b.segments = [Text("Other.")]
    with pytest.raises(ValueError):
        write_article(a)


def test_raw_and_segments_edited_consistently():
    a = parse_article("## T {#k}\n\nOld text. ^b1\n")
    b = _para(a)
    b.raw = "New text."
    b.segments = [Text("New text.")]
    assert "New text. ^b1" in write_article(a)


def test_trailing_caret_number_is_an_id_unless_escaped():
    a = parse_article("## T {#k}\n\n10 \\^3\n\nAnd ^b7\n\n10 ^3\n")
    bs = list(a.blocks())
    assert bs[0].id is None and bs[0].raw == "10 \\^3"
    assert bs[2].id == "3" and bs[2].raw == "10"
    assert bs[1].id == "b7" and bs[1].raw == "And"


# --- CriticMarkup marks ---------------------------------------------------------

CRITIC_ART = """---
id: t:1
lang: fr
---

## Description {#scope}

Texte {author="Editor" date="2026-12-15"++ajouté {fill#ep: épaisseur | unit=mm}++}{>>clarté<<} fin. ^b1

- {~~ancien~>nouveau~~} item ^b2
- {--retiré--} \\{littéral\\} ^b3

## Titre {++marqué++} {#execution}

| a | {==b==} |
|---|---|

^b4
"""


def test_an_edit_of_the_front_matter_keeps_the_comments():
    text = ("---\n# un\nid: a\nproject_number: '1' # deux\n\n# trois\nproject_status: draft\ntags:\n- x\n# quatre\nlang: fr\n"
            "# cinq\n---\n\nT ^b1\n")
    a = parse_article(text)
    a.meta["project_number"], a.meta["lang"] = "2", "nl"
    assert write_article(a) == text.replace("'1' #", "'2' #").replace("lang: fr", "lang: nl")
    a = parse_article(text)
    del a.meta["project_number"], a.meta["tags"]
    assert write_article(a) == text.replace("project_number: '1' # deux\n", "").replace("tags:\n- x\n", "")


def test_choices_of_a_table_are_choices_of_the_article():
    a = parse_article("| {choice#c1 sel=o2: o1=a \\| o2=b} | {fill#f1: x} | {prop#p1: P} |\n")
    assert [c.sel for c in a.choices()] == [["o2"]] and [f.id for f in a._segments(Fill)] == ["f1"] and [p.id for p in a.props()] == ["p1"]


def test_marks_round_trip_byte_exact():
    a = parse_article(CRITIC_ART)
    from openspecs_import.inline import Critic
    b1, b2, b3, b4 = list(a.blocks())
    assert isinstance(b1.segments[1], Critic) and b1.segments[1].kind == "ins"
    assert isinstance(b1.segments[2], Critic) and b1.segments[2].kind == "comment"
    assert isinstance(b2.segments[0], Critic) and b2.segments[0].kind == "sub"
    assert b3.segments[0].kind == "del"
    assert b4.kind == "table" and b4.segments == []                 # tables are not parsed
    assert a.rubrics[1].title == "Titre {++marqué++}"               # nor headings
    assert write_article(a) == CRITIC_ART


def test_mark_segments_edit_is_written():
    a = parse_article(CRITIC_ART)
    b1 = next(a.blocks())
    b1.segments[1].parts[0][1].value = "40"
    out = write_article(a)
    assert "{fill#ep=40: épaisseur | unit=mm}++}{>>clarté<<} fin. ^b1" in out
    assert write_article(parse_article(out)) == out


@pytest.mark.parametrize("s,line", [
    ("## D {#scope}\n\nOk.\n\nTexte {~~a~~} ^b1\n", 5),
    ("## D {#scope}\n\nLigne\nx {++a ^b1\n", 4),
    ("## D {#scope}\n\n- a\n- b {++c {--d--} ^b2\n", 4),
])
def test_broken_mark_is_an_article_error_from_critic_error(s, line):
    from openspecs_import.inline import CriticError
    with pytest.raises(ArticleError) as e:
        parse_article(s)
    assert e.value.line == line
    assert isinstance(e.value.__cause__, CriticError)
