# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

import pytest

from openspecs_import.inline import (
    Choice,
    Critic,
    CriticError,
    Fill,
    InlineError,
    Link,
    Measure,
    Option,
    Prop,
    PropRef,
    Raw,
    Ref,
    Text,
    iter_segments,
    open_comment,
    parse_inline,
    write_inline,
)


def only(s):
    segs = parse_inline(s)
    assert len(segs) == 1, segs
    return segs[0]


def test_choice_base():
    segs = parse_inline("La nature est {choice#c1: o1=argile expansée* | o2=chanvre | o3=billes de polystyrène}. ^b2")
    assert segs[0] == Text("La nature est ")
    assert segs[2] == Text(". ^b2")
    c = segs[1]
    assert c == Choice(
        id="c1",
        options=[
            Option("o1", "argile expansée", default=True),
            Option("o2", "chanvre"),
            Option("o3", "billes de polystyrène"),
        ],
    )
    assert c.sel is None and c.multi is False


def test_choice_project_sel_added():
    c = only("{choice#c1 sel=o3: o1=argile expansée* | o2=chanvre | o3+=granulats de liège}")
    assert isinstance(c, Choice)
    assert c.options[0].default is True
    assert c.options[2].added is True
    assert c.options[2].label == "granulats de liège"
    assert c.sel == ["o3"]


def test_choice_multi_sel_several():
    s = "{choice#c4 multi sel=o1,o3: o1=a | o2=b | o3=c}"
    c = only(s)
    assert c.multi is True and c.sel == ["o1", "o3"]
    assert write_inline([c]) == s


def test_fill_hint_and_value():
    f = only("{fill#f1: épaisseur minimale | unit=mm}")
    assert f == Fill(id="f1", hint="épaisseur minimale", value=None, attrs={"unit": "mm"})
    f2 = only("{fill#f1=40: épaisseur minimale | unit=mm | type=number}")
    assert f2.value == "40"
    assert f2.attrs == {"unit": "mm", "type": "number"}


def test_prop_value_op():
    p = only("{prop#p3: Conductivité thermique | op=<= | value=0.25 | unit=W/(m.K) | std=NBN EN 12667}")
    assert isinstance(p, Prop)
    assert p.name == "Conductivité thermique"
    assert p.attrs == {"op": "<=", "value": "0.25", "unit": "W/(m.K)", "std": "NBN EN 12667"}
    assert list(p.attrs) == ["op", "value", "unit", "std"]
    assert p.options == [] and p.fill is False and p.value is None and p.sel is None


def test_prop_options():
    p = only("{prop#p4: Réaction au feu | std=NBN EN 13501-1 | o1=A1* | o2=A2-s1,d0 | o3=B-s1,d0}")
    assert p.attrs == {"std": "NBN EN 13501-1"}
    assert p.options == [Option("o1", "A1", default=True), Option("o2", "A2-s1,d0"), Option("o3", "B-s1,d0")]


def test_prop_fill_project():
    p = only("{prop#p5=50: Épaisseur minimale | unit=mm | fill}")
    assert p == Prop(id="p5", name="Épaisseur minimale", attrs={"unit": "mm"}, fill=True, value="50")


def test_prop_unknown_attr_kept_in_order():
    p = only("{prop#p6: Nom | zz=1 | unit=mm | aa=2}")
    assert list(p.attrs.items()) == [("zz", "1"), ("unit", "mm"), ("aa", "2")]


def test_prop_sel_and_added_option():
    s = "{prop#p4 sel=o4: Réaction au feu | o1=A1* | o4+=C-s2,d0}"
    p = only(s)
    assert p.sel == ["o4"] and p.options[1].added is True
    assert write_inline([p]) == s


def test_propref_ref_link():
    segs = parse_inline("Voir {prop#p3}, {ref#NBN-EN-13163}, [[CCTB 31.12.2^b2]] et [[project 4.2]].")
    assert segs == [
        Text("Voir "),
        PropRef("p3"),
        Text(", "),
        Ref("NBN-EN-13163"),
        Text(", "),
        Link("CCTB 31.12.2^b2"),
        Text(" et "),
        Link("project 4.2"),
        Text("."),
    ]


def test_escapes_roundtrip():
    s = r"R 15 / R 30 \{x\} a\|b"
    segs = parse_inline(s)
    assert segs == [Text(r"R 15 / R 30 {x} a\|b")]
    assert write_inline(segs) == s
    inside = r"{choice#c9: o1=R 15 / R 30 \{x\} a\|b* | o2=autre}"
    c = only(inside)
    assert c.options[0].label == "R 15 / R 30 {x} a|b"
    assert c.options[0].default is True
    assert write_inline([c]) == inside


EXAMPLES = [
    "La nature des agrégats légers est {choice#c1: o1=argile expansée* | o2=chanvre | o3=billes de polystyrène}. ^b2",
    "Il s'agit de la fourniture et de la pose d'un béton de pente isolant. ^b1",
    "- {prop#p3: Conductivité thermique | op=<= | value=0.25 | unit=W/(m.K) | std=NBN EN 12667} ^b10",
    "- {prop#p4: Réaction au feu | std=NBN EN 13501-1 | o1=A1* | o2=A2-s1,d0 | o3=B-s1,d0} ^b11",
    "- {prop#p5: Épaisseur minimale | unit=mm | fill} ^b12",
    "{prop#p5=50: Épaisseur minimale | unit=mm | fill}",
    "{prop#p3}",
    "{prop#p3: Warmtegeleidbaarheid}",
    "{choice#c1: o1=argile expansée* | o2=chanvre}",
    "{choice#c1 sel=o3: o1=argile expansée* | o2=chanvre | o3+=granulats de liège}",
    "{choice#c1 sel=o1,o3: o1=argile expansée* | o2=chanvre | o3+=granulats de liège}",
    "{fill#f1: épaisseur minimale | unit=mm}",
    "{fill#f1=40: épaisseur minimale | unit=mm}",
    "{fill#f2: date de réception | type=date}",
    "{ref#NBN-EN-13163}",
    "[[CCTB 31.12.2]]",
    "[[CCTB 31.12.2^b2]]",
    "[[project 4.2]]",
    r"Un texte avec \{ une accolade littérale \}.",
    "Le béton léger à base d'argile expansée répond à … {choice#c2: o1=LAC 2* | o2=LAC 4 | o3=LAC 6}. ^b5",
    "La masse volumique sèche est de {choice#c3: o1=250 | o2=500* | o3=750} kg/m³. ^b6",
    "Coordination avec les travaux électriques : … ^b9",
]


@pytest.mark.parametrize("s", EXAMPLES)
def test_roundtrip_all_examples(s):
    assert write_inline(parse_inline(s)) == s


@pytest.mark.parametrize("s,m", [
    ("{measure#m1: Surface nette | unit=m2 | nature=QF}", Measure("m1", "Surface nette", {"unit": "m2", "nature": "QF"})),
    ("{measure#m1:}", Measure("m1")),
    ("{measure#m1: | unit=st}", Measure("m1", "", {"unit": "st"})),
    ("{measure#m1: | default}", Measure("m1", default=True)),
    ("{measure#m2 sel: a \\| b\\} | when=v1,o2 | default | x-ref=1\\|2}",
     Measure("m2", "a | b}", {"x-ref": "1|2"}, ["v1", "o2"], True, True)),
    ("{measure#m1: : = * | nature=QF | default=x}", Measure("m1", ": = *", {"nature": "QF", "default": "x"})),
])
def test_measure(s, m):
    assert parse_inline(s) == [m] and write_inline([m]) == s
    assert (m.unit, m.nature) == (m.attrs.get("unit"), m.attrs.get("nature"))


def test_measure_fields_are_written_in_order():
    s = "{measure#m1: A | x=1 | when=v1 | nature=QF | default | unit=m2}"
    assert write_inline(parse_inline(s)) == "{measure#m1: A | unit=m2 | nature=QF | when=v1 | default | x=1}"
    for bad in (Measure("m 1"), Measure("m1", when=["a b"]), Measure("m1", attrs={"when": "v1"}), Measure("m1", attrs={"a b": "1"})):
        with pytest.raises(ValueError):
            write_inline([bad])


def test_unclosed_brace_raises_with_pos():
    with pytest.raises(InlineError) as ei:
        parse_inline("abc {choice#c1: o1=a | o2=b")
    assert ei.value.pos == 4


def test_invalid_constructs_raise():
    for bad in ["{choice#c1: o1=a {nested} | o2=b}", "{prop#p3=5}", "{fill#f1: hint | nokv}", "{choice#", "{measure#m1", "{measure#m1}", "{measure#m1 x: a}", "{measure#m1 sel sel: a}",
                "{measure#m1: a | b}", "{measure#m1: a | when=}", "{measure#m1: a | unit=m2 | unit=m3}", "{measure#m1: a | default | default}"]:
        with pytest.raises(InlineError):
            parse_inline(bad)


@pytest.mark.parametrize("s", [
    "{bogus#x: a}", "a } b", "{b}, {{x}} et {note#a}", "{choice}", '{author="x"}', "voir [[g", "a ` b `` c", "20 % d'eau, 3 < 4",
])
def test_other_text_is_text(s):
    assert parse_inline(s) == [Text(s)]


@pytest.mark.parametrize("s,kind", [
    ("`{choice#c1`", "code"), ("``a ` {++b``", "code"), ("`a\nb`", "code"), ("%%{choice# {++x%%", "comment"), ("<!-- {fill# -->", "comment"),
    ("%% jamais fermé {choice#", "comment"),
])
def test_text_without_notation_is_raw(s, kind):
    assert parse_inline(f"a {s}") == [Text("a "), Raw(kind, s)]
    assert write_inline(parse_inline(f"a {s}")) == f"a {s}"


def test_code_and_comments_that_do_not_open():
    for s in (r"\`{b\`", r"a \%% b", r"\<!-- b"):
        assert parse_inline(s) == [Text(s)]
    assert parse_inline("`a %% b` c") == [Raw("code", "`a %% b`"), Text(" c")]


def test_open_comment():
    assert open_comment("a %% b") == (2, "%%")
    assert open_comment("a <!-- b %% c") == (2, "-->")
    for s in ("a %%b%% c", "`%%` a", r"\%% a", "{fill#f1: a %% b}", "a <!-- %% --> b", "", "20 % a"):
        assert open_comment(s) is None
    assert open_comment("`a %% b") == (3, "%%")


def test_a_mark_that_ends_after_the_text():
    asked = []
    def closes(sign):
        asked.append(sign)
        return sign == "++}"
    assert parse_inline("a {++b {fill#f1: x}", closes) == [Text("a "), Raw("mark", "{++"), Text("b "), Fill("f1", "x")]
    with pytest.raises(CriticError) as ei:
        parse_inline("a {++b {--c", closes)
    assert ei.value.pos == 7 and asked == ["++}", "++}", "--}"]
    with pytest.raises(CriticError):
        parse_inline("a {~~b~~}", lambda sign: True)  # closed, without '~>'


def test_the_half_of_a_mark_is_written_as_it_stands():
    for s in ("a {++b {fill#f1: x}", 'a {author="A"~~b~>c', "b {fill#f1: x} c++} d", "b<<} {--c--}"):
        segs = parse_inline(s, lambda sign: True)
        assert write_inline(segs) == s
    assert write_inline([Text("a {++b++}")]) == "a \\{++b++\\}"  # not in text made by hand


def test_a_closing_sign_in_code_closes_no_mark():
    assert parse_inline("{++a `++}` b++}") == [Critic("ins", "", [[Text("a "), Raw("code", "`++}`"), Text(" b")]])]
    with pytest.raises(CriticError):
        parse_inline("{++a `++}`")


def test_marks_over_lines_and_nested():
    assert parse_inline("x {++a\nb++}") == [Text("x "), Critic("ins", "", [[Text("a\nb")]])]
    assert parse_inline("{++a {++b++} c++}") == [Critic("ins", "", [[Text("a {++b")]]), Text(" c"), Raw("mark", "++}")]
    assert parse_inline("{>>a {==b==} c<<}") == [Critic("comment", "", [[Text("a {==b==} c")]])]


# ---------------------------------------------------------------- fix round 1: model -> string -> model

ADVERSARIAL = [
    "***",
    "A1*",
    "*",
    " : ",
    "Couleur : RAL 9010",
    "10:00",
    "trail\\",
    "a\\*b",
    "a\\:b",
    "a\\\\b",
    "a|b",
    " | ",
    "{x}",
    "[[x]]",
    "a]]b",
    " sel=o1",
    "x sel=o1,o2",
    "a=b",
    "fill",
    "o1=z",
    "",
    " lead and trail ",
]


def _rt(model):
    s = write_inline(model)
    assert parse_inline(s) == model, s
    return s


@pytest.mark.parametrize("v", ADVERSARIAL)
@pytest.mark.parametrize("default", [False, True])
@pytest.mark.parametrize("added", [False, True])
def test_model_roundtrip_option_label(v, default, added):
    opts = [Option("o1", v, default=default, added=added), Option("o2", "autre")]
    _rt([Choice("c1", opts)])
    _rt([Choice("c1", opts, sel=["o1"], multi=True)])
    _rt([Prop("p1", "Nom", options=opts, sel=["o2"])])


@pytest.mark.parametrize("v", ADVERSARIAL)
def test_model_roundtrip_fill(v):
    _rt([Fill("f1", hint=v)])
    _rt([Fill("f1", hint=v, value=v, attrs={"unit": v, "type": "text"})])
    _rt([Text("avant "), Fill("f1", hint="h", value=v), Text(" après")])


@pytest.mark.parametrize("v", ADVERSARIAL)
def test_model_roundtrip_prop(v):
    _rt([Prop("p1", v)])
    _rt([Prop("p1", v, value=v)])
    _rt([Prop("p1", "Nom", attrs={"unit": v, "op": "<="}, value=v, sel=["o1"], options=[Option("o1", v)], fill=True)])
    _rt([Prop("p1", "Nom", value=v, sel=[])])


@pytest.mark.parametrize("v", [x for x in ADVERSARIAL if x])
def test_model_roundtrip_text_and_link(v):
    _rt([Text(v)])
    _rt([Link(v)])
    _rt([Text(v), Choice("c1", [Option("o1", "a")]), Text(v)])
    _rt([Text(v), Link(v), Text(v)])
    _rt([Link(v), Ref("k"), Link(v)])


def test_fill_value_with_colon_space():
    f = Fill("f1", "teinte", value="Couleur : RAL 9010")
    assert parse_inline(write_inline([f])) == [f]


def test_prop_value_with_sel_text_not_split():
    p = Prop("p1", "Nom", value="a sel=o1")
    assert parse_inline(write_inline([p])) == [p]


def test_option_label_stars():
    c = Choice("c1", [Option("o1", "***"), Option("o2", "A1*", default=True)])
    s = write_inline([c])
    assert s == r"{choice#c1: o1=**\* | o2=A1\**}"
    assert parse_inline(s) == [c]


def test_text_with_double_bracket_and_trailing_backslash():
    segs = [Text("voir [[pas un lien et \\"), Fill("f1", "h"), Text("fin \\")]
    assert parse_inline(write_inline(segs)) == segs


def test_text_pipe_escape_stays_raw():
    assert parse_inline(r"a\|b") == [Text(r"a\|b")]


def test_ref_key_validated():
    with pytest.raises(InlineError):
        parse_inline("{ref#a: b | c}")
    with pytest.raises(InlineError):
        parse_inline("{ref#a b}")


def test_writer_rejects_invalid_ids():
    for bad in [Ref("a b"), PropRef("p 1"), Choice("c 1", [Option("o1", "a")]), Choice("c1", [Option("x", "a")])]:
        with pytest.raises(ValueError):
            write_inline([bad])


def test_empty_body_after_colon_with_earlier_colon_in_value():
    assert parse_inline("{fill#f1=10\\:00:}") == [Fill("f1", "", value="10:00")]
    assert parse_inline("{fill#f1=10:00:}") == [Fill("f1", "", value="10:00")]


# --- CriticMarkup marks ---------------------------------------------------------

def test_critic_ins_with_prefix_and_construct():
    s = 'a {author="Editor"++b {fill#ep: épaisseur}++} c'
    segs = parse_inline(s)
    assert segs == [
        Text("a "),
        Critic("ins", 'author="Editor"', [[Text("b "), Fill("ep", "épaisseur")]]),
        Text(" c"),
    ]
    assert write_inline(segs) == s


@pytest.mark.parametrize("s", [
    "{++{fill#ep: épaisseur}++}",
    "{--retiré--}",
    "{~~{fill#ep: a | unit=mm}~>{fill#ep=5: a | unit=mm} cm~~}",
    "x {~~{choice#c1: o1=a* | o2=b}~>{choice#c1 sel=o2: o1=a* | o2=b}~~} y",
    '{author="Editor" date="2026-12-15"~~old~>new~~}{>>pourquoi<<}',
    "{==surligné {prop#p3}==} et {ref#NBN-EN-13163}",
    "{++++}{>><<}",
    r"{++a \{x\} b\\++}",
    r"{~~a\~>b~>c~~}",
    "{++voir [[CCTB 31.12.2]]++}",
])
def test_critic_roundtrip(s):
    segs = parse_inline(s)
    assert any(isinstance(x, Critic) for x in segs)
    assert write_inline(segs) == s
    assert parse_inline(write_inline(segs)) == segs


def test_critic_sub_has_two_parts():
    c = only("{~~{fill#ep: a}~>{fill#ep=5: a} cm~~}")
    assert c.kind == "sub" and c.prefix == ""
    assert c.parts == [[Fill("ep", "a")], [Fill("ep", "a", value="5"), Text(" cm")]]


def test_critic_part_error_is_the_inner_one_with_source_pos():
    with pytest.raises(InlineError) as ei:
        parse_inline("{++{fill#x++}")
    assert not isinstance(ei.value, CriticError)
    assert ei.value.pos == 3
    with pytest.raises(InlineError) as ei:
        parse_inline("ab {~~x~>y {choice#z}~~}")
    assert not isinstance(ei.value, CriticError)
    assert ei.value.pos == 11


@pytest.mark.parametrize("s,reason", [
    ("x {++a", "no closing '++}'"),
    ("x {++a\nb", "no closing '++}'"),
    ("x {~~a~~}", "a substitution needs '~>'"),
    ("x {++a\\", "no closing '++}'"),
])
def test_broken_mark_raises_critic_error(s, reason):
    with pytest.raises(CriticError) as ei:
        parse_inline(s)
    assert isinstance(ei.value, InlineError)
    assert ei.value.message == f"CriticMarkup: {reason}"
    assert ei.value.pos == 2


def test_an_escaped_opener_is_text():
    assert parse_inline(r"\{++a++\}") == [Text("{++a++}")]


def test_critic_writer_refuses_what_it_cannot_write():
    for bad in [
        Critic("ins", "", [[Critic("del", "", [[Text("x")]])]]),  # nested
        Critic("sub", "", [[Text("a~>b")], [Text("c")]]),          # '~>' in the old side
        Critic("ins", "", [[Fill("x", "a++")]]),                   # closes early
        Critic("ins", "author=x", [[Text("a")]]),                  # bad prefix
        Critic("ins", "", [[Text("a")], [Text("b")]]),             # two parts
        Critic("sub", "", [[Text("a")]]),                          # one part
        Critic("move", "", [[Text("a")]]),                         # unknown kind
    ]:
        with pytest.raises(ValueError):
            write_inline([bad])


def test_iter_segments_enters_marks():
    segs = parse_inline("{choice#c1: o1=a* | o2=b} {~~{fill#f1: x}~>{prop#p3}~~}")
    kinds = [type(s).__name__ for s in iter_segments(segs)]
    assert kinds == ["Choice", "Text", "Critic", "Fill", "PropRef"]


def test_write_is_total_for_a_construct_ending_in_equals_inside_a_highlight():
    src = r"{=={fill#x: a\=\=}==}"
    segs = parse_inline(src)
    out = write_inline(segs)
    assert out == src
    assert parse_inline(out) == segs
    # the same model built by hand (hint holding '=='), and a choice option label
    assert write_inline(segs) == write_inline([Critic("hl", "", [[Fill("x", "a==", None, {})]])])
    seg2 = parse_inline(r"{=={choice#c: o1=a\=}==}")
    assert parse_inline(write_inline(seg2)) == seg2


def test_ai_text_is_a_mark():
    segs = parse_inline(r"""a {author="Editor"=+b {fill#x: c\=} +=} d""")
    assert [x.kind for x in segs if isinstance(x, Critic)] == ["ai"]
    assert write_inline(segs) == r"""a {author="Editor"=+b {fill#x: c=} +=} d"""
    assert write_inline([Critic("ai", "", [[Fill("x", "a+=")]])]) == r"{=+{fill#x: a+\=}+=}"


def test_a_cell_of_a_table():
    choice, = parse_inline(r"{choice#c1: o1=a \| o2=b\\\|c}", table=True)
    assert [o.label for o in choice.options] == ["a", "b|c"]
