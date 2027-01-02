# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""What an article prints, in base and project mode, as ``(style, content)`` pairs.

``render_article_runs`` gives the text as runs (``runs.Run``), a table as rows of cells of runs, a figure as its
Markdown and a rule as an empty list; ``render_article`` gives plain text. The style is the kind of the block
(``para``, ``item``, ``heading``, ``table``, ``figure``, ``code``, ``rule``, ``footnote``), ``heading2`` or ``heading3`` for the
heading of a rubric, ``callout`` for the title line of a callout; in a callout the kind has ``callout-`` before it.
Each pair also tells where it stands (``Printed``): number, depth, quotes. Shared cases: ``conformance/markdown``.

Comments and link definitions never print. What cannot be printed (OpenSpecs 1.0, section 12) is a
``Gap``: a block of its own (note, formula, HTML, diagram) is left out, within text it stands as typed.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Literal, NamedTuple

from .article import Article, Block, Div, Quote
from .critic import has_opener
from .inline import Choice, Critic, Fill, Measure, Option, Prop, PropRef, Raw, Ref, Segment, write_inline
from .measures import clashing, in_use, render_measure
from .number_text import read_number
from .runs import Reading, Run, link_label, md_plain, md_runs, merge_runs, plain_address, read_runs, value_text
from .scan import cell_text, table_cells
from .writer import block_text

__all__ = ["Gap", "Printed", "RenderContext", "Run", "code_text", "fmt_number", "gaps", "md_plain", "md_runs", "plain", "printed_lines",
           "render_article", "render_article_runs", "render_inline", "render_prop", "shown_variants", "variant_groups"]

_DEFAULT_MARK = {"fr": "par défaut", "nl": "standaard"}
_OPS = {"<=": "≤", ">=": "≥", "&lt;=": "≤", "&gt;=": "≥"}
ELLIPSIS = "…"
_UNSELECTED = {"fr": "variante à choisir", "nl": "te kiezen variant", "en": "variant to select"}
_LINKDEF = re.compile(r"\[((?:\\.|[^\[\]\\])+)\]:\s*(?:<([^<>]*)>|(\S+))", re.S)
_FENCE = re.compile(r"`{3,}|~{3,}")
_INDENT = re.compile(r"^(?: {4}| {0,3}\t)", re.M)

_SILENT = frozenset({"comment", "linkdef"})  # print nothing, which is no gap
_BETWEEN_VARIANTS = _SILENT | {"rule"}
_DRAWN = frozenset({"mermaid", "dataview", "dataviewjs", "query"})  # code that Obsidian draws or runs
_LOST = {"embed": "embedded note", "image": "image within text", "math": "formula", "html": "HTML",
         "code": "diagram or query"}


class Gap(NamedTuple):
    """Something that is not printed, or printed as typed. ``kind``: ``embed``, ``math``, ``html``, ``code``, or within
    text also ``image``. ``block`` is None for a title. ``text``: its source."""

    block: Block | None
    kind: str
    text: str


class Printed(tuple):
    """A pair ``(style, content)`` that also tells where it stands."""

    number: int | None  # of a numbered item, as printed
    marker: str  # of an item: its number with its sign ("3.", "3)"), "" for a bullet
    task: str | None  # of an item: the character of its box
    level: int | None  # of a heading
    depth: int  # list items around it
    quote: list[Quote]  # the quotes and callouts around it, outside in

    def __new__(cls, style: str, content, number=None, marker="", task=None, level=None, depth=0, quote=()):
        out = super().__new__(cls, (style, content))
        out.number, out.marker, out.task, out.level = number, marker, task, level
        out.depth, out.quote = depth, list(quote)
        return out

    def placed(self, style: str, content) -> "Printed":
        """Another content at the same place."""
        return Printed(style, content, self.number, self.marker, self.task, self.level, self.depth, self.quote)


@dataclass
class RenderContext:
    mode: Literal["base", "project"]
    lang: str = "fr"
    scheme: object = None
    refs: dict = field(default_factory=dict)
    props: dict = field(default_factory=dict)  # prop id -> Prop of the article


def plain(runs: list[Run]) -> str:
    """The text of runs, their styles left out."""
    return "".join(r.text for r in runs)


# --- constructs


def _is_number(attrs: dict) -> bool:
    return attrs.get("type") == "number" or bool(attrs.get("unit"))


def _value(v, attrs: dict) -> str:
    return fmt_number(v) if _is_number(attrs) else str(v)


def _of_number(x: int | float) -> tuple[str, str, str]:
    """A Python number keeps its exact value: its point is the decimal sign."""
    s = repr(x) if isinstance(x, float) else str(x)
    if "e" in s.lower():
        s = format(Decimal(s), "f")
    whole, _, decimals = s.lstrip("-").partition(".")
    return "-" if s.startswith("-") else "", whole, decimals


def fmt_number(x) -> str:
    """Belgian format: 1.000 and 0,25. Non-numeric strings are returned unchanged."""
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        n = _of_number(x) if math.isfinite(x) else None
    else:
        n = read_number(str(x))
    if n is None:
        return str(x)
    sign, whole, decimals = n
    whole = f"{int(whole):,}".replace(",", ".")
    return sign + whole + ("," + decimals if decimals.strip("0") else "")


def _unit(key: str, ctx: RenderContext) -> str:
    units = getattr(ctx.scheme, "units", None) or {}
    u = units.get(key)
    if isinstance(u, dict) and u.get(ctx.lang):
        return str(u[ctx.lang])
    return key


def _default_mark(ctx: RenderContext) -> str:
    return _DEFAULT_MARK.get(ctx.lang, _DEFAULT_MARK["fr"])


def _joined(parts: list[list[Run]], sign: str) -> list[Run]:
    return [r for n, part in enumerate(parts) for r in ([Run(sign)] if n else []) + part]


def _options_base(options: list[Option], ctx: RenderContext) -> list[Run]:
    return _joined([value_text(o.label) + ([Run(f" ({_default_mark(ctx)})")] if o.default else []) for o in options], " / ")


def _options_project(options: list[Option], sel: list[str] | None) -> list[Run]:
    chosen = [o for o in options if o.id in sel] if sel else [o for o in options if o.default]
    return _joined([value_text(o.label) for o in chosen], ", ") if chosen else [Run(ELLIPSIS)]


def _with_unit(value: list[Run], unit: str | None, ctx: RenderContext) -> list[Run]:
    return value + ([Run(f" {_unit(unit, ctx)}")] if unit else [])


def render_prop(p: Prop, ctx: RenderContext, with_name: bool = True) -> list[Run]:
    """A property: its name, sign, value or options, unit and standard."""
    parts: list[list[Run]] = [value_text(p.name)] if with_name else []
    if p.options:
        parts.append(_options_base(p.options, ctx) if ctx.mode == "base" else _options_project(p.options, p.sel))
    else:
        if op := p.attrs.get("op"):
            parts.append([Run(_OPS.get(op, op))])
        raw = p.value if p.value is not None else p.attrs.get("value")
        value = [Run(ELLIPSIS)] if raw is None or raw == "" else value_text(_value(raw, p.attrs))
        parts.append(_with_unit(value, p.attrs.get("unit"), ctx))
    if std := p.attrs.get("std"):
        parts.append([Run(f"({std})")])
    return _joined(parts, " ")


def _render_fill(f: Fill, ctx: RenderContext) -> list[Run]:
    filled = ctx.mode == "project" and f.value not in (None, "")
    return _with_unit(value_text(_value(f.value, f.attrs)) if filled else [Run(ELLIPSIS)], f.attrs.get("unit"), ctx)


def _ref_text(key: str, ctx: RenderContext) -> str:
    r = ctx.refs.get(key)
    if r is None:
        return key
    code = r.get("code") if isinstance(r, dict) else getattr(r, "code", "")
    return code or key


def _construct(s: Segment, ctx: RenderContext) -> list[Run]:
    if isinstance(s, Choice):
        return _options_base(s.options, ctx) if ctx.mode == "base" else _options_project(s.options, s.sel)
    if isinstance(s, Fill):
        return _render_fill(s, ctx)
    if isinstance(s, Prop):
        return render_prop(s, ctx)
    if isinstance(s, PropRef):
        p = ctx.props.get(s.id)
        return render_prop(p, ctx, with_name=False) if p else [Run(s.id)]
    if isinstance(s, Ref):
        return [Run(_ref_text(s.key, ctx))]
    assert isinstance(s, Measure)
    return render_measure(s, ctx, f" ({_default_mark(ctx)})" if s.default and ctx.mode == "base" else "")


def render_inline(segs: list[Segment], ctx: RenderContext) -> str:
    """Plain text of the segments (Markdown markers removed)."""
    if any(isinstance(s, Critic) or isinstance(s, Raw) and s.kind == "mark" for s in segs):
        raise ValueError("open CriticMarkup mark")
    return plain(read_runs(write_inline(segs), Reading(lambda s: _construct(s, ctx))))


# --- blocks


def code_text(raw: str) -> str:
    """Code without its fences, or without the four blanks of each line."""
    lines = raw.split("\n")
    fence = _FENCE.match(lines[0])
    if fence is None:
        return _INDENT.sub("", raw)
    closed = len(lines) > 1 and re.fullmatch(rf" {{0,3}}{re.escape(fence[0])}{fence[0][0]}*[ \t]*", lines[-1])
    return "\n".join(lines[1 : -1 if closed else None])


def _table_rows(raw: str) -> list[list[str]]:
    """The cells of a table as their notation is read, the delimiter row and empty rows left out."""
    out = []
    for ln in raw.split("\n"):
        row = ln.strip()
        if not re.search(r"[^|\-: ]", row):
            continue
        cells = [c for c, _ in table_cells(row)]
        if len(cells) > 1 and not cells[0]:
            cells.pop(0)
        if len(cells) > 1 and not cells[-1]:
            cells.pop()
        out.append([cell_text(c).strip() for c in cells])
    return out


class _Printer:
    """Prints one article. ``pairs`` is what it prints, ``lost`` its gaps, ``unselected`` the groups of variants
    without a choice, with their rubric."""

    def __init__(self, a: Article, scheme, refs: dict, mode: str, lang: str | None):
        own = a.meta.get("lang") if isinstance(a.meta, dict) else None
        lang = lang or (own if isinstance(own, str) else None) or "fr"
        self.a = a
        self.ctx = RenderContext(mode, lang, scheme, refs or {}, {p.id: p for p in a.props()})
        self.pairs: list[Printed] = []
        self.lost: list[tuple[str | None, Gap]] = []  # with the key of the rubric
        self.unselected: list[tuple[str | None, list[Div]]] = []
        self.rubric: str | None = None
        self.in_use = in_use(a) if mode == "project" else None
        self.held = 0  # measurements read in the block
        self.opened: set[int] = set()  # quotes whose title stands above an earlier block
        self.links: dict[str, str] = {}
        for b in a.blocks():
            if b.kind == "linkdef" and (m := _LINKDEF.match(b.raw)):
                self.links.setdefault(link_label(m[1]), plain_address(m[2] if m[2] is not None else m[3]))
        self.notes = frozenset(b.label for b in a.blocks() if b.kind == "footnote" and b.label)

    def print(self) -> "_Printer":
        a, ctx = self.a, self.ctx
        texts = [r.title for r in a.rubrics]
        for b in a.blocks():
            texts += [q.title for q in b.quote if q.title]
            if b.kind not in ("code", "comment"):
                texts.append(block_text(b))
        if any(map(has_opener, texts)):
            raise ValueError("open CriticMarkup mark")
        for r in a.rubrics:
            if _hidden_rubric(r.key, r.classes, ctx.scheme):
                continue
            self.rubric = r.key
            if r.level:
                self.pairs.append(Printed(f"heading{r.level}", self.title(r.title), level=r.level))
            self.items(r.items)
        return self

    def label(self, kind: str) -> str:
        """What stands for the title of a callout without one."""
        return self.ctx.scheme.callout_label(kind, self.ctx.lang) if self.ctx.scheme is not None else kind

    def items(self, items: list[Block | Div]) -> None:
        base = self.ctx.mode == "base"
        groups = {id(g[0]): g for g in variant_groups(items)}
        shown = {id(d) for g in groups.values() for d in shown_variants(g)}
        for it in items:
            if isinstance(it, Block):
                self.blocks([it])
            elif it.kind == "optional":
                if base or not it.attrs.get("drop"):
                    self.blocks(it.blocks)
            elif base:
                self.blocks(it.blocks, f"{it.attrs.get('label') or it.id}{' :' if self.ctx.lang == 'fr' else ':'} ")
            else:
                g = groups.get(id(it))
                if g is not None and not any(id(d) in shown for d in g):
                    self.unselected.append((self.rubric, g))
                    labels = " / ".join(str(d.attrs.get("label") or d.id) for d in g)
                    self.pairs.append(Printed("para", [Run(f"[{_UNSELECTED.get(self.ctx.lang, _UNSELECTED['en'])} : {labels}]")]))
                if id(it) in shown:
                    self.blocks(it.blocks)

    def blocks(self, blocks: list[Block], prefix: str = "") -> None:
        """Print consecutive blocks, each callout with its title line before its first one. ``prefix``
        goes before the text of the first block that prints."""
        for b in blocks:
            for n, q in enumerate(b.quote, 1):
                if q.kind is not None and id(q) not in self.opened:
                    head = self.title(q.title) if q.title else [Run(self.label(q.kind))]
                    self.pairs.append(Printed("callout", head, depth=b.depth, quote=b.quote[:n]))
                self.opened.add(id(q))
            if b.is_empty_callout or b.kind in _SILENT:
                continue
            content = self.content(b, prefix)
            if content is None:
                continue
            prefix = ""
            style = f"callout-{b.kind}" if b.callout is not None else b.kind
            item = b.kind == "item"
            self.pairs.append(Printed(
                style, content, b.number if item else None, f"{b.number}{(b.marker or '.')[-1:]}" if item and b.number is not None else "",
                b.task if item else None, b.level if b.kind == "heading" else None, b.depth, b.quote))

    def construct(self, s: Segment) -> list[Run]:
        """What a construct prints: of the measurements, a base prints each, a project the one in use, once."""
        if isinstance(s, Measure):
            self.held += 1
            if self.ctx.mode == "project":
                if self.in_use is None or s.id != self.in_use.id:
                    return []
                self.in_use = None
        return _construct(s, self.ctx)

    def lose(self, b: Block | None, kind: str, text: str) -> None:
        self.lost.append((self.rubric, Gap(b, kind, text)))

    def reading(self, b: Block | None, constructs: bool = True) -> Reading:
        """How a text of the article is read: that of a block, a table or a title. Tags are told once in each."""
        told: set[str] = set()

        def gap(kind: str, text: str) -> None:
            if kind != "html" or kind not in told:
                self.lose(b, kind, text)
            told.add(kind)

        return Reading(self.construct if constructs else None, self.links, self.notes, gap)

    def title(self, text: str) -> list[Run]:
        return read_runs(text, self.reading(None, constructs=False))

    def content(self, b: Block, prefix: str):
        """What a block prints, None for nothing."""
        if b.kind == "figure":
            return b.raw
        if b.kind == "rule":
            return []
        if b.kind == "code" and next(iter((b.info or "").split()), "").lower() not in _DRAWN:
            return [Run(code_text(b.raw), code=True)]
        if b.kind in ("code", "math", "html", "embed"):
            self.lose(b, b.kind, b.raw)
            return None
        reading = self.reading(b)
        if b.kind == "table":
            return [[read_runs(c, reading) for c in row] for row in _table_rows(b.raw)] or None
        self.held = 0
        if (mark := f"{b.number}{(b.marker or '.')[-1:]} ") and b.kind == "item" and b.number is not None \
                and prefix.startswith(mark) and prefix[len(mark)] != ":":
            prefix = prefix[len(mark) :]  # the label starts with the number of the item, which stands before it
        text = read_runs(block_text(b), reading)
        if self.held and not plain(text).strip():
            return None  # it held only measurements that do not print
        runs = [Run(prefix), *text]
        if b.kind == "footnote":
            runs = [Run(b.label or "", script="sup"), Run(" "), *runs]
        return merge_runs(runs)


def variant_groups(items) -> list[list[Div]]:
    """Groups of consecutive variant divs among a rubric's items. What does not print as text (a comment,
    a link definition, a rule) between two variants does not part them: they stay one choice."""
    groups: list[list[Div]] = []
    cur: list[Div] | None = None
    for it in items:
        if isinstance(it, Div) and it.kind == "variant":
            if cur is None:
                cur = []
                groups.append(cur)
            cur.append(it)
        elif not (isinstance(it, Block) and it.kind in _BETWEEN_VARIANTS):
            cur = None
    return groups


def shown_variants(group: list[Div]) -> list[Div]:
    """Variants printed in project mode: the selected ones, else the defaults (may be [])."""
    sel = [d for d in group if d.attrs.get("sel")]
    return sel or [d for d in group if d.attrs.get("default")]


def _hidden_rubric(key: str | None, classes: list[str], scheme) -> bool:
    if "noprint" in classes:
        return True
    entry = (getattr(scheme, "rubrics", None) or {}).get(key)
    return isinstance(entry, dict) and entry.get("print") is False


def gaps(a: Article, scheme=None, refs: dict | None = None, mode: str = "base", lang: str | None = None) -> list[Gap]:
    """What the printed article lacks: what cannot be printed, or prints as typed."""
    return [g for _, g in _Printer(a, scheme, refs or {}, mode, lang).print().lost]


def printed_lines(a: Article, scheme) -> list[str]:
    """The text of what a project prints under the headings, measurements left out: a line for each paragraph and item, with
    its number."""
    p = _Printer(a, scheme, {}, "project", None)
    p.in_use = None
    return [f"{x.marker} {plain(x[1])}" for x in p.print().pairs if x[0].rpartition("-")[2] in ("para", "item")]


def _report(p: _Printer, out: list[str]) -> None:
    aid = p.a.meta.get("id") if isinstance(p.a.meta, dict) else None
    for rubric, group in p.unselected:
        out.append(f"W-VARIANT-UNSELECTED article {aid} rubric {rubric}: "
                   f"no variant selected and no default among {', '.join(d.id for d in group)}")
    if p.ctx.mode == "project" and (some := clashing(p.a)):
        out.append(f"E-MEASURE article {aid}: what is selected leads to several measurements, "
                   f"{', '.join(m.id for m in some)}: none is printed")
    for rubric, g in p.lost:
        text = " ".join(g.text.split())
        out.append(f"article {aid} rubric {rubric}: {_LOST[g.kind]} not printed: {text if len(text) <= 60 else text[:59] + ELLIPSIS}")


def render_article_runs(a: Article, scheme, refs: dict, mode: str, lang: str | None = None,
                        gaps: list[str] | None = None) -> list[Printed]:
    """What the article prints, its text as runs.

    In project mode each group of consecutive variants shows its selected variants,
    else its default; a group with neither prints a visible marker and, when ``gaps``
    is given, adds a ``W-VARIANT-UNSELECTED`` line to it, after which come the lines about what cannot be
    printed. ``ValueError`` when the article holds a mark to review.
    """
    p = _Printer(a, scheme, refs, mode, lang).print()
    if gaps is not None:
        _report(p, gaps)
    return p.pairs


def render_article(a: Article, scheme, refs: dict, mode: str, lang: str | None = None,
                   gaps: list[str] | None = None) -> list[Printed]:
    """The same with plain text: a table has a line per row, its cells separated by `` | ``; a figure keeps its
    Markdown."""
    out = []
    for pair in render_article_runs(a, scheme, refs, mode, lang, gaps):
        style, x = pair
        kind = style.rpartition("-")[2]
        if kind == "table":
            x = "\n".join(" | ".join(map(plain, row)) for row in x)
        elif kind != "figure":
            x = plain(x)
        out.append(pair.placed(style, x))
    return out
