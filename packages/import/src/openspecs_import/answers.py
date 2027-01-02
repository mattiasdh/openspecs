# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The answers that an article gives in two languages (OpenSpecs 1.0, section 11; shared cases:
``conformance/answers``, which the TypeScript package ``openspecs-project`` runs too).

An answer is the selection of a choice, property or variant, what is kept or dropped of an optional part, and
the value of a fill or property. Both go by id. The caller reads pending marks as rejected. Measurements are
E-MEASURE-LANG's.
"""
from __future__ import annotations

import re
import unicodedata

from .article import Article, segments_of
from .blocks import Div
from .inline import Choice, Fill, Prop, iter_segments
from .number_text import BLANKS, NUMBER, join_thousands, number_parts

__all__ = ["compare_answers", "numbers_in"]

# blocks in which no construct is read
_NO_NOTATION = frozenset({"code", "comment", "math", "html", "rule", "linkdef", "embed"})
# the flags that carry the answer of a part
_FLAGS = {"variant": ("sel",), "optional": ("keep", "drop")}


# --- numbers ------------------------------------------------------------------------


_TAG = re.compile(r"</?su[bp][ \t]*>", re.I)
_RAISED = re.compile("[⁰¹²³⁴-⁹]+|[₀-₉]+")
# a hyphen or dash that starts the text is a minus, also with a blank behind it
_LEADING = re.compile(rf"^\s*[-–−]{BLANKS}?(?=[0-9])")
_NUMBERS = re.compile("[-−]?" + NUMBER)


def _one_form(sign: str, whole: str, part: str = "") -> str:
    """A number in its one form: no zeros before the whole part, nor after the decimals."""
    decimals = part.rstrip("0")
    return sign + re.sub("^0+(?=[0-9])", "", whole) + (f".{decimals}" if decimals else "")


def numbers_in(text: str) -> list[str]:
    """The numbers in a text, each in one form: `1 000` and `1.000` give `1000`, `2,5` gives `2.5` (format, section
    6.6)."""
    text = _LEADING.sub("-", text.replace("&nbsp;", "\u00a0"))
    # digits in super- or subscript are a number of their own: a sign parts them from what is around them
    parted = _RAISED.sub(lambda m: f"|{unicodedata.normalize('NFKC', m[0])}|", _TAG.sub("|", text))
    joined = join_thousands(parted)
    out = []
    for m in _NUMBERS.finditer(joined):
        token, sign = m[0], ""
        if token[0] in "-−":
            # a minus sign counts where it does not join two words or numbers, as in `13501-1`, and is not that of `+/-`
            at = m.start()
            sign = "" if at and joined[at - 1].isalnum() or joined[:at].endswith("+/") else "-"
            token = token[1:]
        parts = number_parts(token)
        if len(parts) > 2:  # two separators or more make no number, such as a date or a version: its parts are numbers
            out += [_one_form("" if i else sign, part) for i, part in enumerate(parts)]
        else:
            out.append(_one_form(sign, *parts))
    return out


# --- comparing ----------------------------------------------------------------------


def _one_line(value: str | None) -> str | None:
    """A value without its line breaks."""
    return value and re.sub(r"\s*[\r\n]\s*", " ", value).strip()


def _answers(a: Article) -> dict[tuple[str, str], tuple[list[str] | None, str | None]]:
    """``(kind, id) -> (selection, value)``, None where not answered, in the order of the text. Of two with one id the
    first counts. The selection of a variant is ``sel``, that of an optional part ``keep`` or ``drop``. An empty
    selection or value is no answer."""
    out: dict = {}
    for item in (it for r in a.rubrics for it in r.items):
        if isinstance(item, Div):
            flag = next((k for k, v in item.attrs.items() if v is True and k in _FLAGS[item.kind]), None)
            out.setdefault((item.kind, item.id), ([flag] if flag else None, None))
        for b in item.blocks if isinstance(item, Div) else [item]:
            if b.kind in _NO_NOTATION:
                continue
            for s in iter_segments(segments_of(b)):
                if isinstance(s, Choice):
                    out.setdefault(("choice", s.id), (s.sel or None, None))
                elif isinstance(s, Prop):
                    out.setdefault(("prop", s.id), (s.sel or None, _one_line(s.value) or None))
                elif isinstance(s, Fill):
                    out.setdefault(("fill", s.id), (None, _one_line(s.value) or None))
    return out


def _same(a: tuple, b: tuple) -> bool:
    (sel, value), (other_sel, other_value) = a, b
    if (sel if sel is None else sorted(sel)) != (other_sel if other_sel is None else sorted(other_sel)):
        return False
    if value is None or other_value is None:
        return value == other_value
    return numbers_in(value) == numbers_in(other_value)


def compare_answers(main: Article, translation: Article) -> list[tuple[str, str]]:
    """``(kind, id)`` of the answers that differ, in the order of the main file. What only one file has is
    E-TRANSL-IDS's."""
    other = _answers(translation)
    return [key for key, answer in _answers(main).items() if key in other and not _same(answer, other[key])]
