# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""What a check or a command reports: ``Issue``, and the codes with their check and level.

``readable`` asks whether the notation of OpenSpecs in a file is well formed, ``ready`` whether the article is
complete for a tender (OpenSpecs 1.0, section 9).
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Literal

__all__ = ["CODES", "FIXED", "Issue", "LEVELS"]

LEVELS = ("error", "warning", "info", "off")

_READABLE = {
    "E-PARSE": "error", "E-CRITIC": "error", "E-FORMAT": "error", "W-DIV": "warning", "W-COMMENT": "warning",
    "W-FRONT-NESTED": "warning",
}
_READY = {
    "E-FRONT": "error", "W-FRONT-TYPO": "warning", "E-CLASS": "error", "E-RUBRIC": "error",
    "E-BLOCKID-DUP": "error", "W-BLOCKID-FORM": "warning",
    "E-SEL": "error", "E-DEFAULT": "error", "E-PROPREF": "error", "E-REF": "error", "W-LINK": "warning",
    "E-SCRIPT": "error", "W-SCRIPT-OLD": "warning",
    "E-CALLOUT": "error", "W-CALLOUT": "warning", "W-CALLOUT-KIND": "warning",
    "W-CRITIC": "warning", "W-OPEN": "warning", "W-ARTICLE-FILE": "warning",
    "E-TRANSL-IDS": "error", "W-TRANSL-STALE": "warning", "W-ANSWER-LANG": "warning", "W-MANUAL": "warning",
    "E-MEASURE": "error", "E-MEASURE-LANG": "error", "E-UNIT": "error", "E-NATURE": "error",
    "E-MEASURE-TEXT": "error",
    "W-VARIANT-UNSELECTED": "warning",
}
CODES: dict[str, tuple[str, str]] = {
    **{k: ("readable", v) for k, v in _READABLE.items()}, **{k: ("ready", v) for k, v in _READY.items()}}
"""Code -> ``(check, level)``. ``E-RUBRIC`` belongs to *readable* for notation in the title of a rubric."""

FIXED = frozenset(k for k, v in _READABLE.items() if v == "error")
"""The codes whose level a profile cannot change: the file is not read."""


@dataclass
class Issue:
    """``level`` and ``check`` are those of the code unless given."""

    path: Path
    code: str
    message: str
    level: Literal["error", "warning", "info"] | None = None
    line: int | None = None
    check: Literal["readable", "ready"] | None = None

    def __post_init__(self) -> None:
        check, level = CODES[self.code]
        self.check = self.check or check
        self.level = self.level or level
