# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

r"""Subscript ``~text~`` and superscript ``^text^`` in clause text.

One scanner for the validator, the renderer and the importers.

A span opens at an unescaped ``~`` or ``^`` and closes at the next unescaped one of the same
character. Its content is not empty and holds no blank, no other unescaped ``~`` or ``^``, no
``|``; a subscript does not start with ``>`` (``~>`` belongs to CriticMarkup). A doubled delimiter
(``~~``, ``^^``) is always literal. A backslash before ASCII punctuation escapes it. Constructs
(``{…}``, ``[[…]]``) never stand inside a span: callers scan the text between them.

Everything else is literal text, as library articles write it: ``1~230 V``, ``(~1m²)``,
``λ ~ 0,05``. Only a delimiter that looks like a forgotten closing (``broken``: right after a
letter, or for ``^`` also a digit or ``)``, and right before a letter, digit, ``+`` or ``-``) is
reported.

Values of the notation (option labels, fill values and prompts, property names and values) are not
Markdown: only the two spans and the escapes ``\~`` and ``\^`` count in them (``value_runs``). A
target that holds plain text only (the e-Procurement Excel, an IFC or bSDD value) takes
``plain_value``: ``B~fl~-s1`` gives ``Bfl-s1``.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterator

__all__ = ["KIND", "Span", "broken", "escape_spans", "find_spans", "plain_value", "value_runs"]

KIND = {"~": "sub", "^": "sup"}
_PUNCT = set("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~")
_URL = re.compile(r"(?:https?://|www\.)\S+")


@dataclass(frozen=True)
class Span:
    kind: str  # "sub" | "sup"
    start: int
    end: int  # after the closing delimiter


def _delimiters(s: str) -> Iterator[int]:
    """Offsets of the unescaped ``~`` and ``^``."""
    i, n = 0, len(s)
    while i < n:
        if s[i] == "\\" and i + 1 < n and s[i + 1] in _PUNCT:
            i += 2
            continue
        if s[i] in KIND:
            yield i
        i += 1


def _close(s: str, i: int, live: set[int]) -> int:
    """Offset of the delimiter closing the one at ``i``, or -1."""
    c, n = s[i], len(s)
    if (i - 1 in live and s[i - 1] == c) or i + 1 >= n or s[i + 1] == c or s.startswith("~>", i):
        return -1
    k = i + 1
    while k < n:
        if s[k] == "\\" and k + 1 < n and s[k + 1] in _PUNCT:
            k += 2
            continue
        if s[k] == c:
            return -1 if s[k + 1 : k + 2] == c else k
        if s[k].isspace() or s[k] in "~^|":
            return -1
        k += 1
    return -1


def find_spans(s: str) -> list[Span]:
    """Sub- and superscripts of a text without constructs, in order."""
    marks = list(_delimiters(s))
    live = set(marks)
    out: list[Span] = []
    at = 0
    for i in marks:
        if i < at:
            continue
        k = _close(s, i, live)
        if k >= 0:
            out.append(Span(KIND[s[i]], i, k + 1))
            at = k + 1
    return out


def broken(s: str) -> list[int]:
    """Offsets of the delimiters that look like a sub- or superscript left open."""
    spans = find_spans(s)
    urls = [m.span() for m in _URL.finditer(s)]
    marks = list(_delimiters(s))
    live = set(marks)
    out = []
    for i in marks:
        if any(x.start <= i < x.end for x in spans) or any(a <= i < b for a, b in urls):
            continue
        prev, nxt = s[i - 1 : i], s[i + 1 : i + 2]
        if i - 1 in live or not prev or not nxt:
            continue
        attached = prev.isalpha() or (s[i] == "^" and (prev.isdecimal() or prev == ")"))
        if attached and (nxt.isalpha() or nxt.isdecimal() or nxt in "+-"):
            out.append(i)
    return out


def escape_spans(s: str) -> str:
    """Literal source text with the delimiters escaped that would read as a span (importers)."""
    cut = sorted(p for x in find_spans(s) for p in (x.start, x.end - 1))
    out, at = [], 0
    for p in cut:
        out += [s[at:p], "\\"]
        at = p
    return "".join(out) + s[at:]


def _value_text(s: str) -> str:
    """A stretch of a value with ``\\~`` and ``\\^`` resolved; any other backslash is text."""
    out, i = [], 0
    while i < len(s):
        n = 2 if s[i] == "\\" and i + 1 < len(s) and s[i + 1] in _PUNCT else 1
        out.append(s[i + 1] if n == 2 and s[i + 1] in KIND else s[i : i + n])
        i += n
    return "".join(out)


def value_runs(s: str) -> list[tuple[str, str]]:
    """``(text, script)`` runs of a value, ``script`` being ``""``, ``"sub"`` or ``"sup"``."""
    out, at = [], 0
    for x in find_spans(s):
        out += [(s[at : x.start], ""), (s[x.start + 1 : x.end - 1], x.kind)]
        at = x.end
    out.append((s[at:], ""))
    return [(_value_text(t), k) for t, k in out if t]


def plain_value(s: str) -> str:
    """A value for a plain-text target: the marks removed, the text kept."""
    return "".join(t for t, _ in value_runs(s))
