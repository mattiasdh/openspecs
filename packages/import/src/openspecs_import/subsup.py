# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

r"""Subscript ``<sub>…</sub>`` and superscript ``<sup>…</sup>`` in clause text and in the values of constructs
(OpenSpecs 1.0, section 5; shared cases: ``conformance/notation``).

One scanner for the validator and the renderer. Tag names in any case. A pair holds blanks, emphasis, escapes and links, no
construct and no part of a mark; tags in code, comments and links are not looked at. A tag without a partner, or
crossed with another pair, stays as typed (``broken``). Of two equal opening tags the outer one takes the
closing tag. The signs ``~x~`` and ``^x^`` of the intermediate model are read by ``intermediate.subsup`` only.

Values of the notation (option labels, fill values and prompts, property names and values, the method of
a measurement) are not Markdown: only the two tags and the escape ``\<`` count in them (``value_runs``). A
target that holds plain text only (the e-Procurement Excel, an IFC or bSDD value) takes
``plain_value``: ``B<sub>fl</sub>-s1`` gives ``Bfl-s1``.
"""
from __future__ import annotations

import re
from typing import NamedTuple

from .critic import MarkScanner
from .scan import CONSTRUCT, PUNCT, TICKS, CodeSpans, comment_close, comment_end, table_cells

__all__ = ["Span", "Tag", "broken", "broken_value", "find_spans", "pair_tags", "plain_value", "tag_at", "value_runs"]


class Span(NamedTuple):
    kind: str  # "sub" | "sup"
    start: int
    text_start: int
    text_end: int
    end: int  # after the closing tag


class Tag(NamedTuple):
    """A tag; ``at`` and ``end`` are offsets, or any two numbers its reader knows it by."""

    kind: str
    closes: bool
    at: int
    end: int


_TAG = re.compile(r"<(/?)(sub|sup)[ \t]*>", re.I)
_STOP = re.compile(r"[\\`%<{\[]")
_LINK = re.compile(r"\[\[(?:\\[\\\]]|(?!\]\])[^\n])*(\]\])?")
_CLOSE = re.compile(r"(?:\\.|[^\\{}])*(\})?", re.S)


def tag_at(s: str, i: int) -> Tag | None:
    """The tag that stands at ``i``."""
    m = _TAG.match(s, i)
    return Tag(m[2].lower(), bool(m[1]), i, m.end()) if m else None


def pair_tags(tags: list[Tag], spans: list[Span], open_: list[int]) -> None:
    """Pair the tags of one stretch of text: adds the pairs to ``spans``, the others to ``open_``."""
    stack: list[Tag] = []
    for t in tags:
        same = next((n for n, x in enumerate(stack) if x.kind == t.kind), None)
        if not t.closes:
            if same is None:
                stack.append(t)
            else:  # a tag within the same tag: the closing one is that of the outer
                open_.append(t.at)
        elif same is not None and same == len(stack) - 1:
            o = stack.pop()
            spans.append(Span(t.kind, o.at, o.end, t.at, t.end))
        else:  # alone, or crossed: the pairs it crosses are none either
            open_.append(t.at)
            if same is not None:
                open_ += [x.at for x in stack[same:]]
                del stack[same:]
    open_ += [x.at for x in stack]


def _scan(s: str, start: int, end: int, spans: list[Span], open_: list[int],
          marks: MarkScanner, code: CodeSpans) -> None:
    tags: list[Tag] = []

    def cut() -> None:
        pair_tags(tags, spans, open_)
        tags.clear()

    i = start
    no_link = 0  # no link closes before this offset
    while (m := _STOP.search(s, i, end)) is not None:
        i = m.start()
        c = s[i]
        if c == "\\":
            i += 2 if s[i + 1 : i + 2] in PUNCT else 1
        elif c == "`":
            k = code.end(i)
            i = k if 0 <= k <= end else TICKS.match(s, i).end()
        elif sign := comment_close(s, i):
            k = comment_end(s, i, sign)
            i = end if k < 0 else k
        elif c == "{" and CONSTRUCT.match(s, i):
            cut()
            k = _CLOSE.match(s, i + 1)
            i = k.end() if k[1] else i + 1
        elif c == "{" and (mark := marks.scan(i)[0]) and mark.end <= end:
            cut()
            _scan(s, mark.open_end, mark.part_end, spans, open_, marks, code)
            if mark.kind == "sub":
                _scan(s, mark.mid_end, mark.close_start, spans, open_, marks, code)
            i = mark.end
        elif c == "[" and i >= no_link and (link := _LINK.match(s, i)):
            if link[1]:
                i = link.end()  # tags around it apply to its text
            else:
                no_link = link.end()
                i += 2
        elif tag := tag_at(s, i):
            tags.append(tag)
            i = tag.end
        else:
            i += 1
    cut()


def _scripts(s: str, table: bool) -> tuple[list[Span], list[int]]:
    spans: list[Span] = []
    open_: list[int] = []
    if not _TAG.search(s):  # most texts
        return spans, open_
    marks, code = MarkScanner(s), CodeSpans(s)
    if table:
        at = 0
        for row in s.split("\n"):
            for cell, offset in table_cells(row):
                _scan(s, at + offset, at + offset + len(cell), spans, open_, marks, code)
            at += len(row) + 1
    else:
        _scan(s, 0, len(s), spans, open_, marks, code)
    return sorted(spans, key=lambda x: x.start), sorted(open_)


def find_spans(s: str, table: bool = False) -> list[Span]:
    """Sub- and superscripts of the text of a block outside its constructs, in order; one within another
    comes after it. ``table``: the text is a table, whose cells are apart."""
    return _scripts(s, table)[0]


def broken(s: str, table: bool = False) -> list[int]:
    """Offsets of the tags without a partner."""
    return _scripts(s, table)[1]


def _value(v: str) -> tuple[list[Span], list[int]]:
    tags, i = [], 0
    while (m := _STOP.search(v, i)) is not None:
        i = m.start()
        if tag := tag_at(v, i):
            tags.append(tag)
            i = tag.end
        else:
            i += 2 if v[i] == "\\" and v[i + 1 : i + 2] in PUNCT else 1
    spans: list[Span] = []
    open_: list[int] = []
    pair_tags(tags, spans, open_)
    return sorted(spans, key=lambda x: x.start), sorted(open_)


def broken_value(v: str) -> list[int]:
    """Offsets of the tags without a partner in a value."""
    return _value(v)[1]


def value_runs(v: str) -> list[tuple[str, str]]:
    """``(text, script)`` runs of a value, ``script`` being ``""``, ``"sub"`` or ``"sup"``; within two pairs
    the inner one counts."""
    if "<" not in v:
        return [(v, "")] if v else []
    # at each tag of a pair: where it ends, and the script it opens or closes
    edges = sorted(e for x in _value(v)[0] for e in ((x.start, x.text_start, x.kind), (x.text_end, x.end, "")))
    out: list[tuple[str, str]] = []
    stack = [""]
    at = 0
    for start, end, kind in [*edges, (len(v), len(v), "")]:
        text = v[at:start].replace("\\<", "<")
        if text and out and out[-1][1] == stack[-1]:
            out[-1] = (out[-1][0] + text, stack[-1])
        elif text:
            out.append((text, stack[-1]))
        if kind:
            stack.append(kind)
        elif len(stack) > 1:
            stack.pop()
        at = end
    return out


def plain_value(v: str) -> str:
    """A value for a plain-text target: the tags removed, the text kept."""
    return "".join(t for t, _ in value_runs(v))
