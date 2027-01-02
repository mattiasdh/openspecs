# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Text rendering of articles (base and project mode) as (style, text) pairs.

Block text is Markdown (``**bold**``, ``*italic*``, backslash escapes). The notation is
rendered first into Markdown, values from the notation (labels, fills, units) being
escaped so they stay literal, the sub- and superscripts of option labels, fill values and
properties excepted; then ``md_plain`` gives the plain text and ``md_runs``
the (text, bold, italic, script) runs, ``script`` being ``""``, ``"sub"`` (``~fl~``) or
``"sup"`` (``^2^``). ``md_link_runs`` gives the same runs with the address of a web link
(``[text](https://…)``, ``<https://…>`` or a bare address) as a fifth value, ``""`` elsewhere;
the DOCX output uses them.

A callout gives a ``callout`` pair (label and title) and its text as ``callout-para`` and
``callout-item`` pairs.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Literal

from .article import Article, Block, Callout, Div
from .callouts import label as callout_label
from .inline import Choice, Critic, Fill, Link, Option, Prop, PropRef, Ref, Segment, Text
from .subsup import KIND, find_spans, value_runs

__all__ = ["RenderContext", "fmt_number", "md_link_runs", "md_plain", "md_runs",
           "render_article_runs", "variant_groups"]

Run = tuple[str, bool, bool, str]
LinkRun = tuple[str, bool, bool, str, str]

_NUM = re.compile(r"^-?\d+(\.\d+)?$")
_DEFAULT_MARK = {"fr": "par défaut", "nl": "standaard"}
_OPS = {"<=": "≤", ">=": "≥", "&lt;=": "≤", "&gt;=": "≥"}
_ELLIPSIS = "…"
NBSP = "\u00a0"
_PUNCT = set("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~")
_LINK_BLOCK = re.compile(r"#?\^b\d+$")
_UNSELECTED = {"fr": "variante à choisir", "nl": "te kiezen variant", "en": "variant to select"}


# ---------------------------------------------------------------- Markdown runs


_LINK_SCHEME = re.compile(r"(?:https?://|mailto:)[^\s<>|]", re.I)
_BARE = re.compile(r"https?://(?:\\.|[^\s<>|\\*\x02-\x04])+", re.I)
_ADDRESS = re.compile(r"(?:https?://|mailto:)(?:\\.|[^\s<>|\\()]|\([^\s()<>]*\))+", re.I)
_ESCAPE = re.compile(r"\\([!-/:-@\[-`{-~])")


def _closing(s: str, i: int, opener: str, closer: str) -> int:
    """Offset of the ``closer`` matching the ``opener`` at ``i`` (escapes and pairs inside skipped), or -1."""
    depth = 0
    while i < len(s):
        if s[i] == "\\":
            i += 1
        elif s[i] == opener:
            depth += 1
        elif s[i] == closer:
            depth -= 1
            if not depth:
                return i
        i += 1
    return -1


def _link_at(s: str, i: int) -> tuple[str, str, int] | None:
    """The web link starting at ``s[i]`` as (Markdown of its text, address, end), or None; no text: the address.

    ``[text](address)`` and ``<address>`` with http, https or mailto, and a bare http(s)
    address, without the punctuation that ends the sentence. An image is no link.
    """
    if s[i] == "[" and s[i - 1 : i] != "!":
        k = _closing(s, i, "[", "]")
        if k < 0 or s[k + 1 : k + 2] != "(":
            return None
        end = _closing(s, k + 1, "(", ")")
        address = s[k + 2 : end].strip()
        if address.startswith("<") and address.endswith(">"):
            address = address[1:-1]
        if end < 0 or k == i + 1 or not _LINK_SCHEME.match(address) or re.search(r"\s", address):
            return None
        return s[i + 1 : k], _ESCAPE.sub(r"\1", address), end + 1
    if s[i] == "<":
        k = s.find(">", i)
        address = s[i + 1 : k]
        if k < 0 or not _LINK_SCHEME.match(address) or re.search(r"\s", address):
            return None
        return "", _ESCAPE.sub(r"\1", address), k + 1
    if s[i] in "hH" and not s[i - 1 : i].isalnum():
        m = _BARE.match(s, i)
        if not m:
            return None
        raw = m[0]
        while raw[-1] in ".,;:!?'\"»”’)]}" and not (raw[-1] in ")]" and raw.count(raw[-1]) <= raw.count("([" [raw[-1] == "]"])):
            raw = raw[:-1].rstrip("\\")
        plain = _ESCAPE.sub(r"\1", raw)
        return ("", plain, i + len(raw)) if _LINK_SCHEME.match(plain) else None
    return None


def md_link_runs(s: str) -> list[LinkRun]:
    """The runs of ``md_runs`` with the address of web links as a fifth value; a link's text only is a run."""
    return _runs(s, links=True)


def md_runs(s: str) -> list[Run]:
    """Split Markdown text into (text, bold, italic, script) runs; a link stays as written.

    Handles ``\\X`` escapes of ASCII punctuation and ``*``-delimited emphasis
    (``*i*``, ``**b**``, ``***bi***``) with simplified CommonMark flanking rules; an
    unmatched ``*`` stays literal. ``_`` is never emphasis (only ``\\_`` is unescaped).
    A ``~sub~`` or ``^sup^`` span is read first; emphasis inside it stays inside.
    """
    return [r[:4] for r in _runs(s, links=False)]


def _runs(s: str, links: bool) -> list[LinkRun]:
    items: list[list] = []  # ["t", text], ["s", runs, kind], ["l", runs, address] or ["d", count, can_open, can_close, opens, closes]
    spans = {x.start: (x.kind, x.end) for x in find_spans(s)}
    spans |= {m.start(): (_OPEN_KIND[m[0][0]], m.end()) for m in _SCRIPT.finditer(s)}
    buf: list[str] = []
    i, n = 0, len(s)
    while i < n:
        c = s[i]
        if c == "\\" and i + 1 < n and s[i + 1] in _PUNCT:
            buf.append(s[i + 1])
            i += 2
        elif links and c in "[<hH" and (link := _link_at(s, i)):
            if buf:
                items.append(["t", "".join(buf)])
                buf.clear()
            label, address, end = link
            items.append(["l", _runs(label, True) if label else [(address, False, False, "", "")], address])
            i = end
        elif i in spans:
            if buf:
                items.append(["t", "".join(buf)])
                buf.clear()
            kind, end = spans[i]
            items.append(["s", _runs(s[i + 1 : end - 1], False), kind])
            i = end
        elif c == "*":
            j = i
            while j < n and s[j] == "*":
                j += 1
            before = s[i - 1] if i > 0 else " "
            after = s[j] if j < n else " "
            if buf:
                items.append(["t", "".join(buf)])
                buf.clear()
            items.append(["d", j - i, not after.isspace(), not before.isspace(), [], []])
            i = j
        else:
            buf.append(c)
            i += 1
    if buf:
        items.append(["t", "".join(buf)])
    for k, it in enumerate(items):
        if it[0] != "d" or not it[3]:
            continue
        while it[1] > 0:
            o = next((m for m in range(k - 1, -1, -1)
                      if items[m][0] == "d" and items[m][2] and items[m][1] > 0), None)
            if o is None:
                break
            use = 2 if items[o][1] >= 2 and it[1] >= 2 else 1
            items[o][1] -= use
            items[o][4].append(use)
            it[1] -= use
            it[5].append(use)
            for m in range(o + 1, k):  # delimiters inside the pair can no longer match
                if items[m][0] == "d":
                    items[m][2] = items[m][3] = False
    runs: list[LinkRun] = []
    bold = ital = 0

    def emit(t: str, b: bool = False, i: bool = False, script: str = "", address: str = "") -> None:
        if not t:
            return
        st = (bold > 0 or b, ital > 0 or i, script, address)
        if runs and runs[-1][1:] == st:
            runs[-1] = (runs[-1][0] + t, *st)
        else:
            runs.append((t, *st))

    for it in items:
        if it[0] == "t":
            emit(it[1])
            continue
        if it[0] == "l":
            for t, b, i_, script, _ in it[1]:
                emit(t, b, i_, script, it[2])
            continue
        if it[0] == "s":
            for t, b, i_, *_ in it[1]:
                emit(t, b, i_, it[2])
            continue
        for use in it[5]:
            if use == 2:
                bold -= 1
            else:
                ital -= 1
        emit("*" * it[1])
        for use in it[4]:
            if use == 2:
                bold += 1
            else:
                ital += 1
    return runs


def md_plain(s: str) -> str:
    """Plain text of Markdown: emphasis markers removed, escapes resolved."""
    return "".join(r[0] for r in md_runs(s))


def _lit(s: str) -> str:
    """Escape a literal value so that md_runs gives it back unchanged."""
    return "".join("\\" + c if c in "\\*~^[<" else c for c in str(s))


# Around a sub- or superscript in the text handed to md_runs. A script never reaches over a
# construct, nor joins with the "~" beside it: control characters keep it apart from the rest.
_OPEN = {"sub": "\x02", "sup": "\x03"}
_OPEN_KIND = {c: k for k, c in _OPEN.items()}
_CLOSE = "\x04"
_SCRIPT = re.compile("[\x02\x03][^\x02-\x04]*\x04")


def _val(s) -> str:
    """A value of the notation: literal text, its sub- and superscripts kept."""
    return "".join(_OPEN[k] + _lit(t) + _CLOSE if k else _lit(t) for t, k in value_runs(str(s)))


def _text(s: str) -> str:
    """Clause text between constructs: Markdown as written, its scripts marked, any other delimiter escaped
    (a web address holds no script)."""
    out, at = [], 0
    addresses = [m.span() for m in _ADDRESS.finditer(s)]
    for x in find_spans(s):
        if any(a <= x.start < b for a, b in addresses):
            continue
        out += [_no_script(s[at : x.start]), _OPEN[x.kind], s[x.start + 1 : x.end - 1], _CLOSE]
        at = x.end
    return "".join(out) + _no_script(s[at:])


def _no_script(s: str) -> str:
    out, i = [], 0
    while i < len(s):
        if s[i] == "\\" and i + 1 < len(s) and s[i + 1] in _PUNCT:
            out.append(s[i : i + 2])
            i += 2
            continue
        out.append("\\" + s[i] if s[i] in KIND else s[i])
        i += 1
    return "".join(out)


@dataclass
class RenderContext:
    mode: Literal["base", "project"]
    lang: str = "fr"
    scheme: object = None
    refs: dict = field(default_factory=dict)
    props: dict = field(default_factory=dict)  # prop id -> Prop of the article


def _is_number(attrs: dict) -> bool:
    return attrs.get("type") == "number" or bool(attrs.get("unit"))


def _value(v, attrs: dict) -> str:
    return fmt_number(v) if _is_number(attrs) else str(v)


# frozen on purpose, as this whole printer: it does not follow the reading of `number_text`
def fmt_number(x) -> str:
    """Belgian format: 1.000 and 0,25. Non-numeric strings are returned unchanged."""
    s = str(x).strip()
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        s = repr(x) if isinstance(x, float) else str(x)
        if "e" in s.lower():
            s = format(Decimal(s), "f")
    if not _NUM.match(s):
        return str(x)
    neg = s.startswith("-")
    s = s.lstrip("-")
    whole, _, frac = s.partition(".")
    if frac and set(frac) == {"0"}:
        frac = ""
    whole = f"{int(whole):,}".replace(",", ".")
    return ("-" if neg else "") + whole + ("," + frac if frac else "")


def _unit(key: str, ctx: RenderContext) -> str:
    units = getattr(ctx.scheme, "units", None) or {}
    u = units.get(key)
    if isinstance(u, dict) and u.get(ctx.lang):
        return str(u[ctx.lang])
    return key


def _default_mark(ctx: RenderContext) -> str:
    return _DEFAULT_MARK.get(ctx.lang, _DEFAULT_MARK["fr"])


def _options_base(options: list[Option], ctx: RenderContext) -> str:
    return " / ".join(
        _val(o.label) + (f" ({_default_mark(ctx)})" if o.default else "") for o in options)


def _options_project(options: list[Option], sel: list[str] | None) -> str:
    if sel:
        chosen = [o for o in options if o.id in sel]
    else:
        chosen = [o for o in options if o.default]
    return ", ".join(_val(o.label) for o in chosen) if chosen else _ELLIPSIS


def _with_unit(value: str, unit: str | None, ctx: RenderContext) -> str:
    return f"{value} {_lit(_unit(unit, ctx))}" if unit else value


def _render_prop(p: Prop, ctx: RenderContext, with_name: bool = True) -> str:
    """Markdown of the property, as every value rendered here (``md_plain`` for plain text)."""
    unit = p.attrs.get("unit")
    parts: list[str] = [_val(p.name)] if with_name else []
    if p.options:
        body = (_options_base(p.options, ctx) if ctx.mode == "base"
                else _options_project(p.options, p.sel))
    else:
        raw = p.value if p.value is not None else p.attrs.get("value")
        if raw is None or raw == "":
            body = _with_unit(_ELLIPSIS, unit, ctx)
        else:
            body = _with_unit(_val(_value(raw, p.attrs)), unit, ctx)
        op = p.attrs.get("op")
        if op:
            body = f"{_lit(_OPS.get(op, op))} {body}"
    parts.append(body)
    std = p.attrs.get("std")
    out = " ".join(parts)
    return f"{out} ({_lit(std)})" if std else out


def _render_fill(f: Fill, ctx: RenderContext) -> str:
    unit = f.attrs.get("unit")
    if ctx.mode == "project" and f.value not in (None, ""):
        return _with_unit(_val(_value(f.value, f.attrs)), unit, ctx)
    return _with_unit(_ELLIPSIS, unit, ctx)


def _ref_text(key: str, ctx: RenderContext) -> str:
    r = ctx.refs.get(key)
    if r is None:
        return key
    code = r.get("code") if isinstance(r, dict) else getattr(r, "code", "")
    return code or key


def _inline_md(segs: list[Segment], ctx: RenderContext) -> str:
    """Markdown of the segments: Text as written, rendered notation escaped, scripts marked."""
    out: list[str] = []
    for s in segs:
        if isinstance(s, Text):
            out.append(_text(s.text))
        elif isinstance(s, Choice):
            out.append(_options_base(s.options, ctx) if ctx.mode == "base"
                       else _options_project(s.options, s.sel))
        elif isinstance(s, Fill):
            out.append(_render_fill(s, ctx))
        elif isinstance(s, Prop):
            out.append(_render_prop(s, ctx))
        elif isinstance(s, PropRef):
            p = ctx.props.get(s.id)
            out.append(_render_prop(p, ctx, with_name=False) if p else _lit(s.id))
        elif isinstance(s, Ref):
            out.append(_lit(_ref_text(s.key, ctx)))
        elif isinstance(s, Link):
            out.append(_lit(_LINK_BLOCK.sub("", s.target)))
        elif isinstance(s, Critic):
            raise ValueError("open CriticMarkup mark")
    return "".join(out)


def _callout_head(c: Callout, ctx: RenderContext) -> tuple[str, str]:
    text = callout_label(c.kind, ctx.lang)
    if c.title:
        text = f"{text}{NBSP if ctx.lang == 'fr' else ''}: {c.title}"
    return "callout", text


def _blocks(blocks: list[Block], ctx: RenderContext, prefix: str = "",
            before: Callout | None = None) -> list[tuple[str, str]]:
    """Pairs of consecutive blocks; each callout starts with its label. ``before`` is the
    callout of the block just before them, ``prefix`` goes on the first block's text."""
    out = []
    for i, b in enumerate(blocks):
        if b.callout is not None and b.callout is not before:
            out.append(_callout_head(b.callout, ctx))
        before = b.callout
        if b.is_empty_callout:
            continue
        style, text = _block(b, ctx, prefix if i == 0 else "")
        out.append((f"callout-{style}" if b.callout is not None and style in ("para", "item") else style, text))
    return out


def _block(b: Block, ctx: RenderContext, prefix: str = "") -> tuple[str, str]:
    if b.kind == "table":
        return "table", b.raw
    if b.kind == "figure":
        return "figure", b.raw
    return ("item" if b.kind == "item" else "para"), _lit(prefix) + _inline_md(b.segments, ctx)


def _div_blocks(d: Div, ctx: RenderContext, prefix: str = "") -> list[tuple[str, str]]:
    return _blocks(d.blocks, ctx, prefix)


def variant_groups(items) -> list[list[Div]]:
    """Groups of consecutive variant divs among a rubric's items."""
    groups: list[list[Div]] = []
    cur: list[Div] | None = None
    for it in items:
        if isinstance(it, Div) and it.kind == "variant":
            if cur is None:
                cur = []
                groups.append(cur)
            cur.append(it)
        else:
            cur = None
    return groups


def shown_variants(group: list[Div]) -> list[Div]:
    """Variants printed in project mode: the selected ones, else the defaults (may be [])."""
    sel = [d for d in group if d.attrs.get("sel")]
    return sel or [d for d in group if d.attrs.get("default")]


def _hidden_rubric(key: str, classes: list[str], scheme) -> bool:
    if "noprint" in classes:
        return True
    entry = (getattr(scheme, "rubrics", None) or {}).get(key)
    return isinstance(entry, dict) and entry.get("print") is False


def _render_md(a: Article, scheme, refs: dict, mode: str, lang: str | None,
               gaps: list[str] | None) -> list[tuple[str, str]]:
    lang = lang or (a.meta.get("lang") if isinstance(a.meta, dict) else None) or "fr"
    ctx = RenderContext(mode=mode, lang=lang, scheme=scheme, refs=refs or {},
                        props={p.id: p for p in a.props()})
    aid = a.meta.get("id") if isinstance(a.meta, dict) else None
    out: list[tuple[str, str]] = []
    for r in a.rubrics:
        if _hidden_rubric(r.key, r.classes, scheme):
            continue
        out.append((f"heading{r.level}", r.title))
        shown: set[int] = set()
        first_of: dict[int, list[Div]] = {}
        for g in variant_groups(r.items):
            first_of[id(g[0])] = g
            shown.update(id(d) for d in shown_variants(g))
        prev: Callout | None = None
        for it in r.items:
            before, prev = prev, it.callout if isinstance(it, Block) else None
            if isinstance(it, Block):
                out.extend(_blocks([it], ctx, before=before))
            elif it.kind == "variant":
                if mode == "base":
                    out.extend(_div_blocks(it, ctx, f"{it.attrs.get('label') or it.id}{' :' if ctx.lang == 'fr' else ':'} "))
                    continue
                g = first_of.get(id(it))
                if g is not None and not any(id(d) in shown for d in g):
                    ids = ", ".join(d.id for d in g)
                    if gaps is not None:
                        gaps.append(f"W-VARIANT-UNSELECTED article {aid} rubric {r.key}: "
                                    f"no variant selected and no default among {ids}")
                    labels = " / ".join(str(d.attrs.get("label") or d.id) for d in g)
                    out.append(("para", _lit(f"[{_UNSELECTED.get(ctx.lang, _UNSELECTED['en'])} : {labels}]")))
                if id(it) in shown:
                    out.extend(_div_blocks(it, ctx))
            else:
                if mode == "project" and it.attrs.get("drop"):
                    continue
                out.extend(_div_blocks(it, ctx))
    return out


def render_article_runs(a: Article, scheme, refs: dict, mode: str, lang: str | None = None,
                        gaps: list[str] | None = None) -> list[tuple[str, object]]:
    """(style, content) pairs: text blocks and headings as (text, bold, italic, script,
    address) runs, tables and figures as raw Markdown.

    In project mode each group of consecutive variants shows its selected variants,
    else its default; a group with neither prints a visible marker and, when ``gaps``
    is given, adds a ``W-VARIANT-UNSELECTED`` line to it.
    """
    return [(st, t if st in ("table", "figure") else md_link_runs(t))
            for st, t in _render_md(a, scheme, refs, mode, lang, gaps)]
