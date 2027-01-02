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
# a blank that parts thousands, behind a group of at most three digits
_BLANK = re.compile(rf"(?<![0-9])([0-9]{{1,3}}){BLANKS}(?=[0-9]{{3}}(?![0-9]))")
_THOUSANDS = re.compile(r"\.(?=[0-9]{3}(?![0-9]))")
# what stands before a dot that parts thousands: groups, the first of one to three digits and not a lone `0`
_GROUPS = re.compile(r"(?!0(?:\.|\Z))[0-9]{1,3}(?:\.[0-9]{3})*")
_WHOLE = re.compile(rf"(-?)({NUMBER})")
_DECIMALS_BEFORE = re.compile(r"[0-9][.,]\Z")


def _join(m: re.Match) -> str:
    # no group of thousands: one that a letter leads (`EI1 120`), or that stands behind a point or comma (`2,5 000`)
    at = m.start()
    leads = at and (m.string[at - 1].isalpha() or _DECIMALS_BEFORE.search(m.string, max(at - 2, 0), at))
    return m[0] if leads else m[1]


def join_thousands(text: str) -> str:
    """The text without the blanks that part thousands; ``&nbsp;`` is a blank."""
    return _BLANK.sub(_join, text.replace("&nbsp;", "\u00a0"))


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
