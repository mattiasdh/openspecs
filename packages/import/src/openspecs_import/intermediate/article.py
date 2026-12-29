# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Articles of the intermediate model and their text.

One Markdown file per article and language::

    ---
    <YAML front matter>
    ---

    ## Title {#key}

    Paragraph text with inline notation. ^b1

    ### Sub-title {#key.sub .class}

    - list item ^b2
    - list item ^b3

    :::variant#v1 label="Label" default

    Text inside a variant. ^b4

    :::

Blocks
    A paragraph is a run of non-blank lines; a list item starts with ``- ``
    (following non-blank lines that start no other block continue it); a table
    is a run of lines starting with ``|``; a figure is a single image line
    ``![...](...)``. A block id is a trailing `` ^id`` on the block's last line.
    For tables the id stands on its own line (Obsidian style), written after a
    blank line; a ``^id`` line directly under the table is also read.
    ``Block.raw`` is the source text without the id (and without the ``- `` of
    a list item); ``segments`` is ``parse_inline(raw)`` for paragraphs and
    items, ``[]`` for tables and figures.

Divs
    ``:::variant#ID[+] [label="..."] [default] [sel]`` or
    ``:::optional#ID [keep|drop]``, closed by ``:::``. ``+`` after the id is
    stored as ``attrs['added'] = True``. Bare words are flags (``True``),
    ``k=v`` / ``k="v"`` are strings; order is kept. Divs do not nest.

Callouts
    ``> [!kind] Title`` (title optional), then the callout's blocks, each line behind ``> ``;
    a line ``>`` separates two paragraphs; the first line without ``>`` ends the callout (a
    plain text line right under a paragraph still continues it, as in Markdown). The blocks
    stay ordinary blocks of the rubric or div, with ``Block.callout`` naming the one shared
    ``Callout``. A callout without text is one empty block without id. No heading, div or
    callout inside. Any kind is read; the validator knows the three valid ones. Any other
    line starting with ``>`` is ordinary paragraph text.

Canonical layout (what ``write_article`` emits)
    Front matter (``yaml.dump`` with a safe dumper, key order kept, no line wrapping), a
    blank line, then the rubrics. One blank line between blocks, between a
    heading and what follows it, and around div fences; items of one list are
    written on consecutive lines (a tight Markdown list). The file
    ends with a single newline. ``write_article(parse_article(s)) == s`` for
    canonical ``s``; other input is normalised.

Writing a paragraph or item: ``raw`` is written verbatim when ``segments``
equals ``parse_inline(raw)`` or when only ``raw`` was changed since parsing;
``write_inline(segments)`` is written when only ``segments`` was changed (e.g.
a selection). If both were changed and disagree, ``ValueError`` is raised.
Block ids are ``b<digits>`` only; a trailing ``^3`` stays text. Front-matter
scalars are never converted to numbers or dates when read (``01.10`` stays a string); when written, every
string that a standard YAML tool would read as a number, date or boolean is quoted (``'01.10'``), so
Obsidian, PyYAML and yq see the same values.

The parser checks structure only; key names, rubric order and id uniqueness
are left to the validator.
"""

from __future__ import annotations

import copy
import re
from dataclasses import dataclass, field
from typing import Iterator, Literal, Union

import yaml

from .inline import (
    InlineError,
    Prop,
    Segment,
    parse_inline,
    write_inline,
)

__all__ = [
    "Article", "ArticleError", "Block", "Callout", "Div", "Rubric",
    "parse_article", "write_article",
]


class ArticleError(ValueError):
    """Malformed article file; ``line`` is 1-based in the whole file."""

    def __init__(self, message: str, line: int):
        super().__init__(f"line {line}: {message}")
        self.line = line


@dataclass
class Callout:
    kind: str  # note | important | warning (others are read, and refused by the validator)
    title: str = ""  # Markdown text, one line
    line: int = field(default=0, compare=False, repr=False)


@dataclass
class Block:
    id: str | None
    kind: Literal["para", "item", "table", "figure"]
    raw: str
    segments: list[Segment] = field(default_factory=list)
    # (raw, segments) as parsed; lets the writer tell which of the two was edited
    _parsed: tuple | None = field(default=None, compare=False, repr=False)
    # the callout holding the block; the blocks of one callout share one object
    callout: Callout | None = None

    @property
    def is_empty_callout(self) -> bool:
        """The stand-in block of a callout without text."""
        return self.callout is not None and self.id is None and not self.raw


@dataclass
class Div:
    kind: Literal["variant", "optional"]
    id: str
    attrs: dict[str, Union[str, bool]] = field(default_factory=dict)
    blocks: list[Block] = field(default_factory=list)


@dataclass
class Rubric:
    key: str
    title: str
    level: Literal[2, 3]
    classes: list[str] = field(default_factory=list)
    items: list[Union[Block, Div]] = field(default_factory=list)


@dataclass
class Article:
    meta: dict
    rubrics: list[Rubric] = field(default_factory=list)

    def blocks(self) -> Iterator[Block]:
        for r in self.rubrics:
            for it in r.items:
                if isinstance(it, Div):
                    yield from it.blocks
                else:
                    yield it

    def props(self) -> Iterator[Prop]:
        """Property definitions (``{prop#p3: ...}``); ``{prop#p3}`` refs excluded."""
        for b in self.blocks():
            for s in b.segments:
                if isinstance(s, Prop):
                    yield s


# --- parsing --------------------------------------------------------------------

_KEY = r"[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*"
_HEADING = re.compile(r"^(#+)\s")
_HEADING_FULL = re.compile(
    r"^(##|###) (?P<title>\S.*?) \{#(?P<key>" + _KEY + r")(?P<classes>(?: \.[A-Za-z0-9_-]+)*)\}$"
)
_BLOCK_ID = re.compile(r" \^(b\d+)$")
_ID_LINE = re.compile(r"^\^(b\d+)$")
_DIV_OPEN = re.compile(r"^:::(?P<kind>[A-Za-z]+)#(?P<id>[A-Za-z0-9_-]+)(?P<added>\+?)(?P<rest>.*)$")
_DIV_ATTR = re.compile(r'\s+(?:([A-Za-z][A-Za-z0-9_-]*)="((?:[^"\\]|\\.)*)"|([A-Za-z][A-Za-z0-9_-]*)=(\S+)|([A-Za-z][A-Za-z0-9_-]*))')
_FIGURE = re.compile(r"^!\[[^\]]*\]\([^)]*\)$")
_FENCE = ":::"
_CALLOUT = re.compile(r"^> ?\[!([A-Za-z][A-Za-z0-9_-]*)\](?: +(\S.*))?$")


class _MetaLoader(yaml.SafeLoader):
    """SafeLoader that reads numeric-looking scalars (``01.10``, ``31.12.2``) as strings."""


_DROP = ("tag:yaml.org,2002:float", "tag:yaml.org,2002:int", "tag:yaml.org,2002:timestamp")
_MetaLoader.yaml_implicit_resolvers = {
    ch: [(tag, rx) for tag, rx in rs if tag not in _DROP]
    for ch, rs in yaml.SafeLoader.yaml_implicit_resolvers.items()
}


class _MetaDumper(yaml.SafeDumper):
    """Quotes every string that a YAML 1.1 or 1.2 resolver would read as non-string.

    PyYAML's own resolvers cover YAML 1.1 (numbers, timestamps, yes/no/on/off,
    null); the extra one below adds what only 1.2 / other tools read as
    non-string (``1e3``, ``0o17``, ``.inf``, ``y``/``n``).
    """


_MetaDumper.add_implicit_resolver(
    "tag:openspecs,2026:non-string",
    re.compile(
        r"^(?:[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?"
        r"|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|[yYnN])$"
    ),
    list("-+.0123456789yYnN"),
)


def _split_front_matter(lines: list[str]) -> tuple[dict, int]:
    """Return (meta, index of the first body line)."""
    if not lines or lines[0] != "---":
        return {}, 0
    for i in range(1, len(lines)):
        if lines[i] == "---":
            try:
                meta = yaml.load("\n".join(lines[1:i]), Loader=_MetaLoader)
            except yaml.YAMLError as e:
                mark = getattr(e, "problem_mark", None)
                line = 2 + mark.line if mark is not None else 1
                raise ArticleError(f"front matter is not valid YAML: {e}", min(line, i)) from e
            if meta is None:
                meta = {}
            if not isinstance(meta, dict):
                raise ArticleError("front matter must be a mapping", 1)
            return meta, i + 1
    raise ArticleError("front matter not closed by '---'", 1)


def _parse_div_open(m: re.Match, lineno: int) -> Div:
    kind = m["kind"]
    if kind not in ("variant", "optional"):
        raise ArticleError(f"unknown div kind {kind!r}", lineno)
    attrs: dict[str, Union[str, bool]] = {}
    if m["added"]:
        attrs["added"] = True
    rest = m["rest"].rstrip()
    pos = 0
    while pos < len(rest):
        am = _DIV_ATTR.match(rest, pos)
        if not am:
            raise ArticleError(f"malformed div attributes {rest[pos:].strip()!r}", lineno)
        if am[1]:
            attrs[am[1]] = re.sub(r"\\(.)", r"\1", am[2])
        elif am[3]:
            attrs[am[3]] = am[4]
        else:
            attrs[am[5]] = True
        pos = am.end()
    return Div(kind, m["id"], attrs, [])


def _make_block(kind: str, lines: list[str], first: int) -> Block:
    """Build a block from its source lines; ``first`` is the 1-based line of lines[0]."""
    text = "\n".join(lines)
    bid = None
    if kind != "table":
        m = _BLOCK_ID.search(text)
        if m:
            bid = m[1]
            text = text[: m.start()]
    if kind == "item":
        text = text[2:]
    segs: list[Segment] = []
    if kind in ("para", "item"):
        try:
            segs = parse_inline(text)
        except InlineError as e:
            offset = e.pos + (2 if kind == "item" else 0)
            line = first + "\n".join(lines)[:offset].count("\n")
            raise ArticleError(f"inline notation: {e}", line) from e
    return Block(bid, kind, text, segs, (text, copy.deepcopy(segs)))


def parse_article(text: str) -> Article:
    lines = [ln.rstrip() for ln in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    meta, start = _split_front_matter(lines)

    rubrics: list[Rubric] = []
    div: Div | None = None
    div_line = 0
    quote: Callout | None = None  # the open callout
    quote_blocks = 0
    cur: list[str] = []      # lines of the block being read
    cur_kind = ""
    cur_line = 0

    def container() -> list:
        return div.blocks if div is not None else rubrics[-1].items

    def flush() -> None:
        nonlocal cur, cur_kind, quote_blocks
        if cur:
            if cur_kind == "table" and _ID_LINE.match(cur[-1]):
                b = _make_block("table", cur[:-1], cur_line)
                b.id = _ID_LINE.match(cur[-1])[1]
            else:
                b = _make_block(cur_kind, cur, cur_line)
            b.callout = quote
            quote_blocks += 1
            container().append(b)
        cur, cur_kind = [], ""

    def close_quote() -> None:
        nonlocal quote
        flush()
        if quote is not None and not quote_blocks:
            container().append(Block(None, "para", "", [], ("", []), quote))
        quote = None

    def is_text(ln: str) -> bool:
        return bool(ln) and not (ln.startswith(("|", "- ", ">", _FENCE)) or _HEADING.match(ln)
                                 or _FIGURE.match(_BLOCK_ID.sub("", ln)))

    def start_block(kind: str, ln: str, no: int) -> None:
        nonlocal cur, cur_kind, cur_line
        flush()
        cur, cur_kind, cur_line = [ln], kind, no

    for idx in range(start, len(lines)):
        ln = lines[idx]
        no = idx + 1

        if quote is not None:
            if ln.startswith(">"):
                ln = ln[2:] if ln.startswith("> ") else ln[1:]
                if _HEADING.match(ln):
                    raise ArticleError("heading inside a callout", no)
                if ln.startswith(_FENCE):
                    raise ArticleError("div inside a callout", no)
            elif not (cur and cur_kind in ("para", "item") and is_text(ln)):
                close_quote()
        if quote is None:
            cm = _CALLOUT.match(ln)
            if cm:
                flush()
                if not rubrics:
                    raise ArticleError("text before the first rubric heading", no)
                quote, quote_blocks = Callout(cm[1], cm[2] or "", no), 0
                continue

        hm = _HEADING.match(ln)
        if hm:
            flush()
            if div is not None:
                raise ArticleError("heading inside a div (div not closed)", no)
            m = _HEADING_FULL.match(ln)
            if not m:
                raise ArticleError(
                    "malformed heading: expected '## Title {#key}' or '### Title {#key.sub}'", no
                )
            classes = [c[1:] for c in m["classes"].split()]
            rubrics.append(Rubric(m["key"], m["title"], len(m.group(1)), classes, []))
            continue

        if not ln:
            flush()
            continue

        if not rubrics:
            raise ArticleError("text before the first rubric heading", no)

        if ln.startswith(_FENCE):
            flush()
            if ln == _FENCE:
                if div is None:
                    raise ArticleError("':::' closes no div", no)
                rubrics[-1].items.append(div)
                div = None
                continue
            m = _DIV_OPEN.match(ln)
            if not m:
                raise ArticleError(f"malformed div line {ln!r}", no)
            if div is not None:
                raise ArticleError(f"nested div (div opened at line {div_line} not closed)", no)
            div, div_line = _parse_div_open(m, no), no
            continue

        # Table: a '^id' line right after the table, or as its own paragraph
        # after a blank line, belongs to the table.
        if _ID_LINE.match(ln):
            if cur_kind == "table":
                cur.append(ln)
                flush()
                continue
            items = container()
            if (not cur and items and isinstance(items[-1], Block) and items[-1].kind == "table"
                    and items[-1].id is None and items[-1].callout is quote):
                items[-1].id = _ID_LINE.match(ln)[1]
                continue

        if ln.startswith("|"):
            if cur_kind != "table":
                start_block("table", ln, no)
            else:
                cur.append(ln)
        elif ln.startswith("- "):
            start_block("item", ln, no)
        elif _FIGURE.match(_BLOCK_ID.sub("", ln)):
            start_block("figure", ln, no)
            flush()
        elif cur and cur_kind in ("para", "item"):
            cur.append(ln)
        else:
            start_block("para", ln, no)

    close_quote()
    if div is not None:
        raise ArticleError("div not closed by ':::'", div_line)
    return Article(meta, rubrics)


# --- writing --------------------------------------------------------------------


def _block_text(b: Block) -> str:
    if b.kind in ("table", "figure") or not b.segments:
        return b.raw
    try:
        if parse_inline(b.raw) == b.segments:
            return b.raw
    except InlineError:
        pass
    raw0, segs0 = b._parsed if b._parsed is not None else ("", [])
    raw_changed = b.raw != raw0
    segs_changed = b.segments != segs0
    if raw_changed and segs_changed:
        raise ValueError(
            f"block {b.id or b.raw[:30]!r}: raw and segments were both changed and disagree; "
            "set one, or make them agree"
        )
    return write_inline(b.segments) if segs_changed else b.raw


def _write_block(b: Block) -> str:
    text = _block_text(b)
    if b.kind == "item":
        text = "- " + text
    if b.id is None:
        return text
    if b.kind == "table":
        return f"{text}\n\n^{b.id}"
    return f"{text} ^{b.id}"


def callout_head(c: Callout) -> str:
    """The opening line of a callout, without its ``> ``."""
    return f"[!{c.kind}]" + (f" {c.title}" if c.title else "")


def _write_blocks(blocks: list[Block]) -> list[str]:
    """Chunks separated by a blank line; a callout is one chunk."""
    chunks: list[str] = []
    i = 0
    while i < len(blocks):
        c = blocks[i].callout
        j = i + 1
        while j < len(blocks) and blocks[j].callout is c:
            j += 1
        if c is None:
            chunks += _write_run(blocks[i:j])
        else:
            body = "\n\n".join(_write_run([b for b in blocks[i:j] if not b.is_empty_callout]))
            lines = [callout_head(c), *(body.split("\n") if body else [])]
            chunks.append("\n".join(f"> {ln}" if ln else ">" for ln in lines))
        i = j
    return chunks


def _write_run(blocks: list[Block]) -> list[str]:
    """Chunks of blocks of one container; consecutive items share a chunk."""
    chunks: list[str] = []
    prev: Block | None = None
    for b in blocks:
        s = _write_block(b)
        if prev is not None and prev.kind == "item" and b.kind == "item":
            chunks[-1] += "\n" + s
        else:
            chunks.append(s)
        prev = b
    return chunks


def _write_div_open(d: Div) -> str:
    out = f":::{d.kind}#{d.id}" + ("+" if d.attrs.get("added") else "")
    for k, v in d.attrs.items():
        if k == "added":
            continue
        if v is True:
            out += f" {k}"
        elif v is False or v is None:
            continue
        elif k == "label" or not re.fullmatch(r"[^\s\"\\]+", str(v)):
            esc = str(v).replace("\\", "\\\\").replace('"', '\\"')
            out += f' {k}="{esc}"'
        else:
            out += f" {k}={v}"
    return out


def write_article(a: Article) -> str:
    chunks: list[str] = []
    if a.meta:
        fm = yaml.dump(a.meta, Dumper=_MetaDumper, sort_keys=False, allow_unicode=True, width=10**9)
        chunks.append("---\n" + fm + "---")
    for r in a.rubrics:
        cls = "".join(f" .{c}" for c in r.classes)
        chunks.append(f"{'#' * r.level} {r.title} {{#{r.key}{cls}}}")
        run: list[Block] = []
        for it in r.items:
            if isinstance(it, Div):
                chunks += _write_blocks(run)
                run = []
                chunks.append(_write_div_open(it))
                chunks += _write_blocks(it.blocks)
                chunks.append(_FENCE)
            else:
                run.append(it)
        chunks += _write_blocks(run)
    return "\n\n".join(chunks) + "\n" if chunks else ""
