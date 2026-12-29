# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The measurements of an article, ``{measure#m1: method | unit=m2 | nature=QF}`` (OpenSpecs 1.0, section 7):
which there are, which one is in use, and how one prints.

An article may hold several: one for each variant (``when``), or a choice that the project makes (``sel``).
"""
from __future__ import annotations

import re

from .article import Article, Div, segments_of
from .inline import Choice, Measure, Prop, Segment, iter_segments
from .runs import Run, merge_runs, value_text

__all__ = ["RUBRIC", "clashing", "in_use", "is_decided", "is_lump_sum", "keys_of", "measures", "method_text", "render_measure"]

RUBRIC = "measure"
"""The key of the rubric where measurements stand."""


def measures(a: Article) -> list[Measure]:
    """Every measurement of the article, in the order of the document."""
    return [s for b in a.blocks() for s in iter_segments(segments_of(b)) if isinstance(s, Measure)]


def _printed(a: Article) -> tuple[list[Segment], set[str]]:
    """The notation in what a project prints, and the ids of the variants it prints."""
    from .render import shown_variants, variant_groups  # it prints measurements, and so reads this module
    segments: list[Segment] = []
    ids: set[str] = set()
    for r in a.rubrics:
        shown = {d.id for g in variant_groups(r.items) for d in shown_variants(g)}
        ids |= shown
        for it in r.items:
            if not isinstance(it, Div) or (it.id in shown if it.kind == "variant" else not it.attrs.get("drop")):
                for b in it.blocks if isinstance(it, Div) else [it]:
                    segments += iter_segments(segments_of(b))
    return segments, ids


def _options(segments: list[Segment]) -> set[str]:
    return {x for s in segments if isinstance(s, (Choice, Prop)) for x in s.sel or (o.id for o in s.options if o.default)}


def _candidates(a: Article) -> tuple[list[Measure], set[str]]:
    """The measurements that count, which are those in the parts that print, and the ids that ``when`` can wait for: those of the selected variants and options."""
    if not measures(a):  # most articles of a library
        return [], set()
    segments, ids = _printed(a)
    return [s for s in segments if isinstance(s, Measure)], ids | _options(segments)


def _in_use(every: list[Measure], selected: set[str]) -> tuple[Measure | None, list[Measure]]:
    """``(the measurement in use, those between which what is selected leaves the choice)``."""
    if chosen := next((m for m in every if m.sel), None):
        return chosen, []
    some = [m for m in every if selected.intersection(m.when)]
    if len({m.id for m in some}) > 1 and (len({frozenset(m.when) for m in some}) > 1 or not any(m.default for m in some)):
        return None, some
    some = some or [m for m in every if not m.when] or every
    return next((m for m in some if m.default), some[0] if some else None), []


def in_use(a: Article) -> Measure | None:
    """The selected one; else the one that goes with what is selected; else, among those that go with nothing, the
    default or the first; else the first. One in a variant or optional part that does not print is left out.
    None without measurement, and when what is selected leads to several (``clashing``)."""
    return _in_use(*_candidates(a))[0]


def clashing(a: Article) -> list[Measure]:
    """The measurements that what is selected leads to, when they are several and nothing tells which counts: they
    go with other variants or options, or with the same and none is the default."""
    return _in_use(*_candidates(a))[1]


def is_decided(a: Article) -> bool:
    """Whether the one in use is settled: there is no other, it is selected, or it goes with something selected.
    Where that is only the default of a group, the group itself is the open decision."""
    every, selected = _candidates(a)
    return len(every) < 2 or not _in_use(every, selected)[1] and any(m.sel or selected.intersection(m.when) for m in every)


def keys_of(m: Measure, scheme) -> tuple[str | None, str | None]:
    """The keys of the unit and nature in the profile, for a code or alias in any case; as written where it knows
    none. A sum to justify (``SAJ``) is counted in euro, whatever unit is written."""
    def key(find, code):
        try:
            return find(code) if code and find else code
        except KeyError:
            return code
    nature = key(getattr(scheme, "nature_key", None), m.nature)
    return "EUR" if nature == "SAJ" and m.unit else key(getattr(scheme, "unit_key", None), m.unit), nature


def is_lump_sum(m: Measure, scheme) -> bool:
    """Whether a measurement is a global price in euro, which is how a lump sum is written. Its quantity is
    1 where no quantity line says otherwise."""
    return keys_of(m, scheme) == ("EUR", "PG")


# --- printing


def _name(table, key: str, lang: str) -> str:
    """The name of a unit, nature or label in the profile, in Dutch where it has none in the language; the key as
    written when the profile does not know it."""
    names = (table or {}).get(key) or {}
    return str(names.get(lang) or names.get("nl") or key)


_BREAK = re.compile(r"(?<!\\)<br[ \t]*/?>", re.I)


def method_text(method: str) -> list[Run]:
    """The method of a measurement; ``<br>`` is a line break in it."""
    return [r for n, line in enumerate(_BREAK.split(method)) for r in ([Run("\n")] if n else []) + value_text(line.strip())]


def render_measure(m: Measure, ctx, mark: str = "") -> list[Run]:
    """What a measurement prints: a line for its unit, its method and its nature, each behind the label of the profile;
    without the ones that it does not have. What is not measured (``PM``) has a dash for a unit.
    ``ctx``: a ``render.RenderContext``. ``mark``: stands at the end of the first line."""
    unit, nature = keys_of(m, ctx.scheme)
    names, units, natures = (getattr(ctx.scheme, x, None) for x in ("measure_labels", "units", "natures"))
    lines = [(name, value) for name, value in (
        ("unit", [Run(_name(units, unit, ctx.lang) if unit else "-")] if unit or nature == "PM" else []),
        ("method", method_text(m.method)),
        ("nature", [Run(_name(natures, nature, ctx.lang))] if nature else [])) if value]
    colon = " : " if ctx.lang == "fr" else ": "
    out: list[Run] = []
    for n, (name, value) in enumerate(lines):
        out += [Run(("\n" if n else "") + _name(names, name, ctx.lang) + colon), *value, *([Run(mark)] if mark and not n else [])]
    return merge_runs(out)
