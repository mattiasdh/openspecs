# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Run the shared conformance cases (``conformance``) against openspecs_import.

One test function per group of fields, so that a failure tells what is wrong.
"""
import json
from pathlib import Path

import pytest

from openspecs_import.article import Article, ArticleError, Block, Div, ensure_block_ids, has_nested_front_matter, new_id, new_measure_id, parse_article, write_article
from openspecs_import.critic import find_marks, resolve
from openspecs_import.inline import CriticError, iter_segments
from openspecs_import.measure_text import differences
from openspecs_import.measures import in_use, is_lump_sum, measures
from openspecs_import.render import gaps, render_article, render_article_runs
from openspecs_import.scheme import load_scheme, office_scheme
from openspecs_import.subsup import broken, broken_value, find_spans, plain_value, value_runs
from openspecs_import.validate import check_readable, script_values, validate_tree

ROOT = Path(__file__).parents[3] / "conformance"
# Codes of *ready* about the front matter: only ``frontmatter/`` expects them.
FRONT_CODES = {"E-FRONT", "W-FRONT-TYPO"}


def _names(folder):
    return sorted(p.name for p in (ROOT / folder).iterdir() if (p / "input.md").is_file())


def _case(folder, name):
    d = ROOT / folder / name
    text = (d / "input.md").read_bytes().decode("utf-8")
    if folder == "markdown" and name.endswith("-crlf"):  # the file is LF (git keeps it so); the case runs with CRLF
        text = text.replace("\n", "\r\n")
    return text, json.loads((d / "expected.json").read_text(encoding="utf-8"))


def _file(tmp_path, text):
    path = tmp_path / "a.fr.md"
    path.write_text(text, encoding="utf-8", newline="\n")
    return path


def _readable(tmp_path, text):
    return check_readable(_file(tmp_path, text))


def _ready(tmp_path, text):
    """Distinct codes that *ready* adds to *readable*."""
    _file(tmp_path, text)
    return sorted({i.code for i in validate_tree(tmp_path, check="ready") if i.check == "ready"})


def _without_front(codes):
    return [c for c in codes if c not in FRONT_CODES]


def _error(text):
    """``{"code", "line"}`` of the error the reader raises, or None."""
    try:
        parse_article(text)
    except ArticleError as e:
        return {"code": "E-CRITIC" if isinstance(e.__cause__, CriticError) else "E-PARSE", "line": e.line}
    return None


# ---------------------------------------------------------------- the cases themselves

MARKDOWN, FRONTMATTER, MEASURE = _names("markdown"), _names("frontmatter"), _names("measure")
CRITIC, NOTATION = _names("critic"), _names("notation")
KINDS = {"para", "item", "table", "figure", "heading", "code", "rule", "math", "html", "comment", "embed", "footnote", "linkdef"}
EXTRA = {"item": {"marker", "number", "task"}, "heading": {"level"}, "code": {"info"}, "footnote": {"label"}}
STYLES = {"bold", "italic", "strike", "highlight", "code", "sub", "sup", "link"}


def test_there_are_enough_cases():
    assert len(MARKDOWN) >= 70 and len(FRONTMATTER) >= 15 and len(MEASURE) >= 20
    assert len(CRITIC) >= 60 and len(NOTATION) >= 30
    for folder in ("markdown", "frontmatter", "measure", "critic", "notation"):
        dirs = sorted(p.name for p in (ROOT / folder).iterdir() if p.is_dir() and p.name != "__pycache__")
        assert dirs == _names(folder)
        assert all((ROOT / folder / n / "expected.json").is_file() for n in dirs)


def _check_styles(runs):
    for (_, style), after in zip(runs, [*runs[1:], [None, None]]):
        words = style.split()
        assert words == sorted(words) and set(words) <= STYLES and style != after[1]


@pytest.mark.parametrize("name", MARKDOWN)
def test_markdown_case_is_well_formed(name):
    text, exp = _case("markdown", name)
    assert ("\r" in text) == name.endswith("-crlf")
    for k in ("readable", "ready"):
        assert exp[k] == sorted(set(exp[k]))
    if exp["error"]:
        assert set(exp) == {"error", "readable", "ready"}
        assert exp["readable"] == [exp["error"]["code"]]
        return
    assert set(exp) - {"open_comment"} == {
        "rubrics", "blocks", "quotes", "titles", "callouts", "runs", "gaps", "error", "readable", "ready"}
    assert ("open_comment" in exp) == ("W-COMMENT" in exp["readable"])
    assert all(set(r) - {"id"} == {"key", "title", "level", "classes"} for r in exp["rubrics"])
    base = {"id", "kind", "raw", "rubric", "div", "depth", "quote"}
    order = []
    for b in exp["blocks"]:
        assert b["kind"] in KINDS and set(b) == base | EXTRA.get(b["kind"], set())
        assert 0 <= b["rubric"] < len(exp["rubrics"])
        order += [n for n in b["quote"] if n not in order]
    assert order == list(range(len(exp["quotes"])))
    if exp["runs"] is None:
        assert exp["gaps"] is None and exp["titles"] is None and exp["callouts"] is None
        return
    assert len(exp["runs"]) == len(exp["blocks"])
    assert len(exp["titles"]) == len(exp["rubrics"]) and len(exp["callouts"]) == len(exp["quotes"])
    assert all(x is None for x, r in zip(exp["titles"], exp["rubrics"]) if r["level"] == 0)
    assert all(x is None for x, q in zip(exp["callouts"], exp["quotes"]) if q["callout"] is None)
    for runs in exp["titles"] + exp["callouts"]:
        _check_styles(runs or [])
    for b, runs in zip(exp["blocks"], exp["runs"]):
        for cell in ([c for row in runs or [] for c in row] if b["kind"] == "table" else [runs or []]):
            _check_styles(cell)


# ---------------------------------------------------------------- markdown/

GOOD = [n for n in MARKDOWN if _case("markdown", n)[1]["error"] is None]
BAD = [n for n in MARKDOWN if n not in GOOD]
PRINTED = [n for n in GOOD if _case("markdown", n)[1]["runs"] is not None]


def _with_div(a):
    """``(rubric index, div or None, block)`` in document order."""
    for n, r in enumerate(a.rubrics):
        for it in r.items:
            for b in it.blocks if isinstance(it, Div) else [it]:
                yield n, it if isinstance(it, Div) else None, b


def _quotes(blocks):
    """The quotes of the blocks in order of appearance, and for each block their indices."""
    quotes, of = [], []
    for b in blocks:
        for x in b.quote:
            if not any(y is x for y in quotes):
                quotes.append(x)
        of.append([next(n for n, y in enumerate(quotes) if y is x) for x in b.quote])
    out = []
    for x in quotes:
        d = {"callout": x.kind, "fold": x.fold, "title": x.title}
        if getattr(x, "id", None) is not None:
            d["id"] = x.id
        out.append(d)
    return out, of


@pytest.mark.parametrize("name", GOOD)
def test_markdown_reading(name):
    text, exp = _case("markdown", name)
    a = parse_article(text)
    assert [{"key": r.key, "title": r.title, "level": r.level, "classes": r.classes, **({"id": r.id} if r.id else {})}
            for r in a.rubrics] == exp["rubrics"]
    assert a.open_comment == exp.get("open_comment")
    placed = list(_with_div(a))
    quotes, of = _quotes([b for _, _, b in placed])
    blocks = []
    for (rubric, div, b), quote in zip(placed, of):
        blocks.append({
            "id": b.id, "kind": b.kind, "raw": b.raw, "rubric": rubric, "div": div and f"{div.kind}#{div.id}", "depth": b.depth,
            **{k: getattr(b, k) for k in EXTRA.get(b.kind, ())}, "quote": quote})
    assert blocks == exp["blocks"]
    assert quotes == exp["quotes"]


@pytest.mark.parametrize("name", BAD)
def test_markdown_error(name):
    text, exp = _case("markdown", name)
    assert _error(text) == exp["error"]


@pytest.mark.parametrize("name", GOOD)
def test_markdown_round_trip(name):
    text, _ = _case("markdown", name)
    assert write_article(parse_article(text)) == text.replace("\r\n", "\n")  # the line ends are the file's business


def _runs(runs):
    """``[text, style]`` pairs of the runs; neighbours of one style are one run."""
    out = []
    for r in runs:
        on = {"bold": r.bold, "italic": r.italic, "strike": r.strike, "highlight": r.highlight, "code": r.code,
              "link": r.address, r.script: r.script}
        style = " ".join(sorted(k for k, v in on.items() if v))
        if out and out[-1][1] == style:
            out[-1][0] += r.text
        elif r.text:
            out.append([r.text, style])
    return out


def _expected_lines(exp):
    """The printed article as ``[style, number, content]`` lines, built from a case as its README says."""
    lines, opened = [], set()
    for n, rubric in enumerate(exp["rubrics"]):
        if exp["titles"][n] is not None:
            lines.append([f"heading{rubric['level']}", None, exp["titles"][n]])
        elif rubric["level"]:
            continue  # hidden
        for b, runs in zip(exp["blocks"], exp["runs"]):
            if b["rubric"] != n:
                continue
            for q in b["quote"]:
                if q not in opened and exp["callouts"][q] is not None:
                    lines.append(["callout", None, exp["callouts"][q]])
                opened.add(q)
            if b["kind"] == "figure":
                lines.append(["figure", None, b["raw"]])
            elif b["kind"] == "rule":
                lines.append(["rule", None, []])
            elif runs is not None:
                lines.append([b["kind"], b.get("number"), runs])
    return lines


def _printed_lines(a, scheme):
    """The same lines from ``render_article_runs``. Its pairs are ``(style, content)``; the pair of a
    numbered item also has ``number``. What a style holds before a hyphen (``callout-para``) tells
    the exporters about the frame and is not compared."""
    lines = []
    for pair in render_article_runs(a, scheme, {}, "base", "fr"):
        style, x = pair
        style = style.rpartition("-")[2]
        content = x if style == "figure" else [[_runs(c) for c in row] for row in x] if style == "table" else _runs(x)
        lines.append([style, getattr(pair, "number", None), content])
    return lines


@pytest.mark.parametrize("name", PRINTED)
def test_markdown_runs(name, tmp_path):
    text, exp = _case("markdown", name)
    assert _printed_lines(parse_article(text), load_scheme(tmp_path)) == _expected_lines(exp)


@pytest.mark.parametrize("name", PRINTED)
def test_markdown_gaps(name):
    text, exp = _case("markdown", name)
    a = parse_article(text)
    blocks = list(a.blocks())
    got = {(next(n for n, b in enumerate(blocks) if b is g.block), g.kind) for g in gaps(a)}
    assert [{"block": n, "kind": k} for n, k in sorted(got)] == exp["gaps"]


@pytest.mark.parametrize("name", MARKDOWN)
def test_markdown_readable(name, tmp_path):
    text, exp = _case("markdown", name)
    issues = _readable(tmp_path, text)
    assert sorted({i.code for i in issues}) == exp["readable"]
    if exp["error"]:
        assert exp["error"]["line"] in [i.line for i in issues]
    if "open_comment" in exp:
        assert [i.line for i in issues if i.code == "W-COMMENT"] == [exp["open_comment"]]


@pytest.mark.parametrize("name", MARKDOWN)
def test_markdown_ready(name, tmp_path):
    text, exp = _case("markdown", name)
    assert _without_front(_ready(tmp_path, text)) == exp["ready"]


# ---------------------------------------------------------------- edit/

EDIT = _names("edit")


def _place(a, n):
    """The list that holds block ``n`` and its index there; the end of the last rubric for the number of blocks."""
    for r in a.rubrics:
        for k, it in enumerate(r.items):
            where = it.blocks if isinstance(it, Div) else r.items
            for i in range(len(it.blocks)) if isinstance(it, Div) else [k]:
                if n == 0:
                    return where, i
                n -= 1
    assert n == 0
    return a.rubrics[-1].items, len(a.rubrics[-1].items)


def _apply(a, edit):
    where, i = _place(a, edit["at"])
    if edit["op"] == "insert":
        quote = list(a.blocks())[edit["quote_of"]].quote[:] if "quote_of" in edit else []
        where.insert(i, Block(**{"id": None, **edit["block"]}, quote=quote))
    elif edit["op"] == "replace":
        for k, v in edit["set"].items():
            assert hasattr(where[i], k)
            setattr(where[i], k, v)
    else:
        b = where.pop(i)
        if edit["op"] == "move":
            where, i = _place(a, edit["to"])
            where.insert(i, b)
        else:
            assert edit["op"] == "delete"


def test_there_are_enough_edit_cases():
    assert len(EDIT) >= 20
    assert {p.name for n in EDIT for p in (ROOT / "edit" / n).iterdir()} == {"input.md", "edits.json", "expected.md"}


@pytest.mark.parametrize("name", EDIT)
def test_edit(name):
    d = ROOT / "edit" / name
    text, want = ((d / f).read_text(encoding="utf-8") for f in ("input.md", "expected.md"))
    a = parse_article(text)
    assert write_article(a) == text
    for edit in json.loads((d / "edits.json").read_text(encoding="utf-8")):
        _apply(a, edit)
    assert write_article(a) == want
    again = parse_article(want)
    if not name.startswith(("020-", "036-")):  # a paragraph becomes the text of an item, a comment a block in it
        assert [(b.kind, b.id) for b in again.blocks()] == [(b.kind, b.id) for b in a.blocks()]
    assert write_article(again) == want


# ---------------------------------------------------------------- frontmatter/


@pytest.mark.parametrize("name", FRONTMATTER)
def test_frontmatter_values(name):
    text, exp = _case("frontmatter", name)
    a = parse_article(text)
    assert a.meta == exp["meta"] and list(map(repr, a.meta.values())) == [repr(exp["meta"][k]) for k in a.meta]
    assert write_article(a) == text


@pytest.mark.parametrize("name", FRONTMATTER)
def test_frontmatter_reading(name):
    text, exp = _case("frontmatter", name)
    meta = parse_article(text).meta
    assert meta == exp["meta"]
    assert has_nested_front_matter(meta) == exp["old"]


@pytest.mark.parametrize("name", FRONTMATTER)
def test_frontmatter_writing(name):
    text, exp = _case("frontmatter", name)
    a = parse_article(text)
    assert write_article(a) == text
    if exp["written"] is not None:
        assert write_article(Article(exp["meta"])) == exp["written"]


@pytest.mark.parametrize("name", FRONTMATTER)
def test_frontmatter_readable(name, tmp_path):
    text, exp = _case("frontmatter", name)
    assert sorted({i.code for i in _readable(tmp_path, text)}) == exp["readable"]


@pytest.mark.parametrize("name", FRONTMATTER)
def test_frontmatter_ready(name, tmp_path):
    text, exp = _case("frontmatter", name)
    assert _ready(tmp_path, text) == exp["ready"]


# ---------------------------------------------------------------- ids/


@pytest.mark.parametrize("name", _names("ids"))
def test_new_ids(name):
    text, exp = _case("ids", name)
    a = parse_article(text)
    assert ensure_block_ids(a, exp["used"]) == exp["blocks"]
    assert new_measure_id(a, exp["used"]) == exp["measure"]
    others = exp.get("others", {})
    assert {kind: new_id(a, kind, exp["used"]) for kind in others} == others


# ---------------------------------------------------------------- measure/

MEASURED = [n for n in MEASURE if _case("measure", n)[1]["error"] is None]
UNMEASURED = [n for n in MEASURE if n not in MEASURED]


@pytest.mark.parametrize("name", MEASURED)
def test_measure_reading(name):
    text, exp = _case("measure", name)
    a = parse_article(text)
    assert [{"id": m.id, "method": m.method, "unit": m.unit, "nature": m.nature, "when": m.when, "default": m.default,
             "sel": m.sel, "attrs": {k: v for k, v in m.attrs.items() if k not in ("unit", "nature")}}
            for m in measures(a)] == exp["measures"]
    used = in_use(a)
    assert (used and used.id) == exp["in_use"]
    assert [m.id for m in measures(a) if is_lump_sum(m, office_scheme())] == exp.get("lump_sums", [])


@pytest.mark.parametrize("name", UNMEASURED)
def test_measure_error(name):
    text, exp = _case("measure", name)
    assert _error(text) == exp["error"]


@pytest.mark.parametrize("name", UNMEASURED)
def test_measure_error_ready(name, tmp_path):
    text, exp = _case("measure", name)
    assert _without_front(_ready(tmp_path, text)) == exp["ready"]


@pytest.mark.parametrize("name", MEASURED)
def test_measure_round_trip(name):
    text, _ = _case("measure", name)
    assert write_article(parse_article(text)) == text


@pytest.mark.parametrize("name", MEASURED)
def test_measure_printing(name, tmp_path):
    text, exp = _case("measure", name)
    a = parse_article(text)
    title = next((r.title for r in a.rubrics if r.key == "measure"), None)
    for field, mode in (("print_base", "base"), ("print_project", "project")):
        got = {}
        for lang in ("fr", "nl", "en"):
            got[lang], inside = [], False
            for style, x in render_article(a, load_scheme(tmp_path), {}, mode, lang):
                if style.startswith("heading"):
                    inside = x == title
                elif inside:
                    got[lang].append(x)
        assert got == exp[field]


@pytest.mark.parametrize("name", MEASURED)
def test_measure_ready(name, tmp_path):
    text, exp = _case("measure", name)
    assert _without_front(_ready(tmp_path, text)) == exp["ready"]


# ---------------------------------------------------------------- measure-text/

MEASURE_TEXT = json.loads((ROOT / "measure-text" / "cases.json").read_text(encoding="utf-8"))
_PROJECT = """---
spec_format: '1.0'
id: aa:1
scheme: AA
edition: '1'
code: '1'
title: Dalle
lang: fr
main_lang: fr
project: P1
---

## Mesurage {#measure}

"""


@pytest.mark.parametrize("case", MEASURE_TEXT, ids=[c["name"] for c in MEASURE_TEXT])
def test_measure_text(case, tmp_path):
    text = _PROJECT + case["rubric"] + "\n"
    assert {k: list(v) for k, v in differences(parse_article(text), load_scheme(tmp_path)).items()} == case["differs"]
    assert ("E-MEASURE-TEXT" in _ready(tmp_path, text)) == bool(case["differs"])
    assert "E-MEASURE-TEXT" not in _ready(tmp_path, text.replace("project: P1\n", ""))  # a library as published


# ---------------------------------------------------------------- critic/

def _critic_case(name):
    body, exp = _case("critic", name)
    assert sorted(exp) == sorted(["marks", "count", "accept", "reject", "issues"])
    assert body.endswith("\n") and "\r" not in body
    if name.endswith("-crlf"):  # the file is LF (git keeps it so); the case runs with CRLF endings
        body = body.replace("\n", "\r\n")
    return body, exp


@pytest.mark.parametrize("name", CRITIC)
def test_critic_marks(name):
    body, exp = _critic_case(name)
    marks = []
    for m in find_marks(body):
        marks.append({
            "line": body.count("\n", 0, m.start) + 1, "kind": m.kind, "meta": m.meta,
            "raw": body[m.start : m.end], "text": body[m.open_end : m.part_end],
            "new": body[m.mid_end : m.close_start] if m.kind == "sub" else None,
            "rationale": body[m.rationale.open_end : m.rationale.part_end] if m.rationale else None,
        })
    assert marks == exp["marks"]
    assert len(marks) == exp["count"]
    assert resolve(body, "accept") == exp["accept"]
    assert resolve(body, "reject") == exp["reject"]
    if "E-CRITIC" not in exp["issues"] and "-nested-" not in name:  # resolving can reveal the inner mark
        for mode in ("accept", "reject"):
            once = resolve(body, mode)
            assert resolve(once, mode) == once


@pytest.mark.parametrize("name", CRITIC)
def test_critic_issues(name, tmp_path):
    body, exp = _critic_case(name)
    article = (ROOT / "critic" / "_article.md").read_text(encoding="utf-8")
    text = article.replace("{{body}}", body.rstrip("\r\n") + "\n")
    if name.endswith("-crlf"):
        text = text.replace("\r\n", "\n").replace("\n", "\r\n")
    _file(tmp_path, text)
    issues = validate_tree(tmp_path)
    assert _without_front(sorted(i.code for i in issues)) == exp["issues"]
    if "E-CRITIC" in exp["issues"]:
        reason = "a substitution needs '~>'" if name[:3] in ("031", "072") else "" if name.startswith("033-") else "no closing '"
        assert all(i.message.startswith(f"CriticMarkup: {reason}") for i in issues if i.code == "E-CRITIC")


def test_critic_template_is_valid_without_marks(tmp_path):
    article = (ROOT / "critic" / "_article.md").read_text(encoding="utf-8")
    _file(tmp_path, article.replace("{{body}}", "Texte. ^b1"))
    assert validate_tree(tmp_path) == []


# ---------------------------------------------------------------- notation/

NOTATION_CODES = {"E-SCRIPT", "W-SCRIPT-OLD", "W-CALLOUT", "W-CALLOUT-KIND"}


def _spans(b):
    """Sub- and superscripts of a block's text as ``[kind, source]``, and the number of tags left open."""
    if b.kind in ("figure", "code", "comment"):
        return [], 0
    table = b.kind == "table"
    return [[x.kind, b.raw[x.start : x.end]] for x in find_spans(b.raw, table)], len(broken(b.raw, table))


def _values(b):
    """The visible values of a block's constructs: plain text, spans, tags left open."""
    return [{"plain": plain_value(v), "spans": [[k, t] for t, k in value_runs(v) if k], "open": len(broken_value(v))}
            for s in iter_segments(b.segments) for v in script_values(s)]


@pytest.mark.parametrize("name", NOTATION)
def test_notation_reading(name):
    text, exp = _case("notation", name)
    a = parse_article(text)
    assert write_article(a) == text
    quotes, of = _quotes(list(a.blocks()))
    blocks = []
    for b, quote in zip(a.blocks(), of):
        spans, open_ = _spans(b)
        blocks.append({"id": b.id, "kind": b.kind, "raw": b.raw, "quote": quote, "spans": spans, "open": open_,
                       **({"values": values} if (values := _values(b)) else {})})
    assert blocks == exp["blocks"]
    assert quotes == exp["quotes"]


@pytest.mark.parametrize("name", NOTATION)
def test_notation_issues(name, tmp_path):
    text, exp = _case("notation", name)
    assert [c for c in _ready(tmp_path, text) if c in NOTATION_CODES] == exp["issues"]
