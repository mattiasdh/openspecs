# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

r"""Inline notation of the intermediate model.

Grammar:

    {choice#ID[ multi][ sel=a,b]: o1=label[*] | o2+=label}
    {fill#ID[=VALUE]: hint[ | k=v]*}
    {prop#ID[=VALUE][ sel=a,b]: Name[ | k=v | oN[+]=label[*] | fill]*}
    {prop#ID}
    {ref#KEY}
    [[target]]

The head (``kind#ID...``) ends at the first unescaped ``": "`` (or a final
``:``). Fields are separated by ``" | "``. IDs and ref keys contain no
whitespace and none of ``= : { } | # \``; option ids are ``o<digits>``.

Escapes (a backslash followed by one of these characters stands for that
character; any other backslash is kept as written):

* In fields and head values: ``\\ \| \{ \} \* \: \=``.
  ``\*`` is a literal star in an option label; the default marker is an
  unescaped trailing ``*``. ``\:`` and ``\=`` keep a head value from being
  read as the head/body separator or as `` sel=``.
* In link targets: ``\\`` and ``\]``.
* In plain text: ``\\ \{ \} \[``. ``\[`` stops ``[[`` from opening a link.
  ``\|`` is NOT an escape in plain text: it stays raw (backslash kept), so
  Markdown table pipes written as ``\|`` survive unchanged.

CriticMarkup « à relire » marks (grammar in ``critic.py``) are segments too:
``{++ins++}``, ``{--del--}``, ``{~~old~>new~~}``, ``{>>comment<<}``, ``{==hl==}``,
with an optional ``key="value"`` prefix. Each part is parsed as inline text, so a
mark holds whole constructs (``{++{fill#ep: épaisseur}++}``). A ``{`` that opens a
mark which ``critic.why_not`` refuses (unclosed, across lines, nested, a
substitution without ``~>``) raises ``CriticError``. An error inside a part keeps
its own type, with its position in the whole string.

The writer is total for every model with valid ids (it raises ``ValueError``
otherwise) and ``parse_inline(write_inline(m)) == m`` for any such model whose
Text segments are non-empty and not adjacent. A hand-built mark whose parts cannot
be written without ending it early (``++}`` in an insertion, say) raises
``ValueError`` too; every mark ``parse_inline`` produced can be written back. It emits a canonical form:
choice head ``multi`` before ``sel``; prop fields as name, attributes (in
order), options, then ``fill``. It escapes ``|``, ``{`` and ``}`` in fields
always; ``:`` and ``=`` in head values always; a trailing ``*`` in an option
label; ``]`` in link targets always; ``{`` and ``}`` in text always and ``[``
in text when followed by ``[`` or at the end; a backslash only where it
precedes an escapable character or ends the string.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Union

from .critic import CLOSE_SIGIL, KINDS, MID, OPEN_SIGIL, scan_mark, scan_opener, why_not


class InlineError(ValueError):
    """Malformed inline notation; ``pos`` is the offset in the source string."""

    def __init__(self, message: str, pos: int):
        super().__init__(f"{message} (at {pos})")
        self.message = message
        self.pos = pos


class CriticError(InlineError):
    """A ``{`` that opens a CriticMarkup mark which does not form one; the message is
    ``"CriticMarkup: <reason>"``."""


@dataclass
class Text:
    text: str


@dataclass
class Option:
    id: str
    label: str
    default: bool = False
    added: bool = False


@dataclass
class Choice:
    id: str
    options: list[Option]
    sel: list[str] | None = None
    multi: bool = False


@dataclass
class Fill:
    id: str
    hint: str = ""
    value: str | None = None
    attrs: dict[str, str] = field(default_factory=dict)


@dataclass
class Prop:
    id: str
    name: str
    attrs: dict[str, str] = field(default_factory=dict)
    options: list[Option] = field(default_factory=list)
    fill: bool = False
    value: str | None = None
    sel: list[str] | None = None


@dataclass
class PropRef:
    id: str


@dataclass
class Ref:
    key: str


@dataclass
class Link:
    target: str


@dataclass
class Critic:
    """A CriticMarkup mark. ``parts`` holds one segment list, two (old, new) for a
    substitution; ``prefix`` is the metadata prefix as written (``''`` when absent)."""

    kind: str
    prefix: str
    parts: list[list["Segment"]]


Segment = Union[Text, Choice, Fill, Prop, PropRef, Ref, Link, Critic]


_SEP = " | "
_FIELD_ESCAPES = "\\|{}*:="
_TEXT_ESCAPES = "\\{}["
_LINK_ESCAPES = "\\]"
_OPTION_KEY = re.compile(r"o\d+\+?")
_OPTION_ID = re.compile(r"o\d+")
_ATTR_KEY = re.compile(r"[A-Za-z_][A-Za-z0-9_-]*")
_ID = re.compile(r"[^\s=:{}|#\\]+")
_SEL_ITEM = re.compile(r"[^\s,=:{}|#\\]+")


# ---------------------------------------------------------------- parsing


def parse_inline(s: str) -> list[Segment]:
    """Parse one line (or paragraph) of clause text into segments."""
    segs: list[Segment] = []
    buf: list[str] = []
    i, n = 0, len(s)

    def flush() -> None:
        if buf:
            segs.append(Text("".join(buf)))
            buf.clear()

    while i < n:
        c = s[i]
        if c == "\\" and i + 1 < n and s[i + 1] in _TEXT_ESCAPES:
            buf.append(s[i + 1])
            i += 2
        elif c == "{" and scan_opener(s, i):
            mark = scan_mark(s, i)
            if mark is None:
                raise CriticError(f"CriticMarkup: {why_not(s, i)}", i)
            flush()
            spans = [(mark.open_end, mark.part_end)]
            if mark.kind == "sub":
                spans.append((mark.mid_end, mark.close_start))
            segs.append(Critic(mark.kind, mark.prefix, [_parse_part(s, a, b) for a, b in spans]))
            i = mark.end
        elif c == "{":
            end = _find_close(s, i)
            flush()
            segs.append(_parse_construct(s[i + 1 : end], i))
            i = end + 1
        elif c == "}":
            raise InlineError("unescaped '}'", i)
        elif s.startswith("[[", i):
            target, i2 = _parse_link(s, i)
            flush()
            segs.append(Link(target))
            i = i2
        else:
            buf.append(c)
            i += 1
    flush()
    return segs


def _parse_part(s: str, start: int, end: int) -> list[Segment]:
    """Segments of ``s[start:end]``; an error keeps its type, its position moved to ``s``."""
    try:
        return parse_inline(s[start:end])
    except InlineError as e:
        raise type(e)(e.message, e.pos + start) from None


def _parse_link(s: str, start: int) -> tuple[str, int]:
    out: list[str] = []
    i = start + 2
    while i < len(s):
        c = s[i]
        if c == "\\" and i + 1 < len(s) and s[i + 1] in _LINK_ESCAPES:
            out.append(s[i + 1])
            i += 2
        elif s.startswith("]]", i):
            return "".join(out), i + 2
        else:
            out.append(c)
            i += 1
    raise InlineError("unclosed '[['", start)


def _find_close(s: str, start: int) -> int:
    """Index of the unescaped '}' closing the '{' at ``start``."""
    i = start + 1
    while i < len(s):
        c = s[i]
        if c == "\\" and i + 1 < len(s):
            i += 2
            continue
        if c == "{":
            raise InlineError("unescaped '{' inside notation", i)
        if c == "}":
            return i
        i += 1
    raise InlineError("unclosed '{'", start)


def _find_unescaped(s: str, needle: str, start: int = 0) -> int:
    i = start
    while i < len(s):
        if s[i] == "\\" and i + 1 < len(s):
            i += 2
            continue
        if s.startswith(needle, i):
            return i
        i += 1
    return -1


def _parse_construct(raw: str, pos: int) -> Segment:
    kind, hash_, rest = raw.partition("#")
    if not hash_:
        raise InlineError(f"expected 'kind#id' in {{{raw}}}", pos)
    if kind == "ref":
        if not _ID.fullmatch(rest):
            raise InlineError(f"bad ref key {rest!r}", pos)
        return Ref(rest)

    head, body, has_body = _split_head(rest)
    if kind == "choice":
        if not has_body:
            raise InlineError("choice needs ': options'", pos)
        return _parse_choice(head, body, pos)
    if kind == "fill":
        if not has_body:
            raise InlineError("fill needs ': hint'", pos)
        return _parse_fill(head, body, pos)
    if kind == "prop":
        if not has_body:
            if not _ID.fullmatch(head):
                raise InlineError(f"bad prop reference {{{raw}}}", pos)
            return PropRef(head)
        return _parse_prop(head, body, pos)
    raise InlineError(f"unknown notation kind {kind!r}", pos)


def _split_head(rest: str) -> tuple[str, str, bool]:
    k = _find_unescaped(rest, ": ")
    if k >= 0:
        return rest[:k], rest[k + 2 :], True
    if rest.endswith(":") and (len(rest) - 1 - len(rest[:-1].rstrip("\\"))) % 2 == 0:
        return rest[:-1], "", True
    return rest, "", False


def _split_fields(body: str) -> list[str]:
    """Split on unescaped ' | '; fields are returned still escaped."""
    fields: list[str] = []
    start = 0
    while True:
        k = _find_unescaped(body, _SEP, start)
        if k < 0:
            fields.append(body[start:])
            return fields
        fields.append(body[start:k])
        start = k + len(_SEP)


def _tokens(s: str) -> list[tuple[str, bool]]:
    """Field characters with an 'escaped' flag."""
    out: list[tuple[str, bool]] = []
    i = 0
    while i < len(s):
        if s[i] == "\\" and i + 1 < len(s) and s[i + 1] in _FIELD_ESCAPES:
            out.append((s[i + 1], True))
            i += 2
        else:
            out.append((s[i], False))
            i += 1
    return out


def _unescape(s: str) -> str:
    return "".join(c for c, _ in _tokens(s))


def _check_id(ident: str, pos: int) -> str:
    if not _ID.fullmatch(ident):
        raise InlineError(f"bad identifier {ident!r}", pos)
    return ident


def _parse_sel(token: str) -> list[str]:
    value = token[len("sel=") :]
    return value.split(",") if value else []


def _parse_option(f: str, pos: int) -> Option:
    key, eq, label = f.partition("=")
    if not eq or not _OPTION_KEY.fullmatch(key):
        raise InlineError(f"bad option {f!r}", pos)
    toks = _tokens(label)
    default = bool(toks) and toks[-1] == ("*", False)
    if default:
        toks.pop()
    return Option(key.rstrip("+"), "".join(c for c, _ in toks), default=default, added=key.endswith("+"))


def _parse_attr(f: str, pos: int) -> tuple[str, str]:
    key, eq, value = f.partition("=")
    if not eq or not _ATTR_KEY.fullmatch(key):
        raise InlineError(f"expected 'key=value', got {f!r}", pos)
    return key, _unescape(value)


def _parse_choice(head: str, body: str, pos: int) -> Choice:
    tokens = head.split(" ")
    ident = _check_id(tokens[0], pos)
    multi, sel = False, None
    for t in tokens[1:]:
        if t == "multi" and not multi:
            multi = True
        elif t.startswith("sel=") and sel is None:
            sel = _parse_sel(t)
        else:
            raise InlineError(f"bad choice head token {t!r}", pos)
    options = [_parse_option(f, pos) for f in _split_fields(body)]
    return Choice(ident, options, sel=sel, multi=multi)


def _parse_fill(head: str, body: str, pos: int) -> Fill:
    ident, eq, value = head.partition("=")
    fields = _split_fields(body)
    attrs = dict(_parse_attr(f, pos) for f in fields[1:])
    return Fill(_check_id(ident, pos), _unescape(fields[0]), _unescape(value) if eq else None, attrs)


def _parse_prop(head: str, body: str, pos: int) -> Prop:
    sel = None
    # Head values escape every '=', so an unescaped ' sel=' is the selection.
    k = _find_unescaped(head, " sel=")
    if k >= 0:
        token = head[k + 1 :]
        if " " in token:
            raise InlineError(f"bad prop head {head!r}", pos)
        sel = _parse_sel(token)
        head = head[:k]
    ident, eq, value = head.partition("=")
    fields = _split_fields(body)
    prop = Prop(_check_id(ident, pos), _unescape(fields[0]), value=_unescape(value) if eq else None, sel=sel)
    for f in fields[1:]:
        if f == "fill":
            prop.fill = True
        elif _OPTION_KEY.fullmatch(f.partition("=")[0]) and "=" in f:
            prop.options.append(_parse_option(f, pos))
        else:
            key, val = _parse_attr(f, pos)
            prop.attrs[key] = val
    return prop


# ---------------------------------------------------------------- writing


def write_inline(segs: list[Segment]) -> str:
    """Serialise segments back to the inline notation."""
    return "".join(_write(seg) for seg in segs)


def _esc(s: str, escapes: str, always: str, at_end: str = "", before: str = "") -> str:
    """Escape ``always`` chars everywhere, ``at_end`` chars when last, ``before``
    chars when followed by themselves; a backslash when it precedes a char in
    ``escapes`` or ends the string."""
    out: list[str] = []
    n = len(s)
    for i, c in enumerate(s):
        nxt = s[i + 1] if i + 1 < n else None
        if c == "\\":
            esc = nxt is None or nxt in escapes
        elif c in always:
            esc = True
        else:
            esc = (c in at_end and nxt is None) or (c in before and nxt == c)
        out.append("\\" + c if esc else c)
    return "".join(out)


def _esc_text(s: str) -> str:
    return _esc(s, _TEXT_ESCAPES, "{}", at_end="[", before="[")


def _esc_field(s: str) -> str:
    return _esc(s, _FIELD_ESCAPES, "|{}")


def _esc_head(s: str) -> str:
    return _esc(s, _FIELD_ESCAPES, "|{}:=")


def _esc_label(s: str) -> str:
    return _esc(s, _FIELD_ESCAPES, "|{}", at_end="*")


def _esc_link(s: str) -> str:
    return _esc(s, _LINK_ESCAPES, "]")


def _need(ok: bool, what: str, value: object) -> None:
    if not ok:
        raise ValueError(f"cannot write {what} {value!r}")


def _write_id(ident: str) -> str:
    _need(isinstance(ident, str) and bool(_ID.fullmatch(ident)), "identifier", ident)
    return ident


def _write_sel(sel: list[str] | None) -> str:
    if sel is None:
        return ""
    for item in sel:
        _need(bool(_SEL_ITEM.fullmatch(item)), "sel item", item)
    return " sel=" + ",".join(sel)


def _write_option(o: Option) -> str:
    _need(bool(_OPTION_ID.fullmatch(o.id)), "option id", o.id)
    return f"{o.id}{'+' if o.added else ''}={_esc_label(o.label)}{'*' if o.default else ''}"


def _write_attrs(attrs: dict[str, str], prop: bool) -> list[str]:
    for k in attrs:
        _need(bool(_ATTR_KEY.fullmatch(k)) and not (prop and _OPTION_KEY.fullmatch(k)), "attribute key", k)
    return [f"{k}={_esc_field(v)}" for k, v in attrs.items()]


def _write_critic(c: Critic) -> str:
    _need(c.kind in KINDS, "CriticMarkup kind", c.kind)
    _need(isinstance(c.prefix, str), "CriticMarkup prefix", c.prefix)
    _need(len(c.parts) == (2 if c.kind == "sub" else 1), f"{c.kind} mark with parts", c.parts)
    texts = [write_inline(p) for p in c.parts]
    if c.kind == "hl" and c.parts[0] and isinstance(c.parts[0][-1], (Choice, Fill, Prop)):
        # A construct ending in '=' would end the mark early ('==}'): escape the run.
        t = texts[0][:-1]
        core = t.rstrip("=")
        texts[0] = core + "\\=" * (len(t) - len(core)) + "}"
    out = "{" + c.prefix + OPEN_SIGIL[c.kind] + MID.join(texts) + CLOSE_SIGIL[c.kind] + "}"
    # The parts must not end the mark early, nest a mark, or (old side) hold '~>'.
    m = scan_mark(out, 0)
    _need(
        m is not None and m.end == len(out) and m.kind == c.kind and m.prefix == c.prefix
        and out[m.open_end : m.part_end] == texts[0],
        "CriticMarkup mark", c,
    )
    return out


def _write(seg: Segment) -> str:
    if isinstance(seg, Critic):
        return _write_critic(seg)
    if isinstance(seg, Text):
        return _esc_text(seg.text)
    if isinstance(seg, Link):
        return f"[[{_esc_link(seg.target)}]]"
    if isinstance(seg, Ref):
        return f"{{ref#{_write_id(seg.key)}}}"
    if isinstance(seg, PropRef):
        return f"{{prop#{_write_id(seg.id)}}}"
    if isinstance(seg, Choice):
        _need(bool(seg.options), "choice without options", seg.id)
        head = f"choice#{_write_id(seg.id)}"
        if seg.multi:
            head += " multi"
        head += _write_sel(seg.sel)
        return "{" + head + ": " + _SEP.join(_write_option(o) for o in seg.options) + "}"
    if isinstance(seg, Fill):
        head = f"fill#{_write_id(seg.id)}"
        if seg.value is not None:
            head += "=" + _esc_head(seg.value)
        fields = [_esc_field(seg.hint), *_write_attrs(seg.attrs, prop=False)]
        return "{" + head + ": " + _SEP.join(fields) + "}"
    if isinstance(seg, Prop):
        head = f"prop#{_write_id(seg.id)}"
        if seg.value is not None:
            head += "=" + _esc_head(seg.value)
        head += _write_sel(seg.sel)
        fields = [
            _esc_field(seg.name),
            *_write_attrs(seg.attrs, prop=True),
            *(_write_option(o) for o in seg.options),
        ]
        if seg.fill:
            fields.append("fill")
        return "{" + head + ": " + _SEP.join(fields) + "}"
    raise TypeError(f"not a segment: {seg!r}")
