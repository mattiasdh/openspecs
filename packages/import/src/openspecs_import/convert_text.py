# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

r"""The text of an article from the intermediate model into format 1.0: the same characters, with a backslash, an entity
or a tag only where the reader of format 1.0 would print something else.

A text is cut into tokens as the intermediate reader reads it (``text_tokens``, ``title_tokens``, ``table_tokens``). Each has
two forms: ``raw``, as it stands (a script already as ``<sub>…</sub>``, a link with its ``#^b2``), and ``safe``, which keeps the
intermediate reading whatever stands around it (``\_``, ``&#32;``, ``<strong>``). ``shortest`` looks for the text with the fewest
safe forms that its caller accepts, a caller that prints both texts and compares.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Callable

from . import inline, subsup
from .intermediate import critic as inter_critic
from .intermediate import inline as inter_inline
from .intermediate import render as inter_render
from .intermediate import subsup as inter_subsup
from .scan import CONSTRUCT, PUNCT, cell_text

__all__ = ["Token", "Tokens", "has_literal_stars", "new_construct", "new_link", "new_value", "shortest", "table_tokens",
           "text_tokens", "title_tokens"]

_BLOCK_OF_LINK = re.compile(r"#?\^(b\d+)$")
_TAG_IN_VALUE = re.compile(r"<(?=/?(?:sub|sup)[ \t]*>)", re.I)
_BLANKS = {" ": "&#32;", "\t": "&#9;", "\u00a0": "&nbsp;"}


# --- values, constructs, links


def new_value(v: str) -> str:
    """A value of the notation (option label, fill value…): ``~x~`` as ``<sub>x</sub>``, its other text unchanged."""
    runs = inter_subsup.value_runs(v)
    out = "".join(f"<{k}>{t}</{k}>" if k else _TAG_IN_VALUE.sub(r"\\<", t) for t, k in runs)
    if subsup.value_runs(out) != _joined_values(runs):
        raise ValueError(f"the value {v!r} has no form in 1.0")
    return out


def _joined_values(runs: list[tuple[str, str]]) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for t, k in runs:
        if out and out[-1][1] == k:
            out[-1] = out[-1][0] + t, k
        else:
            out.append((t, k))
    return out


def new_construct(source: str) -> tuple[str, bool]:
    """``(source, whether a script changed)`` of a construct ``{…}`` of a text."""
    s = inline._parse_construct(source[1:-1], 0)
    changed = False

    def value(v):
        nonlocal changed
        if v is None or not re.search(r"[~^<]", v):
            return v
        new = new_value(v)
        changed |= new != v
        return new

    if isinstance(s, (inline.Choice, inline.Prop)):
        for o in s.options:
            o.label = value(o.label)
    if isinstance(s, inline.Prop):
        s.name = value(s.name)
    if isinstance(s, inline.Fill):
        s.hint = value(s.hint)
    if isinstance(s, (inline.Prop, inline.Fill)):
        s.value = value(s.value)
        if "value" in s.attrs:
            s.attrs["value"] = value(s.attrs["value"])
    return (inline.write_inline([s]), True) if changed else (source, False)


def _in_table(source: str) -> str:
    r"""A construct as a cell holds it: ``\|`` separates, ``\\\|`` is a literal pipe."""
    return re.sub(r"(\\?)\|", lambda m: r"\\\|" if m[1] else r"\|", source)


def new_link(target: str) -> str:
    """The target of ``[[…]]``: ``CCTB 31.12.2#^b2`` for ``CCTB 31.12.2^b2``."""
    return _BLOCK_OF_LINK.sub(r"#^\1", target)


# --- tokens


@dataclass
class Token:
    raw: str
    safe: str
    sort: str = ""  # tokens of one sort are given back their raw form together


@dataclass
class Tokens:
    """The tokens of one text; ``escaped`` holds the places of those in their safe form."""

    items: list[Token] = field(default_factory=list)
    pairs: dict[int, int] = field(default_factory=dict)  # place of a token -> its group: both ends of an emphasis
    notes: list[tuple[str, str]] = field(default_factory=list)  # (kind, detail) of what is not as it was
    escaped: set[int] = field(default_factory=set)

    def text(self, escaped: set[int] | None = None) -> str:
        on = self.escaped if escaped is None else escaped
        return "".join(t.safe if n in on else t.raw for n, t in enumerate(self.items))

    def add(self, raw: str, safe: str | None = None, sort: str = "") -> None:
        self.items.append(Token(raw, raw if safe is None else safe, sort))


@dataclass
class _Stars:
    """A row of ``*`` as the intermediate printer matches it."""

    at: int  # place of its token
    count: int
    opens: bool
    closes: bool
    opened: list[int] = field(default_factory=list)
    closed: list[int] = field(default_factory=list)


class _Cutter:
    def __init__(self):
        self.out = Tokens()
        self.stars: list[_Stars] = []

    def edge(self) -> None:
        """Emphasis does not reach beyond here: the end of a text, of a cell or of a part of a mark."""
        rows, self.stars = self.stars, []
        group: dict[int, int] = {}
        for k, d in enumerate(rows):
            while d.closes and d.count > 0:
                o = next((m for m in range(k - 1, -1, -1) if rows[m].opens and rows[m].count > 0), None)
                if o is None:
                    break
                use = 2 if rows[o].count >= 2 and d.count >= 2 else 1
                rows[o].count -= use
                rows[o].opened.append(use)
                d.count -= use
                d.closed.append(use)
                both = {group.get(o, o), group.get(k, k)}
                group |= {m: min(both) for m, g in group.items() if g in both} | {o: min(both), k: min(both)}
                for m in range(o + 1, k):
                    rows[m].opens = rows[m].closes = False
        name = {1: "em", 2: "strong"}
        for k, d in enumerate(rows):
            self.out.items[d.at].safe = ("".join(f"</{name[u]}>" for u in d.closed) + "\\*" * d.count
                                         + "".join(f"<{name[u]}>" for u in reversed(d.opened)))
            if k in group:
                self.out.pairs[d.at] = rows[group[k]].at

    def stretch(self, chars: list[tuple[str, str]], before: str = " ", after: str = " ", links: bool = True,
                scripts: bool = True) -> None:
        """Text without notation. ``chars``: each character with its source; ``before`` and ``after``: what stands beside it."""
        s = "".join(c for c, _ in chars)
        source = [x for _, x in chars]
        spans = {}
        if scripts and re.search(r"[~^]", s):
            addresses = [m.span() for m in inter_render._ADDRESS.finditer(s)]
            spans = {x.start: x for x in inter_subsup.find_spans(s) if not any(a <= x.start < b for a, b in addresses)}
        add, i, n = self.out.add, 0, len(s)
        while i < n:
            c = s[i]
            if c == "\\" and i + 1 < n and s[i + 1] in PUNCT:
                add("".join(source[i : i + 2]), "\\" + s[i + 1], "\\")
                i += 2
            elif links and c in "[<hH" and (link := inter_render._link_at(s, i)):
                label, address, end = link
                if label:
                    k = i + 1 + len(label)
                    add("[")
                    self.stretch(chars[i + 1 : k], "[", "]", False)
                    add("".join(source[k:end]), f"](<{address}>)", "address")
                else:
                    add("".join(source[i:end]), f"<{address}>" if c != "<" else None, "address")
                i = end
            elif i in spans:
                x = spans[i]
                rows, self.stars = self.stars, []
                add(f"<{x.kind}>")
                self.stretch(chars[i + 1 : x.end - 1], links=False, scripts=False)
                self.edge()
                add(f"</{x.kind}>")
                self.stars = rows
                self.out.notes.append(("script", s[i : x.end]))
                i = x.end
            elif c == "*":
                k = i
                while k < n and s[k] == "*":
                    k += 1
                a, b = s[i - 1] if i else before, s[k] if k < n else after
                self.stars.append(_Stars(len(self.out.items), k - i, not b.isspace(), not a.isspace()))
                add("".join(source[i:k]), "", "*")
                i = k
            else:
                x = source[i]
                add(x, _BLANKS.get(c) or ("\\" + c if c in PUNCT else x), "blank" if c in _BLANKS else c)
                i += 1


def text_tokens(raw: str) -> Tokens:
    """The tokens of the text of a paragraph or item. ``ValueError`` (``InlineError``) where the intermediate reader refuses it."""
    inter_inline.parse_inline(raw)
    cut = _Cutter()
    _text(cut, raw)
    return cut.out


def _text(cut: _Cutter, s: str) -> None:
    """The walk of ``intermediate.inline.parse_inline``, which keeps no offsets, with the source of each part."""
    chars: list[tuple[str, str]] = []
    beside = " "  # before the stretch being read
    i, n = 0, len(s)

    def flush(after: str) -> None:
        nonlocal chars, beside
        cut.stretch(chars, beside, after)
        chars, beside = [], after

    while i < n:
        c = s[i]
        if c == "\\" and i + 1 < n and s[i + 1] in "\\{}[":
            chars.append((s[i + 1], s[i : i + 2]))
            i += 2
        elif c == "{" and (mark := inter_critic.scan_mark(s, i)):
            flush(" ")
            cut.edge()
            cut.out.add(s[i : mark.open_end])
            _text(cut, s[mark.open_end : mark.part_end])
            if mark.kind == "sub":
                cut.out.add(s[mark.part_end : mark.mid_end])
                _text(cut, s[mark.mid_end : mark.close_start])
            cut.out.add(s[mark.close_start : mark.end])
            i = mark.end
        elif c == "{":
            end = inter_inline._find_close(s, i) + 1
            flush("x")
            source, script = new_construct(s[i:end])
            if script:
                cut.out.notes.append(("script", s[i:end]))
            cut.out.add(source)
            i = end
        elif s.startswith("[[", i):
            target, end = inter_inline._parse_link(s, i)
            flush("x")
            _link(cut, s[i:end], target)
            i = end
        else:
            chars.append((c, c))
            i += 1
    flush(" ")
    cut.edge()


def _link(cut: _Cutter, source: str, target: str) -> None:
    new = new_link(target)
    shown = inter_render._LINK_BLOCK.sub("", target)
    raw = source if new == target else f"[[{inter_inline._esc_link(new)}]]"
    if raw != source:
        cut.out.notes.append(("link", source))
    name = inter_inline._esc_link(new.split("|")[0])
    cut.out.add(raw, raw if "|" in shown else f"[[{name}|{inter_inline._esc_link(shown)}]]", "link")


def has_literal_stars(cell: str) -> bool:
    """Whether the intermediate printer takes a part of a row of stars for emphasis and left the rest as text: ``(*) … (**)``
    printed ``(…) (*)``. Those stars were signs of the text, and Markdown reads them so."""
    cut = _Cutter()
    cut.stretch([(c, c) for c in cell])
    rows = cut.stars
    cut.edge()
    return any(d.count and (d.opened or d.closed) for d in rows)


def title_tokens(raw: str) -> Tokens:
    """The tokens of a title, which holds no notation."""
    cut = _Cutter()
    cut.stretch([(c, c) for c in raw])
    cut.edge()
    return cut.out


def table_tokens(raw: str) -> Tokens:
    """The tokens of a table. The intermediate reader keeps its text as it is, constructs too; they become notation."""
    cut = _Cutter()
    for n, row in enumerate(raw.split("\n")):
        if n:
            cut.out.add("\n")
        if set(row.strip()) <= set("|-: "):
            cut.out.add(row)
            continue
        _row(cut, row)
    return cut.out


def _row(cut: _Cutter, row: str) -> None:
    chars: list[tuple[str, str]] = []
    beside = " "  # before the stretch being read; blanks there are not of the cell

    def flush(after: str) -> None:
        nonlocal beside
        a, b = 0, len(chars)
        while beside == " " and a < b and chars[a][0].isspace():
            a += 1
        while after == " " and b > a and chars[b - 1][0].isspace():
            b -= 1
        for part in (chars[:a], None, chars[b:]):
            if part is None:
                cut.stretch(chars[a:b], beside, after)
            elif part:
                cut.out.add("".join(c for c, _ in part))
        chars.clear()
        beside = after

    i = 0
    while i < len(row):
        c = row[i]
        if c == "\\" and i + 1 < len(row):
            chars.extend((x, x) for x in row[i : i + 2])
            i += 2
        elif c == "|":
            flush(" ")
            cut.edge()
            cut.out.add("|")
            i += 1
        elif c == "{" and CONSTRUCT.match(row, i) and (found := _construct_in_row(row, i)):
            source, end, script = found
            flush("x")
            cut.out.add(source)
            if source != row[i:end]:
                cut.out.notes.append(("script" if script else "escaped", row[i:end]))
            i = end
        else:
            chars.append((c, c))
            i += 1
    flush(" ")
    cut.edge()


def _construct_in_row(row: str, i: int) -> tuple[str, int, bool] | None:
    """``(source for the new cell, end, whether a script changed)`` of the construct at ``i``; None when it is malformed."""
    try:
        end = inter_inline._find_close(row, i) + 1
        source = row[i:end]
        written = r" \| " in source and " | " not in source  # pipes escaped already
        new, script = new_construct(cell_text(source) if written else source)
    except ValueError:
        return None
    return source if written and not script else _in_table(new), end, script


# --- the fewest safe forms


def shortest(tokens: Tokens, good: Callable[[str], bool]) -> bool:
    """Set ``tokens.escaped`` to a smallest set of safe forms whose text is ``good``: none of them can go without
    the others. False when even all of them do not do."""
    if good(tokens.text(set())):
        tokens.escaped = set()
        return True
    on = {n for n, t in enumerate(tokens.items) if t.raw != t.safe}
    if not good(tokens.text(on)):
        return False
    units: dict[str, dict[int, set[int]]] = {}
    for n in sorted(on):
        units.setdefault(tokens.items[n].sort, {}).setdefault(tokens.pairs.get(n, n), set()).add(n)

    def give_back(some: list[set[int]]) -> None:
        nonlocal on
        without = on.difference(*some)
        if good(tokens.text(without)):
            on = without
        elif len(some) > 1:
            give_back(some[len(some) // 2 :])
            give_back(some[: len(some) // 2])

    before = None
    while on != before:  # a form given back late may free one looked at early
        before = on
        for sort in sorted(units, key=lambda x: x != "blank"):  # rather ``1\\.  text`` than an entity for a blank
            groups = units[sort]
            if some := [g & on for g in groups.values() if g & on]:
                give_back(some)
    tokens.escaped = on
    return True
