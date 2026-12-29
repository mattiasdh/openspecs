# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""What the published lines of the rubric ``measure`` say, as measurements. For the
converter alone: it reads articles of the intermediate model.

The CCTB writes a line for the unit, the method and the nature, with their alternatives as a choice on the line and as
variants or numbered paragraphs below it; the BBW writes the three lines anew in each variant. ``settle`` makes one
measurement of each alternative, where the text says for certain what goes together: there is one of each, or the same
numbers stand on both sides (``1. m² / 2. pc`` with ``1. QF / 2. QP``), or a dash goes with ``PM``, or the lists are
as long as each other and nothing speaks against their order. Any other text is ``Unsettled``: it stays as published."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field, replace
from functools import lru_cache

from .intermediate import article as inter_article
from .intermediate import critic as inter_critic
from .intermediate import inline as inter_inline
from .intermediate import render as inter_render
from .scheme import Scheme

__all__ = ["LUMP_SUM", "Row", "Settled", "same_metre", "settle"]

LUMP_SUM = "fft"
"""The word of the CCTB for a lump sum (*forfait*), which stands where a unit does. It becomes ``EUR``, with the nature that
the text prints beside it, or ``PG`` where it prints none."""

_LABELS = {"unit": r"unité de mesure|meeteenheid", "method": r"code de mesurage|meetcode",
           "nature": r"nature du marché|aard van (?:de )?overeenkomst"}
_LABEL = {k: re.compile(rf"\s*(?:{words})(?:\s*[:,]\s*|\s+|$)", re.I) for k, words in _LABELS.items()}
_NEXT_LABEL = re.compile(rf"\n(?=\s*(?:{'|'.join(_LABELS.values())})\s*[:,])", re.I)
_DEFAULT = re.compile(r"\s*\((?:par défaut|standaard)\)", re.I)
_NUMBER = re.compile(r"\s*\d\s*\.\s*\d\s+(?=[A-Z])"  # "1.2 Longueur nette"; "1.2 m" is a length
                     r"|\s*(?:\d{1,2}\s*\.(?:\s*,(?=\s*\d))?\s*|\d{1,2}\s*,\s+|\d{1,2}\s+(?:et|ou|en|of)\s+(?=\d)|(?:et|ou|en|of)\s+(?=\d)|\d{1,2}\s+(?=(?:[A-Z]{2}\b|[^\W\d]{1,3}$)))+")
_OPTION = re.compile(r"\s*(?:-\s+)?(?:…\s*)?OPTION\s*(\d)(?!\d)\s*(\(\s*par défaut\s*\))?\s*:?\s*", re.I)  # the dots are a box to tick
_HEADING = re.compile(r"[^\W\d_a-zà-ÿ]{4,}(?:\s+[^\W\d_a-zà-ÿ]{4,})*")


_CHOSEN = re.compile(r"\s*choix opéré\s*:\s*", re.I)  # of a choice that stands on the line
_BESIDE = re.compile(r"\s*(?:<br>)?\s*(?:[(.,;:–-]|(?:suivant|selon|volgens|met inbegrip|incl)\b)", re.I)  # what follows a unit and is about it
_TAG = re.compile(r"<(?=/?(?:sub|sup)[ \t]*>|br[ \t]*/?>)", re.I)  # one that is text


def same_metre(unit: str | None) -> str:
    """A running metre is a metre: the BBW writes the one in its text and the other in its list."""
    return "m" if unit == "lm" else unit or ""


class Unsettled(Exception):
    """The text does not say for certain what goes together; the first argument is a key of ``convert._CHECKS``."""


@dataclass
class Row:
    """A measurement as the text gives it. ``unit``: "" for none, where nothing is measured."""

    unit: str
    nature: str
    method: str = ""
    default: bool = False
    sel: bool = False
    sources: set[str] = field(default_factory=set)  # ids of the blocks, variants and options that it comes from


@dataclass
class Settled:
    """``rows``: the measurements, or with a ``doubt`` what they may be. ``gone``: the blocks and variants whose place they
    take. ``bare``: blocks that stay without the label they start with, by ``id()``: their new source."""

    rows: list[Row] = field(default_factory=list)
    gone: list = field(default_factory=list)
    bare: dict[int, str] = field(default_factory=dict)
    doubt: str = ""
    notes: set[str] = field(default_factory=set)  # what a person may look at although it is settled


@dataclass
class _Alt:
    """An alternative for one of the three: ``text`` is the method, or what a unit or nature says beside its key."""

    text: str = ""
    key: str = ""
    numbers: frozenset[int] = frozenset()
    default: bool = False
    sel: bool = False
    sources: set[str] = field(default_factory=set)
    told: bool = False  # it goes only with the measurement whose unit its text names


@dataclass
class _Text:
    """A text of the rubric: a block, or a part of one that starts with a label of its own."""

    raw: str
    block: inter_article.Block

    @property
    def segments(self) -> list:
        return inter_inline.parse_inline(self.raw)

    @property
    def choices(self) -> list[inter_inline.Choice]:
        return [s for s in self.segments if isinstance(s, inter_inline.Choice)]

    @property
    def is_open(self) -> bool:
        """Whether it holds something to decide or fill in, or is no text."""
        return self.block.kind not in ("para", "item") or self.block.callout is not None or any(
            isinstance(s, (inter_inline.Choice, inter_inline.Fill, inter_inline.Prop, inter_inline.PropRef)) for s in self.segments)


@dataclass
class _Section:
    """What stands behind a label: its ``head``, and what follows up to the next label."""

    head: _Text
    label: str  # as written
    rest: list = field(default_factory=list)  # ``_Text`` and variants

    @property
    def variants(self) -> list[inter_article.Div]:
        return [x for x in self.rest if isinstance(x, inter_article.Div)]

    @property
    def texts(self) -> list[_Text]:
        return [x for x in ([self.head] if self.head.raw.strip() else []) + self.rest if isinstance(x, _Text)]


class _Reader:
    def __init__(self, scheme: Scheme, refs: dict):
        self.scheme, self.refs = scheme, refs
        self.gone: list = []
        self.bare: dict[int, str] = {}
        self.notes: set[str] = set()
        self.doubts: list[str] = []  # what leaves the text unsettled although the alternatives can be read
        self.undecided = False  # whether a choice of the method stays in the text

    # --- values

    def value(self, segments: list) -> str:
        """Text as the value of a measurement: sub- and superscripts as tags, ``<br>`` for a line break, its other
        formatting left out; a blank to fill in as the dots that it printed."""
        ctx = inter_render.RenderContext("base", "fr", self.scheme, self.refs)
        out = []
        for text, _, _, script, _ in inter_render.md_link_runs(inter_render._inline_md(segments, ctx)):
            text = _TAG.sub(r"\\<", text)
            out.append(f"<{script}>{text}</{script}>" if script else text)
        return re.sub(r"[ \t]*\n[ \t]*", "<br>", "".join(out).strip())

    def options(self, t: _Text) -> list[tuple[str, inter_inline.Option | None, bool]]:
        """``(value, option, whether it is selected)`` of a text for each option of its one choice; one without a choice."""
        if len(t.choices) > 1 or any(c.multi for c in t.choices):
            raise Unsettled("notation")
        if not t.choices:
            return [(self.value(t.segments), None, False)]
        c = t.choices[0]
        return [(self.value([replace(c, options=[replace(o, default=False)]) if s == c else s for s in t.segments]), o, o.id in (c.sel or []))
                for o in c.options]

    def unit(self, text: str) -> tuple[str, str] | None:
        """``(key, what else it says)`` of a text that names one unit: ``per stuk (volledig kanaal)``. "" for a dash."""
        known, _ = _words(self.scheme)
        s = _CHOSEN.sub("", text).strip()
        if s.rstrip(" .") in ("-", "–", "—"):
            return "", ""
        bare = re.sub(r"^(?:par|per)\s+", "", s, flags=re.I)
        m = re.match(_any(known) + r"(?=$|[\s.,;:(<])", bare, re.I)
        if m is None:
            thing = re.match(r"per\s+(?!lopende\b)([a-z]{4,})\b", s, re.I)  # "per lopende" lacks its word
            return ("st", s) if thing and not self.other_unit(s, "st") else None
        left = bare[m.end() :]
        if not left.strip(" ."):
            return known[m[0].casefold()], ""
        # "m² pour le béton" is the unit of a part of the work
        if self.other_unit(left) or not _BESIDE.match(left) and bare == s:
            return None
        return known[m[0].casefold()], s

    def other_unit(self, text: str, but: str | None = None) -> bool:
        known, _ = _words(self.scheme)
        text = re.sub(r"\d\s+(?=m|cm|kg)", "0", text)
        return any(known[m[0].casefold()] != but for m in re.finditer(rf"(?<![\d\w][ \u00a0])(?<![\w/’']){_any(known)}(?![\w/’'])", text, re.I))

    def nature(self, text: str) -> tuple[str, str] | None:
        """The same for a nature: ``Pro Memorie (PM). Inbegrepen in de prijs`` is ``PM``, and the sentence."""
        _, known = _words(self.scheme)
        one = _any(known)
        text = _CHOSEN.sub("", text).strip(' "')
        m = re.match(rf"({one})(?:\s*\(({one})\))?(?=$|[\s.,;:(<])\s*[.,;:]?\s*(?:<br>)?", text, re.I)
        if m is None or m[2] and known[m[2].casefold()] != known[m[1].casefold()]:
            return None
        left = text[m.end() :].strip()
        # "PG : prix global / an" says the same nature twice
        if any(known[x[0].casefold()] != known[m[1].casefold()] for x in re.finditer(rf"(?<!\w){one}(?!\w)", left, re.I)) or re.match(r"(?:pour|voor)\b", left, re.I):
            return None
        return known[m[1].casefold()], left

    # --- the alternatives of a section

    def keyed(self, kind: str, s: _Section | None) -> list[_Alt]:
        """The units or natures that a section names."""
        if s is None:
            return []
        read = getattr(self, kind)

        def alt(text: str, sources, default=False, sel=False) -> _Alt:
            numbers, plain = _numbered(_DEFAULT.sub("", text))
            if (found := read(plain)) is None:
                raise Unsettled(kind)
            return _Alt(found[1], found[0], numbers, default or _DEFAULT.search(text) is not None, sel, set(sources))

        def on_line(t: _Text) -> list[_Alt]:
            out = []
            for text, option, sel in self.options(t):
                parts = re.split(r"\s+/\s+|(?<=[A-Z]{2})/(?=[A-Z]{2}\b)|\s+of\s+", text)
                if len(parts) == 1 or any(read(_numbered(_DEFAULT.sub("", p))[1]) is None for p in parts):
                    parts = [text]
                out += [alt(p, [t.block.id, option and option.id], bool(option and option.default), sel) for p in parts]
            return out

        self.gone.append(s.head.block)
        line = next((t for t in s.texts if t is s.head or t.choices), None)
        numbered = [t for t in s.texts if _numbered(self.value(t.segments))[0]] if not s.variants else []
        left = [t for t in s.texts if t is not line and t not in numbered]
        if any(t.is_open for t in left):
            # what follows a nature that its own line tells is about something else (03.08.401)
            if kind != "nature" or s.variants or numbered or line is not s.head or line.is_open or read(self.value(line.segments)) is None:
                raise Unsettled("notation")
        if s.variants:
            self.gone += [*s.variants, *([line.block] if line else [])]
            out = [alt(self.value(inter_inline.parse_inline("\n".join(b.raw for b in d.blocks))), [d.id, *(b.id for b in d.blocks)],
                       bool(d.attrs.get("default")), bool(d.attrs.get("sel"))) for d in s.variants]
            if line:
                try:
                    said = on_line(line)
                except Unsettled:
                    raise Unsettled("line") from None
                first, other = ({x.key for x in some if x.default} for some in (said, out))
                if {x.key for x in said} != {x.key for x in out} or first and other and first != other:
                    raise Unsettled("line")
                for x, y in zip(out, said):
                    if len(said) == len(out) and x.key == y.key:
                        x.sel, x.default, x.sources = x.sel or y.sel, x.default or y.default, x.sources | y.sources
            return out + self.beside(kind, left, alt)
        if len(numbered) > 1:
            if line and line not in numbered:
                raise Unsettled(kind)
            self.gone += [t.block for t in numbered]
            return [x for t in numbered for x in on_line(t)]
        if line is None:
            raise Unsettled(kind)
        self.gone.append(line.block)
        return on_line(line)

    def beside(self, kind: str, left: list[_Text], alt) -> list[_Alt]:
        """The alternatives that stand as text beside the variants (94.51.1a): for a proposal, with what is said before
        them. Nothing tells for certain that they are alternatives of the variants."""
        out, before = [], []
        for t in left:
            text = self.value(t.segments)
            try:
                x = alt(text, [t.block.id])
            except Unsettled:
                before.append(text)
                continue
            x.text = "<br>".join(filter(None, (*before, x.text)))
            out.append(x)
            before = []
        if out:
            self.doubts.append(kind)
        return out

    def methods(self, s: _Section | None, wanted: set[int]) -> list[_Alt]:
        """The methods of a section. ``wanted``: the numbers that tell the units and natures apart. A text that a
        measurement cannot hold stays in the rubric, and so does what the alternatives have in common."""
        if s is None:
            return []
        if s.variants:
            return self.method_variants(s)
        if (found := self.method_options(s)) is not None:
            return found
        numbered = [t for t in s.texts if (n := _numbered(self.value(t.segments))[0]) and n <= wanted]
        if len(wanted) > 1 and len(numbered) > 1:
            if any(t.is_open for t in s.texts):
                raise Unsettled("notation")
            out = []
            for t in s.texts:
                if t in numbered:
                    numbers, text = _numbered(self.value(t.segments))
                    out.append(_Alt(text, "", numbers, sources={t.block.id}))
                elif out and t.block.id and any(x in numbered for x in s.texts[s.texts.index(t) :]):
                    out[-1].text += "<br>" + self.line(t)
                    out[-1].sources.add(t.block.id)
                else:
                    self.keep(s, t)
                    continue
                self.gone.append(t.block)
            return out
        if any(t.is_open for t in s.texts):
            t = s.head
            if len(s.texts) == 1 and s.texts[0] is t and len(t.choices) == 1 and self.decides(t) and not any(isinstance(x, (inter_inline.Fill, inter_inline.Prop)) for x in t.segments):
                self.gone.append(t.block)
                return [_Alt(_numbered(text)[1], "", _numbered(text)[0], o.default, sel, {t.block.id, o.id}) for text, o, sel in self.options(t)]
            self.undecided |= any(self.decides(t) for t in s.texts)
            return []  # it stays, its label too
        self.gone += [s.head.block, *(t.block for t in s.texts)]
        if not s.texts:
            return []
        numbers, first = _numbered(self.line(s.texts[0]))
        return [_Alt("<br>".join([first, *map(self.line, s.texts[1:])]), "", numbers, sources={t.block.id for t in s.texts})]

    def decides(self, t: _Text) -> bool:
        """Whether a text holds a choice of the method. ``exprimées en cm | dm`` is none."""
        return any(not {self.option(o).casefold() for o in c.options} <= {"mm", "cm", "dm", "m"} for c in t.choices)

    def option(self, o: inter_inline.Option) -> str:
        return self.value([inter_inline.Choice("c1", [replace(o, default=False)])])

    def method_options(self, s: _Section) -> list[_Alt] | None:
        """The methods of ``Choix opéré : OPTION 1 | OPTION 2``, whose texts stand beside it; None for another section, or
        where something else is to be decided or no option has its text."""
        c = s.head.choices[0] if len(s.head.choices) == 1 else None
        said = [_OPTION.match(self.option(o)) for o in c.options] if c else []
        if not all(said) or not said and not _OPTION.match(s.head.raw.replace("*", "")):
            return None
        out: list[_Alt] = []
        for t in [s.head, *s.rest]:
            if t is not s.head and t.choices or any(isinstance(x, (inter_inline.Prop, inter_inline.PropRef)) for x in t.segments):
                return None
            text = self.value([x for x in t.segments if x != c]) if t is s.head else self.line(t)
            for line in text.split("<br>"):
                if re.fullmatch(r"\s*(?:choix opéré\s*:?\s*)?", line, re.I):
                    continue
                if m := _OPTION.match(line):
                    if int(m[1]) != len(out) + 1 or said and (len(out) >= len(said) or said[len(out)][1] != m[1]):
                        return None
                    o = c.options[len(out)] if said else None
                    out.append(_Alt(line[m.end() :], default=m[2] is not None or o is not None and o.default,
                                    sel=o is not None and o.id in (c.sel or []), sources={s.head.block.id, t.block.id, o and o.id}, told=True))
                elif not out:
                    return None
                else:
                    out[-1].text = "<br>".join(filter(None, (out[-1].text, line)))
                    out[-1].sources.add(t.block.id)
        if len(out) < 2 or said and len(out) != len(said):
            return None
        self.gone += [s.head.block, *(t.block for t in s.rest)]
        return out

    def method_variants(self, s: _Section) -> list[_Alt]:
        out: list[_Alt] = []
        of: list[list[_Alt]] = []  # the alternatives of each variant
        for d in s.variants:
            first = len(out)
            texts = [_Text(b.raw, b) for b in d.blocks]
            some = [t for t in texts if t.choices]
            if any(t.block.kind not in ("para", "item") or t.block.callout or any(isinstance(x, (inter_inline.Prop, inter_inline.PropRef)) for x in t.segments)
                   for t in texts) or len(some) > 1:
                raise Unsettled("notation")
            if any(isinstance(x, inter_inline.Fill) for t in texts for x in t.segments):
                self.notes.add("blank")
            for n in range(len(some[0].choices[0].options) if some else 1):
                lines, option, sel = [], None, False
                for t in texts:
                    if t in some:
                        text, option, sel = self.options(t)[n]
                    else:
                        text = self.value(t.segments)
                    lines.append(("- " if t.block.kind == "item" else "") + text)
                numbers, text = _numbered("<br>".join(x for x in lines if x))
                is_default = bool(d.attrs.get("default"))
                if option and is_default and not any(o.default for o in some[0].choices[0].options):
                    raise Unsettled("default")
                out.append(_Alt(text, "", numbers, is_default and (option is None or option.default),
                                bool(d.attrs.get("sel")) and (option is None or sel), {d.id, *(b.id for b in d.blocks), *([option.id] if option else [])}))
            of.append(out[first:])
        self.gone += s.variants
        summary = next((t for t in s.texts if len(t.choices) == 1 and len(t.choices[0].options) == len(of)), None)
        words = set().union(*(_said(x.text) for x in out))
        for t in s.texts:
            if t is summary:
                continue
            if t.choices and _said(self.value(t.segments)) - {"par", "defaut"} <= words and all(  # it repeats the variants (21.36.4b)
                    not o.default or any(x.default and _said(self.option(o)) <= _said(x.text) for x in out) for c in t.choices for o in c.options):
                self.gone.append(t.block)
            else:
                self.undecided |= self.decides(t)
                self.keep(s, t)
        if not s.head.raw.strip():
            self.gone.append(s.head.block)
        if summary:
            self.gone.append(summary.block)
            around = self.value([x for x in summary.segments if not isinstance(x, inter_inline.Choice)])
            if not _bag(around) - {"choix", "opéré"} <= set().union(*(_bag(x.text) for x in out)):
                raise Unsettled("words")
            c = summary.choices[0]
            for some, o in zip(of, c.options):
                label = _numbered(self.option(o))[1]
                for x in some:
                    if not _said(label) <= _said(x.text):
                        x.text = f"{label} : {x.text}"
                    x.sources |= {o.id, summary.block.id}
                    if len(some) == 1:
                        x.sel, x.default = x.sel or o.id in (c.sel or []), x.default or o.default
        return out

    def keep(self, s: _Section, t: _Text) -> None:
        """A text about all alternatives stays in the rubric, without the label that each of them now prints."""
        if t is s.head:
            if t.raw != t.block.raw[len(s.label) :]:
                raise Unsettled("layout")
            self.bare[id(t.block)] = t.raw

    def line(self, t: _Text) -> str:
        return ("- " if t.block.kind == "item" and not _label(t.block.raw) else "") + self.value(t.segments)

    # --- what goes together

    def rows(self, sections: dict[str, _Section]) -> list[Row]:
        if "nature" in sections:
            natures = self.keyed("nature", sections["nature"])
        elif "unit" in sections and {x.key for x in self.keyed("unit", sections["unit"])} == {"EUR"}:
            natures = [_Alt(key="PG")]  # a lump sum says so by itself
        else:
            raise Unsettled("nature")
        if "unit" not in sections:
            if any(x.key != "PM" for x in natures):
                raise Unsettled("unit")
            units = [_Alt()]
        else:
            units = self.keyed("unit", sections["unit"])
        wanted = {n for some in (units, natures) if len(some) > 1 for x in some for n in x.numbers}
        out = _bind(units, self.methods(sections.get("method"), wanted), natures)
        if self.undecided and len(out) > 1:
            raise Unsettled("method")
        if self.doubts:
            raise Unsettled(self.doubts[0])
        return out


def _bag(text: str) -> set[str]:
    return set(re.findall(r"[^\W_]+", re.sub(r"<[^<>]*>", " ", text.casefold())))


_SMALL = frozenset("a au aux d de des du en l la le les".split())


def _said(text: str) -> set[str]:
    """The words that say something, without accents: ``à la pièce`` is said by ``A la pièce : …``."""
    return _bag("".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))) - _SMALL


def _numbered(text: str) -> tuple[frozenset[int], str]:
    """The numbers a text starts with, and what follows: ``1. 2. QF``, ``1., 2. QF``, ``2 ou 3. m``. ``0,5 m²`` has none."""
    m = _NUMBER.match(text)
    return (frozenset(map(int, re.findall(r"\d+", m[0]))), text[m.end() :]) if m else (frozenset(), text.strip())


def _any(words) -> str:
    return "(?:" + "|".join(sorted(map(re.escape, words), key=len, reverse=True)) + ")"


_cache: dict[int, tuple] = {}


def _words(scheme: Scheme) -> tuple[dict[str, str], dict[str, str]]:
    """The spellings of the units and natures, in lower case, with their key."""
    if (found := _cache.get(id(scheme))) and found[0] is scheme:
        return found[1]
    units = _spellings()
    natures = {str(name).casefold(): k for k, v in scheme.natures.items() for name in (k, *v.values())}
    natures |= {x.casefold(): k for x, k in scheme.nature_aliases.items()} | {"som over geheel": "PG", "som over het geheel": "PG"}
    _cache.clear()
    _cache[id(scheme)] = scheme, (units, natures)
    return units, natures


@lru_cache(maxsize=1)
def _spellings() -> dict[str, str]:
    from .importers import bbw, doca  # which import this module

    return {**{s.casefold(): "EUR" if k == LUMP_SUM else k for t in (bbw._UNITS, doca._UNITS) for s, k in t.items()},
            "lopende m": "lm", "lopende meter": "lm", "meter": "m", "lengte meter": "m", "mct": "lm"}


# --- binding


_NAMES = [(re.compile(rf"(?<!\w)(?:{words})(?!\w)", re.I), units) for words, units in (
    (r"surfaces?|superficies?", {"m2"}), (r"volumes?", {"m3"}), (r"longueurs?", {"m"}), (r"masses?|poids", {"kg", "t"}),
    (r"[àa] la pièce", {"st"}), (r"compris(?:es?)?", {""}))]


def _tells(row: Row, method: str) -> bool:
    """Whether a method names what a measurement counts, and nothing else."""
    named = [units for rx, units in _NAMES if rx.search(method)]
    return len(named) == 1 and ("" if row.nature == "PM" else row.unit) in named[0]


_KIND = [(re.compile(rf"(?:de |netto |la |le |les )*(?:{words})", re.I), units) for words, units in (
    (r"surface|superficie|oppervlakte", {"m2", "dm2", "cm2", "ha", "a"}), (r"volume", {"m3", "dm3", "l"}),
    (r"longueur|lengte", {"m", "lm", "cm", "dm", "km"}), (r"poids|masse", {"kg", "t"}),
    (r"compris|inclus|inbegrepen|pour mémoire|pro memorie", set()))]


def _fits(unit: str, method: str) -> bool:
    """Whether a method may be that of a unit by its first word: ``Surface nette`` is not counted in pieces."""
    for n, (rx, units) in enumerate(_KIND):
        if rx.match(method):
            return not unit if n == len(_KIND) - 1 else unit in units | {"EUR"}
    return True


def _bind(units: list[_Alt], methods: list[_Alt], natures: list[_Alt]) -> list[Row]:
    """The measurements of these alternatives, in the published order."""
    several = [x for x in (units, methods, natures) if len(x) > 1]
    found: list[tuple[_Alt, _Alt | None, _Alt]]
    counted = [x for x in several if all(y.numbers for y in x)]
    alone = [x for some in (units, methods, natures) if len(some) == 1 for x in some]
    if len(counted) > 1 or counted and any(x.numbers for x in alone):
        found = _by_number(units, methods, natures, several, counted)
    else:
        found = _by_order(units, methods, natures)
    rows: list[tuple[Row, tuple]] = []
    for u, m, n in found:
        unit, nature = u.key, n.key
        # a unit is not for the record, but a lump sum may be where the text binds the two (63.32.4b)
        if not unit and nature != "PM" or len(units) > 1 and unit and nature == "PM" and not (unit == "EUR" and counted):
            raise Unsettled("crossed")
        if len(found) > 1 and m and not _fits("" if nature == "PM" else unit, m.text):
            raise Unsettled("crossed")
        method = "<br>".join(x for x in (u.text, m.text if m else "", n.text) if x)
        if m and m.told and not (len(found) == len(methods) and _tells(Row(unit, nature), m.text)):
            raise Unsettled("method")
        row = Row(unit, nature, method, sources=u.sources | n.sources | (m.sources if m else set()))
        same = next((r for r, _ in rows if (r.unit, r.nature, r.method) == (unit, nature, method)), None)
        if same is None:
            rows.append((row, (u, m, n)))
        else:
            same.sources |= row.sources
    for flag, why in (("default", "default"), ("sel", "sel")):
        marked = [k for k, some in enumerate((units, methods, natures)) if len(some) > 1 and any(getattr(x, flag) for x in some)]
        if marked and len(rows) > 1:
            some = [r for r, alts in rows if all(alts[k] is None or getattr(alts[k], flag) for k in marked)]
            if len(some) == 1:
                setattr(some[0], flag, True)
            elif flag == "default" or not some:
                raise Unsettled(why)
    return [r for r, _ in rows]


def _by_number(units, methods, natures, several, counted) -> list[tuple]:
    """Alternatives with the same number go together. Each number stands in each list, for the units once: ``1.2. QF`` and
    ``1.2. QP`` leave the nature to choose."""
    every = {n for x in counted[0] for n in x.numbers}
    for some in counted:
        numbers = [n for x in some for n in x.numbers]
        if set(numbers) != every or some is units and len(numbers) != len(set(numbers)):
            raise Unsettled("numbers")
    if any(x.numbers and x.numbers != every for some in (units, methods, natures) if len(some) == 1 for x in some):
        raise Unsettled("numbers")

    def of(some: list[_Alt], n: int) -> list:
        return [x for x in some if n in x.numbers] if len(some) > 1 else some

    loose = [x for x in several if not any(x is y for y in counted)]
    out = [(u, m, x) for n in sorted(every) for u in of(units, n) for x in of(natures, n) for m in (of(methods, n) if methods and not loose else [None])]
    if not loose:
        return out
    if loose[0] is not methods:
        raise Unsettled("unnumbered")
    return _with_methods(out, units, methods)


def _by_order(units, methods, natures) -> list[tuple]:
    """Without numbers: a dash is the ``PM``, a lump sum the ``PG``, and one unit or one nature is left for the others."""
    if len(units) == 1 or len(natures) == 1:
        out = [(u, None, n) for u in units for n in natures]
    else:
        out, left_units, left = [], [], list(natures)
        for key, nature in (("", "PM"), ("EUR", "PG")):
            some, other = [u for u in units if u.key == key], [n for n in natures if n.key == nature]
            if len(some) > 1 or len(other) > 1 or key == "" and len(some) != len(other):
                raise Unsettled("unnumbered")
            if some and other:
                out.append((some[0], None, other[0]))
                left.remove(other[0])
        left_units = [u for u in units if not any(u is x for x, _, _ in out)]
        if bool(left) != bool(left_units) or len(left) > 1 and len(left_units) > 1:
            raise Unsettled("unnumbered")
        out += [(u, None, n) for u in left_units for n in left]
        out.sort(key=lambda x: (next(k for k, u in enumerate(units) if u is x[0]), next(k for k, n in enumerate(natures) if n is x[2])))
    return _with_methods(out, units, methods) if methods else out


def _with_methods(rows: list[tuple], units: list[_Alt], methods: list[_Alt]) -> list[tuple]:
    """The rows with their method: the only one, or one for each unit or each row, in order; or the row in each of them."""
    if len(methods) == 1:
        return [(u, methods[0], n) for u, _, n in rows]
    if len(rows) == 1:
        return [(rows[0][0], m, rows[0][2]) for m in methods]
    if len(units) == len(methods):
        return [(u, methods[next(k for k, x in enumerate(units) if x is u)], n) for u, _, n in rows]
    if len(rows) == len(methods):
        return [(u, m, n) for (u, _, n), m in zip(rows, methods)]
    raise Unsettled("method" if methods[0].told else "unnumbered")


# --- a rubric


def _label(raw: str) -> tuple[str, str] | None:
    """``(kind, the label as written)`` of a text that starts with one."""
    return next(((k, m[0]) for k, rx in _LABEL.items() if (m := rx.match(raw))), None)


def _texts(b: inter_article.Block) -> list[_Text]:
    if b.kind not in ("para", "item") or b.callout is not None:
        return [_Text(b.raw, b)]
    parts = _NEXT_LABEL.split(b.raw)
    return [_Text(p, b) for p in parts] if _label(b.raw) else [_Text(b.raw, b)]


def _sections(items: list) -> tuple[dict[str, _Section], list]:
    """The sections by kind, and what stands before the first label."""
    out: dict[str, _Section] = {}
    before: list = []
    now = None
    for it in items:
        if isinstance(it, _Text) and it.block.kind in ("para", "item") and it.block.callout is None and (found := _label(it.raw)):
            if found[0] in out:
                raise Unsettled("layout")
            now = out[found[0]] = _Section(_Text(it.raw[len(found[1]) :], it.block), found[1])
        else:
            (before if now is None else now.rest).append(it)
    return out, before


def settle(rubric: inter_article.Rubric | None, scheme: Scheme, refs: dict | None = None) -> Settled | None:
    """The measurements that a rubric tells; with a ``doubt``, and nothing gone, where it does not tell them for certain.
    None for a rubric without the label of a unit, method or nature."""
    items: list = []
    blocks: list[inter_article.Block] = []
    for it in rubric.items if rubric else []:
        blocks += it.blocks if isinstance(it, inter_article.Div) else [it]
        items += [it] if isinstance(it, inter_article.Div) else _texts(it)
    within = [it for it in items if isinstance(it, inter_article.Div) and any(_label(t.raw) for b in it.blocks for t in _texts(b))]
    if not within and not any(isinstance(it, _Text) and _label(it.raw) for it in items):
        return None
    reader = _Reader(scheme, refs or {})
    try:
        if any(inter_critic.count_marks(b.raw) for b in blocks):
            raise Unsettled("marks")
        if any(isinstance(it, inter_article.Div) and it.kind != "variant" for it in items):
            raise Unsettled("layout")
        rows = _in_variants(reader, items, within) if within else reader.rows(_sections(items)[0])
    except Unsettled as e:
        return Settled(_proposal(scheme, refs or {}, items, within, str(e.args[0])), doubt=str(e.args[0]))
    order = [it for it in rubric.items if any(it is x for x in reader.gone) and id(it) not in reader.bare]
    return Settled(rows, order, reader.bare, notes=reader.notes)


def _proposal(scheme: Scheme, refs: dict, items: list, within: list[inter_article.Div], doubt: str) -> list[Row]:
    """What a person may make of a text that is not certain: what has the same number goes together, or what stands at the
    same place in each list."""
    out: list[Row] = []
    for some in [x for part in ([t for b in d.blocks for t in _texts(b)] for d in within) for x in _parts(part)] or _parts(items):
        sections, _ = _sections(some)
        for title, part in _headed(sections):
            reader, lists = _Reader(scheme, refs), {}
            for kind in _LABELS:
                try:
                    lists[kind] = reader.methods(part.get(kind), set()) if kind == "method" else reader.keyed(kind, part.get(kind))
                except Unsettled:
                    lists[kind] = [_Alt(key="?")]
            if doubt == "method" and reader.undecided and not lists["method"]:
                lists["method"] = _open_methods(reader, part["method"])
            if title and lists["nature"]:  # the natures are those of the whole rubric, their numbers not those of the units of a part
                lists["nature"] = [replace(next((x for x in lists["nature"] if x.default), lists["nature"][0]), numbers=frozenset())]
            for u, m, x in _pairs(lists["unit"], lists["method"], lists["nature"]):
                unit, nature = u.key or ("" if x.key == "PM" else "?"), x.key or "?"
                if unit == "EUR" and nature != "PM" and (not u.numbers & x.numbers or any(y.key in ("PG", "?") for y in lists["nature"])):
                    nature = "PG"  # nothing binds another one to the lump sum
                method = "<br>".join(filter(None, (u.text, m.text, x.text)))
                out.append(Row(unit, nature, f"{title} : {method}" if title else method))
    return out


def _pairs(units: list[_Alt], methods: list[_Alt], natures: list[_Alt]) -> list[tuple[_Alt, _Alt, _Alt]]:
    def numbers(some: list[_Alt]) -> set[int]:
        return {n for x in some for n in x.numbers}

    every = numbers(units)
    if (len(units) > 1 and all(x.numbers for x in (*units, *methods)) and (not methods or numbers(methods) == every)
            and (len(natures) == 1 or numbers([x for x in units if x.key]) <= numbers([x for x in natures if x.key != "PM"]))):
        out = []
        for n in sorted(every):
            u = next(x for x in units if n in x.numbers)
            fit = [x for x in natures if (x.key == "PM") == (not u.key) and (not u.key or n in x.numbers)][:1 if not u.key else None] or natures[:1]
            out += [(u, m, x) for m in ([y for y in methods if n in y.numbers] or [_Alt()]) for x in fit]
        return out
    return [tuple(some[min(n, len(some) - 1)] if some else _Alt() for some in (units, methods, natures))
            for n in range(max(map(len, (units, methods, natures))))]


def _open_methods(reader: _Reader, s: _Section) -> list[_Alt]:
    """What a method that stays may say: its numbered texts, or the text for each option of its first choice."""
    texts = [_numbered(reader.value(t.segments)) for t in s.texts if not t.choices]
    if len(some := [text for numbers, text in texts if numbers]) > 1:
        return [_Alt(x) for x in some]
    t = next(t for t in s.texts if t.choices)
    first = t.choices[0]
    return [_Alt(reader.value([replace(x, options=[replace(y, default=False) for y in ([o] if x == first else x.options)])
                               if isinstance(x, inter_inline.Choice) else x for x in t.segments])) for o in first.options]


def _headed(sections: dict[str, _Section]) -> list[tuple[str, dict[str, _Section]]]:
    """The parts of the work that the unit and the method name apart, each with its title: ``POUTRE``, ``FLOCAGE`` (23.11.3d)."""
    def parts(s: _Section | None) -> dict[str, _Section]:
        out: dict[str, _Section] = {}
        now = None
        for x in [s.head, *s.rest] if s else []:
            title = "" if isinstance(x, inter_article.Div) or x.is_open else re.sub(r"[*:\s]+", " ", x.raw).strip()
            if _HEADING.fullmatch(title):
                now = out.setdefault(title, _Section(_Text("", x.block), s.label))
            elif now:
                now.rest.append(x)
        return out

    units, methods = parts(sections.get("unit")), parts(sections.get("method"))
    if len(units) < 2:
        return [("", sections)]
    return [(title, {k: x for k, x in (("unit", s), ("method", methods.get(title)), ("nature", sections.get("nature"))) if x})
            for title, s in units.items()]


def _parts(items: list) -> list[list]:
    """The texts, cut where a label comes back: ``Pleister`` with its three lines, ``Isolatie`` with its own."""
    out, seen = [[]], set()
    for it in items:
        if isinstance(it, _Text) and (found := _label(it.raw)):
            if found[0] in seen:
                out, seen = [*out, []], set()
            seen.add(found[0])
        out[-1].append(it)
    return out


def _in_variants(reader: _Reader, items: list, within: list[inter_article.Div]) -> list[Row]:
    """The BBW: each variant tells a measurement of its own."""
    if len(within) != sum(isinstance(it, inter_article.Div) for it in items) or any(isinstance(it, _Text) and _label(it.raw) for it in items):
        raise Unsettled("layout")
    out: list[Row] = []
    for d in within:
        sections, before = _sections([t for b in d.blocks for t in _texts(b)])
        if any(t.is_open for t in before):
            raise Unsettled("notation")
        if any(t.is_open for x in (sections.get("unit"), sections.get("nature")) if x for t in x.rest):
            raise Unsettled("notation")
        kept = len(reader.bare)
        rows = reader.rows(sections)
        texts = [t for s in sections.values() for t in s.rest if not any(t.block is x for x in reader.gone)]
        if len(reader.bare) != kept or any(not any(s.head.block is x for x in reader.gone) for s in sections.values()):
            raise Unsettled("notation")
        for r in rows:
            r.method = "<br>".join(x for x in (*map(reader.line, before), r.method, *map(reader.line, texts)) if x)
            r.default = bool(d.attrs.get("default")) and (r.default or len(rows) == 1)
            r.sel = bool(d.attrs.get("sel")) and (r.sel or len(rows) == 1)
            r.sources |= {d.id, *(b.id for b in d.blocks)}
        out += rows
    reader.gone += within
    return out
