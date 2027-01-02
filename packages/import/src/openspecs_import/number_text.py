# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2027 Mattias D'Hooghe
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""How a value of a construct is read as a number (OpenSpecs 1.0, section 6.6), as ``openspecs-core/number``."""
from __future__ import annotations

import re

__all__ = ["BLANKS", "NUMBER", "join_thousands", "number_parts", "read_number"]

BLANKS = "[ \u00a0\u2009\u202f]"
# the digits, points and commas of a number, as the source of a pattern
NUMBER = r"[0-9]+(?:[.,][0-9]+)*"
# digits with the groups of three that blanks part off behind them
_BLANKED = re.compile(rf"[0-9]+(?:{BLANKS}[0-9]{{3}}(?![0-9]))+")
_BLANK = re.compile(f"({BLANKS})")
_THOUSANDS = re.compile(r"\.(?=[0-9]{3}(?![0-9]))")
# what stands before a dot that parts thousands: groups, the first of one to three digits that does not begin with `0`
_GROUPS = re.compile(r"(?!0)[0-9]{1,3}(?:\.[0-9]{3})*")
_WHOLE = re.compile(rf"(-?)({NUMBER})")
_DECIMALS_BEFORE = re.compile(r"[0-9][.,]\Z")


def _is_first(digits: str) -> bool:
    """Whether digits can be the first group of thousands: one to three, not beginning with ``0``."""
    return len(digits) <= 3 and not digits.startswith("0")


def _join(m: re.Match) -> str:
    at = m.start()
    # digits and blanks, in turn
    joined, *rest = _BLANK.split(m[0])
    grouped = (_is_first(joined) and not (at and m.string[at - 1].isalpha())
               and not _DECIMALS_BEFORE.search(m.string, max(at - 2, 0), at))
    for blank, digits in zip(rest[::2], rest[1::2]):
        joined += digits if grouped else blank + digits
        grouped = grouped or _is_first(digits)  # a group that was not joined may itself be the first one
    return joined


def join_thousands(text: str) -> str:
    """The text without the blanks that part thousands; ``&nbsp;`` is a blank. Such a blank stands behind a first group
    of one to three digits that does not begin with ``0``, or behind the groups of three that follow it. No letter leads
    the first group (``EI1 120``), and it is not behind a point or a comma of a number (``2,5 000``)."""
    return _BLANKED.sub(_join, text.replace("&nbsp;", "\u00a0"))


def number_parts(token: str) -> list[str]:
    """The parts of a ``NUMBER``, its blanks joined: whole and decimals. A dot before exactly three digits parts
    thousands and is left out when only groups of thousands stand before it: ``1234.567`` and ``0.035`` are decimals.
    More than two parts are no number, as in a date."""
    def thousands(m: re.Match) -> str:
        return "" if _GROUPS.fullmatch(m.string, 0, m.start()) else "."

    return _THOUSANDS.sub(thousands, token).replace(",", ".").split(".")


def read_number(text: str) -> tuple[str, str, str] | None:
    """``(sign, whole, decimals)`` of the number that a text wholly is, its digits as written; None where it is none."""
    m = _WHOLE.fullmatch(join_thousands(text.strip()))
    if not m:
        return None
    whole, *rest = number_parts(m[2])
    return None if len(rest) > 1 else (m[1], whole, rest[0] if rest else "")
