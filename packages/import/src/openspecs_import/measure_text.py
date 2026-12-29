# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Whether the rubric ``measure`` prints another unit or nature than the measurement in use (``E-MEASURE-TEXT``), or its
measurement is not settled (``E-MEASURE``).

A measurement prints its unit, method and nature itself. Where somebody typed or kept them as text beside it (``Unité de
mesure : m²``, ``Aard van de overeenkomst: Forfaitaire Hoeveelheid (FH)``), what prints after the choices made is compared with
its data. Only a text that leaves no doubt counts: one unit, or one nature, in words that are known. An open
choice, a second unit, a unit for a part of the work (``m³ pour le béton``) or an unknown word: nothing is said.
Shared cases: ``conformance/measure``.
"""
from __future__ import annotations

import re

from .article import Article
from .measures import RUBRIC, in_use, is_decided, keys_of, measures
from .render import printed_lines

__all__ = ["differences", "is_unsettled"]

_LABELS = (
    ("unit", "fr", r"unité de mesure"), ("unit", "nl", r"meeteenheid"),
    ("nature", "fr", r"nature du marché"), ("nature", "nl", r"aard van (?:de )?overeenkomst"),
    ("", "", r"code de mesurage|meetcode"),
)
_LABEL = [(what, lang, re.compile(rf"(?:{words})\s*:\s*(.*)", re.I | re.S)) for what, lang, words in _LABELS]

_ANY_LABEL = re.compile(rf"\W*(?:{'|'.join(words for _, _, words in _LABELS)})\b", re.I)

# how clauses write a unit beside its code and name in the profile
_UNITS = {
    "fr": {"m2": "m2", "m3": "m3", "dm2": "dm2", "dm3": "dm3", "pc": "st", "pce": "st", "pièces": "st", "ml": "lm",
           "heures": "u", "jours": "d", "€": "EUR", "fft": "EUR"},  # a lump sum is counted in euro
    "nl": {"m2": "m2", "m3": "m3", "dm2": "dm2", "dm3": "dm3", "stuks": "st", "m1": "m", "lopende m": "lm", "€": "EUR"},
}
_NATURES = {"som over geheel": "PG", "som over het geheel": "PG"}

_NUMBERS = re.compile(r"(?:\d+\s*[.,]\s*(?:et\b\s*|en\b\s*)?)*")
_REST = r"(?=\s*(?:$|[.,(])|\s+(?:compris|inclus|inbegrepen)\b)"  # not "m³ pour le béton"
_BLANK = re.compile(r"[\s.,(]*…")
_ALTERNATIVE = re.compile(r"\d+\s*[.,]|\[|…|[-–—](?:\s|$)|(?:option|optie|choix|keuze|soit|ou|of|ofwel)\b", re.I)


def _names(table: dict, lang: str) -> dict[str, str]:
    return {str(v[x]).casefold(): k for k, v in table.items() for x in (lang, f"{lang}_label") if v.get(x)}


def _pattern(words) -> str:
    return "(?:" + "|".join(sorted(map(re.escape, words), key=len, reverse=True)) + ")"


class _Words:
    """The words for a unit or a nature, and what a text says with them."""

    def __init__(self, words: dict[str, str], before: str = "", after: str = ""):
        self.words = words
        one = _pattern(words)
        self.value = re.compile(rf"{before}({one}){after}{_REST}", re.I)
        self.any = re.compile(rf"(?<![\w/]){one}(?![\w/'’])", re.I)

    def starts(self, text: str) -> bool:
        return self.any.match(re.sub(r"^(?:par|per)\s+", "", text, flags=re.I)) is not None

    def key(self, text: str) -> tuple[str, str] | None:
        """``(the word, its key)`` of a text that says one of them, and nothing else that could count."""
        m = self.value.match(text)
        if m is None or _BLANK.match(text, m.end()):
            return None
        # re.I matches more than casefold makes equal, as the dotless i: such a word is not known for certain
        key = self.words.get(m[1].casefold())
        return (m[1], key) if key and {self.words.get(x.casefold()) for x in self.any.findall(text)} == {key} else None


def _words(what: str, lang: str, scheme) -> _Words:
    if what == "unit":
        return _Words(_names(scheme.units, lang) | _UNITS[lang], before=r"(?:par\s+|per\s+)?")
    codes = {str(v[x]): k for k, v in scheme.natures.items() for x in ("fr", "nl") if v.get(x)} | scheme.nature_aliases
    words = {x.casefold(): k for x, k in codes.items()} | _names(scheme.natures, "fr") | _names(scheme.natures, "nl") | _NATURES
    return _Words(words, after=rf"(?:\s*\({_pattern(codes)}\))?")


def _said(lines: list[str], scheme) -> dict[str, tuple[str, str]]:
    """For ``unit`` and ``nature`` the word that the lines print and its key, where they leave no doubt."""
    found: dict[str, list[tuple[str, str] | None]] = {"unit": [], "nature": []}
    what, words, is_open = "", None, False
    for line in lines:
        line = " ".join(line.split())
        label = next(((w, lang, m[1]) for w, lang, rx in _LABEL if (m := rx.match(line))), None)
        if label:
            what, lang, line = label
            words = _words(what, lang, scheme) if what else None
            is_open = True
        if words is None:
            continue
        text = line[_NUMBERS.match(line).end() :]
        if not text:  # the value stands below
            continue
        # behind a value, a line that is neither another nor an alternative explains it
        if is_open or _ALTERNATIVE.match(line) or words.starts(text):
            found[what].append(words.key(text))
            is_open = False
    return {k: some[0] for k, some in found.items() if some and None not in some and len({x[1] for x in some}) == 1}


def _same(what: str, one: str, other: str) -> bool:
    """A running metre is a metre: which of the two a clause writes is no contradiction."""
    return one == other or what == "unit" and {one, other} == {"m", "lm"}


def differences(a: Article, scheme) -> dict[str, tuple[str, str]]:
    """``{"nature": ("PG", "QF")}``: for the unit and the nature, the word that the rubric prints and the key of the
    measurement in use, where they are not the same. Empty when nothing is certain."""
    rubrics = [r for r in a.rubrics if r.key == RUBRIC]
    m = in_use(a) if rubrics else None
    if m is None or not (m.default or is_decided(a)):  # the first of several, for want of a choice
        return {}
    try:
        said = _said(printed_lines(Article(a.meta, rubrics), scheme), scheme)
    except ValueError:  # a mark to review: the text is not settled
        return {}
    unit, nature = keys_of(m, scheme)
    data = {"unit": unit if unit in scheme.units else None, "nature": nature if nature in scheme.natures else None}
    return {k: (word, data[k]) for k, (word, key) in said.items() if data[k] and not _same(k, key, data[k])}


def is_unsettled(a: Article) -> bool:
    """Whether the rubric tells how to measure in published text alone, without a measurement: the conversion leaves
    such text where it does not say with certainty which unit, method and nature go together."""
    return not measures(a) and any(_ANY_LABEL.match(b.raw) for r in a.rubrics if r.key == RUBRIC for b in Article({}, [r]).blocks())
