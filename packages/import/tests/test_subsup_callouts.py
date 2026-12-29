# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Sub- and superscripts and callouts beyond the shared cases: render and translations."""
import time
from pathlib import Path

import pytest

from openspecs_import.article import ensure_block_ids, parse_article, write_article
from openspecs_import.render import Gap, gaps, md_plain, md_runs, render_article, render_article_runs
from openspecs_import.scheme import load_scheme
from openspecs_import.subsup import broken, broken_value, find_spans, plain_value, value_runs
from openspecs_import.validate import validate_article

FRONT = """---
spec_format: '1.0'
id: aa:1
scheme: AA
edition: '1'
code: '1'
title: Porte
lang: {lang}
main_lang: fr
---

## Description {{#scope}}

"""


def art(body, lang="fr"):
    return parse_article(FRONT.format(lang=lang) + body + "\n")


def codes(a, **kw):
    return [i.code for i in validate_article(a, load_scheme(Path(".")), {}, **kw)]


@pytest.fixture
def scheme(tmp_path):
    return load_scheme(tmp_path)


def test_md_runs_carry_the_script():
    assert [(r.text, r.bold, r.script) for r in md_runs("B<sub>fl</sub>-s1, **m<sup>2</sup>**")] == [
        ("B", False, ""), ("fl", False, "sub"), ("-s1, ", False, ""), ("m", True, ""), ("2", True, "sup")]
    assert md_plain(r"CO<SUB>2</Sub >, 1~230 V, a\<sub>b, 10^3^") == "CO2, 1~230 V, a<sub>b, 10^3^"


def runs(md, mode="project", scheme=None):
    (_, _), (_, out) = render_article_runs(art(md), scheme, {}, mode)
    return [(r.text, r.script) for r in out]


def test_values_carry_scripts_and_nothing_else():
    choice = r"{choice#c1 sel=o2: o1=B<sub>fl</sub>-s1* | o2=*C*<sub>fl</sub>}"
    assert runs(choice) == [("*C*", ""), ("fl", "sub")]
    assert runs(choice, "base") == [("B", ""), ("fl", "sub"), ("-s1 (par défaut) / *C*", ""), ("fl", "sub")]
    assert runs("{fill#f1=10<sup>3</sup>: v | unit=kg}") == [("10", ""), ("3", "sup"), (" kg", "")]
    assert runs("{prop#p1=x<sub>1</sub>: λ<sub>D</sub> | op=<= | unit=m^2^ | std=N<sub>a</sub>}") == [
        ("λ", ""), ("D", "sub"), (" ≤ x", ""), ("1", "sub"), (" m^2^ (N<sub>a</sub>)", "")]
    assert runs(r"{choice#c1: o1=a\<sub>b C:\dir 1~230 V*}") == [(r"a<sub>b C:\dir 1~230 V", "")]


def test_a_value_does_not_pair_with_the_text_around():
    assert runs("x<sub>{fill#f1=a: v}</sub> y") == [("x<sub>a</sub> y", "")]
    assert runs("{choice#c1: o1=a<sub>b*}</sub>") == [("a<sub>b</sub>", "")]


def test_tags_of_a_text():
    s = "`<sub>` a<sub>**b** c</sub> {++<sup>1</sup>++} <sub>{fill#f1: x</sub>}</sub> [[n <sup>]] %%<sub>%%"
    assert [(x.kind, s[x.text_start : x.text_end]) for x in find_spans(s)] == [("sub", "**b** c"), ("sup", "1")]
    assert [s[i : i + 5] for i in broken(s)] == ["<sub>", "</sub"]
    assert broken("a<sub>b<sup>c</sub>d</sup>") == [1, 7, 13, 20]
    assert broken("| <sub>a | b</sub> |", table=True) == [2, 12] and not broken("| <sub>a | b</sub> |")
    assert value_runs("a<sub>b<sup>c</sup>d</sub>") == [("a", ""), ("b", "sub"), ("c", "sup"), ("d", "sub")]
    assert broken_value(r"\<sub>a</sub>") == [7]


def test_plain_value():
    assert plain_value("B<sub>fl</sub>-s1, 10<sup>3</sup>") == "Bfl-s1, 103"
    for literal in ("1~230 V, 50 Hz", "monophasé (~ 230 V, 50 Hz)", "~~a~~", "a < b", "x^2^", "a<sub>b"):
        assert plain_value(literal) == literal


def test_the_title_line_of_a_callout(tmp_path):
    body = "> [!warning] Feu *vif*\n> Texte. ^b1\n>\n> - point ^b2\n\nAprès. ^b3\n\n> [!Warning]-\n> A ^b4\n\n> [!autre]\n> B ^b5"
    for lang, label in {"fr": "Attention", "nl": "Let op", "en": "Warning"}.items():
        out = render_article(art(body, lang), load_scheme(tmp_path), {}, "project")
        assert out[1:] == [("callout", "Feu vif"), ("callout-para", "Texte."), ("callout-item", "point"), ("para", "Après."),
                           ("callout", label), ("callout-para", "A"), ("callout", "autre"), ("callout-para", "B")]


def test_translation_keeps_the_callout_kind():
    main = art("> [!note] A\n> Un. ^b1")
    assert "E-TRANSL-IDS" not in codes(art("> [!note] B\n> Een. ^b1", "nl"), main=main)
    assert "E-TRANSL-IDS" in codes(art("> [!warning] B\n> Een. ^b1", "nl"), main=main)
    assert "E-TRANSL-IDS" in codes(art("Een. ^b1", "nl"), main=main)


def test_empty_callout_gets_no_id():
    a = art("> [!note] A")
    assert codes(a) == ["W-CALLOUT"]
    assert ensure_block_ids(a) == [] and write_article(a).endswith("> [!note] A\n")


# --- the printed article ------------------------------------------------------------------


def test_gaps_name_what_is_not_printed(tmp_path):
    a = art("$$x$$\n\n![[Note]]\n\nUn $y$ <abbr>z</abbr> ![i](i.png).\n\n```mermaid\ng\n```\n\n%% rien %%\n\n[^1]: n\n\n<div>\nq\n</div>")
    blocks = list(a.blocks())
    assert gaps(a) == [Gap(blocks[0], "math", "$$x$$"), Gap(blocks[1], "embed", "![[Note]]"), Gap(blocks[2], "math", "$y$"),
                       Gap(blocks[2], "html", "<abbr>"), Gap(blocks[2], "image", "![i](i.png)"),
                       Gap(blocks[3], "code", "```mermaid\ng\n```"), Gap(blocks[6], "html", "<div>\nq\n</div>")]
    lines = []
    out = render_article(a, load_scheme(tmp_path), {}, "project", gaps=lines)
    assert out[1:] == [("para", "Un $y$ <abbr>z</abbr> ![i](i.png)."), ("footnote", "1 n")]
    assert lines[0] == "article aa:1 rubric scope: formula not printed: $$x$$" and len(lines) == 7


def test_an_article_with_a_mark_does_not_print():
    for body in ("a {++b++}", "| {++b++} |", "> [!note] {--x--}\n> a", "a {++b\n\nc++}", "# {==x==}"):
        with pytest.raises(ValueError, match="open CriticMarkup mark"):
            render_article(art(body), None, {}, "base")
    assert render_article(art("`{++b++}` %%{++c++}%%\n\n```\n{++d++}\n```"), None, {}, "base")[1:] == [
        ("para", "{++b++} "), ("code", "{++d++}")]


@pytest.mark.parametrize("unit", ["[", "[a", "[a](", "[a](<", "[a](b '", "[[", "[[a|", "]", "![", "<a ", "<a b='", "<b>", "</b>", "<b></i>", "<sub>",
                                  "<", "<?", "&", "&a", "$", "$a", "$$a", "*", "*a ", "**a", "_a_", "a*b", "~~", "==a", "`", "` ``", "%%",
                                  "http://a%%b%%", "http://a)", "http://", "h", "\\", "\n", "[^", "{fill#f1: x}", "[a][b]", "[ "])
def test_printing_time_grows_with_the_length_only(unit):
    s = unit * (100_000 // len(unit))
    for text in (s, s + "]" * 1000 + ")>"):
        a = art("x\n\n[b]: /u\n\n[^c]: d")
        b = next(a.blocks())
        b.raw, b.segments = text, []
        start = time.perf_counter()
        render_article(a, None, {}, "base")
        assert time.perf_counter() - start < 5
