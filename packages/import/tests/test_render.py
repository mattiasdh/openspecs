# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

from pathlib import Path

import pytest

from openspecs_import.article import ArticleError, load_article, parse_article
from openspecs_import.inline import parse_inline
from openspecs_import.render import RenderContext, fmt_number, render_article, render_inline
from openspecs_import.scheme import office_scheme

FIX = Path(__file__).parent / "fixtures"


def ctx(mode, lang="fr"):
    return RenderContext(mode=mode, lang=lang, scheme=office_scheme(), refs={})


def test_fmt_number():
    assert fmt_number(0.25) == "0,25"
    assert fmt_number("0.25") == "0,25"
    assert fmt_number(1000) == "1.000"
    assert fmt_number(12500.5) == "12.500,5"
    assert fmt_number("12500.5") == "12.500,5"
    assert fmt_number("abc") == "abc"


@pytest.mark.parametrize("typed, printed", [
    ("1000", "1.000"), ("1.000", "1.000"), ("1 000", "1.000"), ("1\u00a0000", "1.000"), ("1\u2009000", "1.000"),
    ("1\u202f000", "1.000"), ("1&nbsp;000", "1.000"), ("1.000.000", "1.000.000"), ("1234.567", "1.234,567"), ("1.234.567", "1.234.567"),
    ("00.035", "0,035"), ("1234.567.890", "1234.567.890"), ("1.5.000", "1.5.000"), ("00 035", "00 035"),
    ("2,5", "2,5"), ("2.5", "2,5"),
    ("1.25", "1,25"), ("1000,5", "1.000,5"), ("1.000,5", "1.000,5"), ("0.035", "0,035"), ("-0,035", "-0,035"),
    ("1,125", "1,125"), ("1.125", "1.125"), ("1.000,0", "1.000"), ("2,50", "2,50"), ("007", "7"),
    ("1.2.3", "1.2.3"), ("02.01.2027", "02.01.2027"), ("1,000.5", "1,000.5"), ("1,5.000", "1,5.000"),
    ("1.000 000", "1.000 000"), ("10 20", "10 20"), ("+5", "+5"), ("5.", "5."), (".5", ".5"), (1.125, "1,125"),
    (0.035, "0,035"),
])
def test_fmt_number_reads_what_is_typed(typed, printed):
    assert fmt_number(typed) == printed


def test_render_base_choice_default_fr():
    s = "Classe {choice#c1: o1=LAC 2* | o2=LAC 4} et {fill#f1: ép | unit=mm}."
    assert render_inline(parse_inline(s), ctx("base")) == "Classe LAC 2 (par défaut) / LAC 4 et … mm."
    assert "(standaard)" in render_inline(parse_inline(s), ctx("base", "nl"))


def test_render_project_selection_and_manual():
    c = ctx("project")
    assert render_inline(parse_inline("{choice#c1 sel=o2: o1=a* | o2=b}"), c) == "b"
    assert render_inline(parse_inline("{choice#c1: o1=a* | o2=b}"), c) == "a"
    assert render_inline(parse_inline("{fill#f1=40: h | unit=mm}"), c) == "40 mm"
    assert render_inline(parse_inline("{fill#f1: h | unit=mm}"), c) == "… mm"
    assert render_inline(parse_inline("{fill#f1=1000.5: h | type=number}"), c) == "1.000,5"


def test_render_prop_ops():
    c = ctx("project")
    s = "{prop#p3: Conductivité | op=<= | value=0.25 | unit=W/(m.K) | std=NBN EN 12667}"
    assert render_inline(parse_inline(s), c) == "Conductivité ≤ 0,25 W/(m.K) (NBN EN 12667)"
    assert render_inline(parse_inline("{prop#p1: R | op=>= | value=2 | unit=m2}"), c).startswith("R ≥ 2 m")
    assert render_inline(parse_inline("{prop#p5=50: Épaisseur | unit=mm | fill}"), c) == "Épaisseur 50 mm"
    assert render_inline(parse_inline("{prop#p5: Épaisseur | unit=mm | fill}"), c) == "Épaisseur … mm"
    assert render_inline(parse_inline("{prop#p4 sel=o2: Feu | o1=A1* | o2=A2}"), c) == "Feu A2"


def test_render_skips_help_and_unselected_variant():
    a = load_article(FIX / "project_4-2-3.fr.md")
    out = render_article(a, office_scheme(), {}, "project")
    texts = " ".join(t for _, t in out)
    assert "Aide" not in texts and "Choisir la variante" not in texts
    assert "Chanvre" not in texts and "masse volumique" not in texts
    assert "liège sont expansés" in texts
    assert "Coordination avec les travaux" in texts
    assert "remontées" not in texts
    assert ("heading2", "Description") in out
    assert ("item", "Conductivité thermique ≤ 0,25 W/(m.K) (NBN EN 12667)") in out
    base = render_article(load_article(FIX / "base_31-12-2.fr.md"), office_scheme(), {}, "base")
    btexts = " ".join(t for _, t in base)
    assert "Argile expansée : " in btexts and "Chanvre : " in btexts


def test_variant_separator_nl():
    a = load_article(FIX / "base_31-12-2.fr.md")
    nl = " ".join(t for _, t in render_article(a, office_scheme(), {}, "base", "nl"))
    assert "Argile expansée: " in nl and "Argile expansée : " not in nl


TWO_GROUPS = """---
id: x
lang: fr
main_lang: fr
---

## Matériaux {#materials}

:::variant#v1 label="A" default

Texte A. ^b1

:::

:::variant#v2 label="B" sel

Texte B. ^b2

:::

Entre deux groupes. ^b3

:::variant#v3 label="C" default

Texte C. ^b4

:::

:::variant#v4 label="D"

Texte D. ^b5

:::
"""


def _texts(out):
    return " ".join(t for _, t in out)


def test_variant_selection_is_per_group():
    from openspecs_import.article import parse_article
    gaps: list[str] = []
    out = render_article(parse_article(TWO_GROUPS), office_scheme(), {}, "project", gaps=gaps)
    t = _texts(out)
    assert "Texte B." in t and "Texte C." in t
    assert "Texte A." not in t and "Texte D." not in t
    assert gaps == []


def test_variant_group_without_sel_or_default_is_a_gap():
    from openspecs_import.article import parse_article
    src = TWO_GROUPS.replace(':::variant#v3 label="C" default', ':::variant#v3 label="C"')
    gaps: list[str] = []
    out = render_article(parse_article(src), office_scheme(), {}, "project", gaps=gaps)
    t = _texts(out)
    assert "Texte C." not in t and "Texte D." not in t
    assert len(gaps) == 1 and "W-VARIANT-UNSELECTED" in gaps[0] and "v3" in gaps[0]
    assert "C / D" in t  # visible marker, never silently empty


def test_markdown_escapes_and_emphasis():
    from openspecs_import.render import md_plain, md_runs
    assert md_plain(r"SKG\*\* of gelijkwaardig") == "SKG** of gelijkwaardig"
    assert [(r.text, r.bold, r.italic) for r in md_runs("a **x** b")] == [("a ", False, False), ("x", True, False), (" b", False, False)]
    assert [(r.text, r.bold, r.italic) for r in md_runs("*i* and ***bi*** _j_")] == [
        ("i", False, True), (" and ", False, False), ("bi", True, True), (" ", False, False), ("j", False, True)]
    assert md_plain("QF* lone star") == "QF* lone star"
    assert md_plain(r"OJ.L\_.2023 and C:\path") == r"OJ.L_.2023 and C:\path"


def test_render_strips_markdown_but_keeps_literal_labels():
    c = ctx("project")
    assert render_inline(parse_inline(r"(SKG\*\* of **gelijk**waardig)"), c) == "(SKG** of gelijkwaardig)"
    assert render_inline(parse_inline(r"{choice#c1: o1=R**\** | o2=b}"), c) == "R***"


def test_fmt_number_only_for_numbers():
    c = ctx("project")
    assert render_inline(parse_inline("{fill#f1=2026: année}"), c) == "2026"
    assert render_inline(parse_inline("{fill#f1=2026: année | type=number}"), c) == "2.026"
    assert render_inline(parse_inline("{prop#p1=2026: Année}"), c) == "Année 2026"
    assert render_inline(parse_inline("{prop#p1=0.25: Lambda | unit=W/(m.K)}"), c) == "Lambda 0,25 W/(m.K)"


def test_link_target_without_block_id():
    c = ctx("project")
    assert render_inline(parse_inline("voir [[CCTB 31.12#^b3]] et [[CCTB 31^b4]]"), c) == "voir CCTB 31.12 et CCTB 31"


def test_render_refuses_an_open_mark():
    import pytest
    with pytest.raises(ValueError, match="open CriticMarkup mark"):
        render_inline(parse_inline("a {++b++} c"), ctx("project"))


def test_every_readable_article_is_rendered():
    # Every kind of block prints; none may stop a program that prints articles.
    f = FIX / "demo_project" / "lot-01" / "demo-90-21-1a.fr.md"
    head = f.read_text(encoding="utf-8").split("\n---\n")[0] + "\n---\n\n"
    scheme, bodies = office_scheme(), []
    for case in sorted((Path(__file__).parents[3] / "conformance").glob("*/*/input.md")):
        text = case.read_text(encoding="utf-8")
        if not text.startswith("---\n"):
            try:
                a = parse_article(head + text)
            except ArticleError:
                continue
            try:
                for mode in ("base", "project"):
                    render_article(a, scheme, {}, mode)
            except ValueError as e:
                assert str(e) == "open CriticMarkup mark"
                continue
            bodies.append(text)
    assert len(bodies) > 100


def printed(text, mode):
    return [t for _, t in render_article(parse_article("## D {#scope}\n\n" + text), office_scheme(), {}, mode, "fr")][1:]


def test_the_text_of_a_heading_block_prints():
    assert printed("#### Sous-titre {fill#f1=9: x}\n", "project") == ["Sous-titre 9"]


VARIANT = ':::variant#v{0} label="L{0}"{1}\n\n{2}Texte {0}.\n\n:::\n\n'


@pytest.mark.parametrize("between", ["", "%% note %%\n\n", "---\n\n", "[a]: /u\n\n"])
def test_what_does_not_print_parts_no_variants(between):
    text = VARIANT.format(1, " default", "") + between + VARIANT.format(2, " sel", "")
    assert [t for t in printed(text, "project") if t] == ["Texte 2."]  # a rule itself is an empty line
    parted = VARIANT.format(1, " default", "") + "Entre.\n\n" + VARIANT.format(2, " sel", "")
    assert printed(parted, "project") == ["Texte 1.", "Entre.", "Texte 2."]


def test_the_label_of_a_variant_stands_on_its_first_text():
    assert printed(VARIANT.format(1, "", "%% note %%\n\n"), "base") == ["L1 : Texte 1."]
