# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Measurements beyond the shared cases (``tests/conformance/measure``): parts that do not print, tables, foreign profiles."""
from types import SimpleNamespace

import pytest

from openspecs_import.article import parse_article
from openspecs_import.inline import Measure, parse_inline
from openspecs_import.measures import clashing, in_use, is_decided, measures, render_measure
from openspecs_import.render import RenderContext, plain, render_article, render_inline
from openspecs_import.scheme import office_scheme

VARIANTS = "".join(f':::variant#v{n} label="{n}"{sel}\n\nT ^b{n}\n\n:::\n\n' for n, sel in ((1, ""), (2, " sel"), (3, "")))


def art(*items, more=""):
    return parse_article(VARIANTS + more + "## M {#measure}\n\n" + "\n".join(f"- {{measure#{m}}}" for m in items) + "\n")


def test_without_measurement():
    assert in_use(art()) is None and is_decided(art())


def test_a_measurement_counts_when_its_part_prints():
    dropped = art("m1: A | unit=m2", more="## O {#o}\n\n:::optional#x1 drop\n\n{measure#m9 sel: Z | unit=m}\n\n:::\n\n")
    assert in_use(dropped).id == "m1" and is_decided(dropped)


def test_a_default_is_followed_and_its_group_is_the_open_decision():
    a = parse_article("{choice#c1: o1=a* | o2=b}\n\n## M {#measure}\n\n- {measure#m1: A}\n- {measure#m2: B | when=o1}\n")
    assert in_use(a).id == "m2" and is_decided(a)
    assert not is_decided(art("m1: A", "m2: B | when=v1"))


def test_measurements_in_a_table_and_in_a_mark_are_found():
    a = art("m1: A", more="| {measure#m2: b \\| unit=m2} |\n|---|\n\nx {++{measure#m3: c}++}\n\n")
    assert [(m.id, m.unit) for m in measures(a)] == [("m2", "m2"), ("m3", None), ("m1", None)]


def test_the_one_in_use_prints_once_and_an_empty_line_goes():
    a = art("m1: A | when=v1", "m2: B | when=v2", "m2: C | when=v2", more='')
    assert [x for s, x in render_article(a, office_scheme(), {}, "project") if s == "item"] == ["Code de mesurage : B"]
    text = "Un {measure#m1: A} deux.\n\n**{measure#m1: A}**\n\n{measure#m2: B}\n\nTrois.\n"
    assert [x for _, x in render_article(parse_article(text), None, {}, "project")] == ["Un method : A deux.", "Trois."]


def test_the_label_of_a_variant_goes_to_what_prints():
    a = parse_article(':::variant#v1 label="Un"\n\n- {measure#m1:}\n- Texte\n\n:::\n')
    assert [x for _, x in render_article(a, None, {}, "base", "nl")] == ["Un: Texte"]


def test_what_is_selected_leads_to_several():
    a = art("m1: A | when=v2", "m2: B | when=v1,v2 | default")
    assert in_use(a) is None and [m.id for m in clashing(a)] == ["m1", "m2"] and not is_decided(a)
    said = []
    assert not [x for s, x in render_article(a, None, {}, "project", gaps=said) if s == "item"]
    assert len(said) == 1 and said[0].startswith("E-MEASURE") and "m1, m2" in said[0]
    b = art("m1: A | when=v2", "m2: B | when=v2 | default")
    assert in_use(b).id == "m2" and clashing(b) == [] and is_decided(b)


def test_words_come_from_the_profile_and_the_language():
    scheme = SimpleNamespace(units={"qm": {"de": "m²"}}, natures={"EP": {"nl": "VP"}})
    m = Measure("m1", "", {"unit": "qm", "nature": "EP"})
    assert plain(render_measure(m, RenderContext("base", "de", scheme))) == "unit: m²\nnature: VP"
    assert plain(render_measure(m, RenderContext("base", "fr"))) == "unit : qm\nnature : EP"
    assert render_measure(Measure("m1"), RenderContext("base")) == []
    assert render_inline(parse_inline("{measure#m1: A | unit=m2}"), RenderContext("base", "fr", office_scheme())) == \
        "Unité de mesure : m²\nCode de mesurage : A"
