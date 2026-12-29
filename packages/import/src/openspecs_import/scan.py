# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""What is read before the notation of a clause: code spans and comments (OpenSpecs 1.0, section 5,
order of reading). Constructs and marks inside them are text. Shared by the readers of blocks, constructs,
scripts, marks and printed text, so that all of them skip the same.
"""
from __future__ import annotations

import re
from bisect import bisect_right

__all__ = ["CONSTRUCT", "PUNCT", "TICKS", "CodeSpans", "cell_text", "comment_close", "comment_end", "table_cells"]

PUNCT = frozenset("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~")  # what a backslash escapes in Markdown
TICKS = re.compile(r"`+")
CONSTRUCT = re.compile(r"\{(?:choice|fill|prop|ref|measure)#")
"""What Word and Excel files, being XML, cannot hold."""
_BLANK_LINE = re.compile(r"\n(?=[ \t>]*\r?\n)")
_PIPE = re.compile(r"(\\\\)?\\\|")
_CELL = re.compile(r"(?<!\\)\|")


class CodeSpans:
    """Where the code spans of a string end. The runs of backticks are listed once, so that many of
    them without a partner cost no more than one look at the string. ``paragraphs``: the string holds
    more than one block, and a code span ends in its own paragraph."""

    def __init__(self, s: str, paragraphs: bool = False):
        self.s = s
        self.paragraphs = paragraphs
        self.runs: dict[int, list[int]] | None = None  # length -> offsets of the runs of that length
        self.blank: list[int] = []  # offsets of the blank lines

    def end(self, i: int) -> int:
        """Offset after the code span that opens at ``i``, or -1."""
        if self.runs is None:
            self.runs = {}
            for m in TICKS.finditer(self.s):
                self.runs.setdefault(len(m[0]), []).append(m.start())
            if self.paragraphs:
                self.blank = [m.start() for m in _BLANK_LINE.finditer(self.s)]
        n = TICKS.match(self.s, i).end() - i
        at = self.runs.get(n, [])
        k = bisect_right(at, i)
        if k == len(at) or bisect_right(self.blank, i) != bisect_right(self.blank, at[k]):
            return -1
        return at[k] + n


def comment_close(s: str, i: int) -> str | None:
    """The closing sign of the comment that opens at ``i``, or None when none opens."""
    return "%%" if s.startswith("%%", i) else "-->" if s.startswith("<!--", i) else None


def comment_end(s: str, i: int, close: str) -> int:
    """Offset after the closing sign of the comment opened at ``i``, or -1."""
    k = s.find(close, i + 2)
    return k + len(close) if k >= 0 else -1


def table_cells(row: str) -> list[tuple[str, int]]:
    """``(text, offset)`` of what stands between the pipes of a table row: a cell ends at each ``|``
    without a backslash before it. A row that starts or ends with a pipe has an empty cell there."""
    out, at = [], 0
    for m in _CELL.finditer(row):
        out.append((row[at : m.start()], at))
        at = m.end()
    return [*out, (row[at:], at)]


def cell_text(cell: str) -> str:
    r"""A cell as its notation reads it: ``\|`` separates, ``\\\|`` is a literal pipe, ``\|`` of a construct."""
    return _PIPE.sub(lambda m: r"\|" if m[1] else "|", cell)
