# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Block model of an article body and its reader (OpenSpecs 1.0, section 4).

The body is Markdown as Obsidian reads it (CommonMark 0.31.2 and GFM tables, with callouts,
comments, embeds and block ids) plus the notation of OpenSpecs: rubric keys ``{#key .class}``,
variants and optional parts (``:::variant#v1 … :::``) and the inline constructs. Reading is total:
every line ends up in a block, or in the blank space between two. ``ArticleError`` comes from
OpenSpecs notation only: a malformed construct or mark, a ``:::variant#`` or ``:::optional#`` that is
malformed, nested, in a quote or list, or never closed.

Structure
    article -> ``Rubric`` (level 2 and 3 headings) -> items: ``Block`` or ``Div`` of blocks. Text
    before the first heading stands in a rubric of level 0 without key or title. Blocks are flat,
    in document order. ``depth`` is the number of list items around a block, ``quote`` the quotes and
    callouts around it, outside in; blocks of one quote share the one ``Quote``. A callout without
    text holds one stand-in block (``is_empty_callout``).

What the reader decides beyond CommonMark
    * A line starting with a pipe opens a table, with or without a delimiter row; an image or an
      embed alone on its line is a block, also directly under a paragraph.
    * Code by indentation needs a blank line before it and no list around it.
    * A comment (``%%``, ``<!--``) is above the block structure: until it is closed, lines belong to
      the block in which it opens, blank lines, quote and list limits included. Never closed, it
      takes the rest of the article; ``Article.open_comment`` is the line where it opens. It is a
      ``comment`` block when nothing else stands on its first and last line, else text of a paragraph.
    * Quotes and items stand in each other up to ``MAX_DEPTH`` deep; a sign or marker beyond that is text.
    * ``^id`` on its own line names the table, code, formula, HTML, embed or quote before it.
    * A mark opened in one block and closed in a later one is text in both.

Source, and what an edit does to it
    Reading cuts the text into pieces, in order: a block, a rubric heading, the opening and closing
    line of a div, the title line of a callout, the ``^id`` line of a quote. Each piece remembers
    its exact characters (``Source``): the quote signs, indentation and marker before the text, the
    block id, the line ends. What lies between two pieces is blank space (with the ``>`` of a quote);
    it belongs to the pair, and the second piece remembers it. So pieces and gaps together are the
    whole text, and an article that was not edited is written back character for character.

    ``writer.write_body`` walks the model and compares each element with what was read:

    * unchanged: its characters are written as they were;
    * changed in place: it is written anew behind its own indentation and marker. A new id alone
      leaves the text before it untouched. The elements around it keep their characters, and so do
      the gaps on both sides;
    * inserted: canonical form, see ``writer``;
    * removed or moved: where two neighbours were not neighbours in the source, the gap between them
      is canonical (a blank line, none between two list items). A moved element keeps its characters
      as long as they still mean the same there: when its quotes, its depth or the width of the item
      around it changed, it is written anew.

    So an edit of one block changes the characters of that block only. Two exceptions, where the next
    block would otherwise change its meaning: something placed after a block that was never closed at
    the end of the article (a code fence, a comment) closes that block first; and a block that would
    come to stand in the list item before it because of its indentation (the item was empty, or the
    block between them is gone) is written with another one, code by indentation with a fence (also
    after a footnote or other such code).

    What is written reads back as the model says. Text that would be something else in its
    new place gets a backslash; after an edit the result is read once more, and a block that comes out
    otherwise is written anew with its neighbours. ``writer`` has the details, and what Markdown cannot say.
"""
from __future__ import annotations

import gc
import re
from bisect import bisect_left
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Callable, Literal, Union

from .inline import CommentState, CriticError, InlineError, Segment, open_comment, parse_inline
from .scan import cell_text, comment_close, comment_end, table_cells

__all__ = ["ArticleError", "Block", "Div", "OWN_LINE_ID", "Quote", "Rubric", "SAME_LINE_ID", "Source", "read_body"]

# kinds whose id ends their last line, and kinds whose id stands on a line of its own
SAME_LINE_ID = frozenset({"para", "item", "figure", "heading"})
OWN_LINE_ID = frozenset({"table", "code", "math", "html", "embed"})
# kinds whose text is read as inline notation
TEXT_KINDS = frozenset({"para", "item", "heading", "footnote"})
MAX_DEPTH = 100  # quotes and items around a block: without a limit the time grows with the square of the length
# kinds whose raw keeps the blanks before their first line
INDENTED_RAW = frozenset({"table", "html", "comment"})


class ArticleError(ValueError):
    """Malformed article file; ``line`` is 1-based in the whole file."""

    def __init__(self, message: str, line: int):
        super().__init__(f"line {line}: {message}")
        self.line = line


# --- model ------------------------------------------------------------------------


def _chain(chain: tuple | None) -> tuple:
    """The elements of ``(((None, a), b), c)``."""
    out = []
    while chain is not None:
        chain, x = chain
        out.append(x)
    return tuple(reversed(out))


@lru_cache(maxsize=2)
def _line_ends(text: str) -> list[int]:
    """Offsets of the line ends of a file: the lines of all its pieces are found with one count."""
    return [m.start() for m in re.finditer("\n", text)]


class Source:
    """The characters ``text[start:end]`` a piece came from, ``text`` being the whole file.

    ``gap``: end of the piece before, so ``text[gap:start]`` is the blank space between them.
    ``was``: the fields of the element as read, to tell whether it was edited.
    ``path``: what each quote (``"> "``) and list item (its width in blanks) around it puts before
    a line, kept as a chain ``(chain of the containers around, prefix)``, so that deep nesting stays cheap.
    ``extra``: blanks before the element beyond ``path``. ``content``: offset of its marker or of the first
    character of its ``raw``, None when that is a part of a tab. ``text_at`` (items): offset after the
    marker. ``width`` (items): columns up to the text, ``extra`` included. ``body``: offset after the last
    character before the id, None when the id cannot simply follow it. ``closer``: what closes a block that was never closed.
    """

    __slots__ = ("text", "gap", "start", "end", "was", "chain", "extra", "content", "text_at", "width",
                 "body", "closer", "info")

    def __init__(self, text: str, gap: int, start: int, chain: tuple | None = None, extra: int = 0):
        self.text, self.gap, self.start, self.end = text, gap, start, start
        self.chain, self.extra, self.content = chain, extra, start
        self.was: tuple = ()
        self.text_at = self.width = 0
        self.body: int | None = None
        self.closer: str | None = None
        self.info: str | None = None  # of code, as read

    @property
    def path(self) -> tuple[str, ...]:
        return _chain(self.chain)

    @property
    def line(self) -> int:
        """1-based line of the piece in the file."""
        return bisect_left(_line_ends(self.text), self.start) + 1


class _Element:
    _src: Source | None

    @property
    def line(self) -> int | None:
        """1-based line in the file it was read from; None for an element made in memory."""
        return self._src.line if self._src else None


@dataclass
class Quote:
    """A quote; with a ``kind``, a callout. The kind is kept as written, compare it in lower case."""

    kind: str | None = None
    fold: str | None = None  # "+", "-" or None
    title: str = ""  # Markdown text, one line
    line: int = field(default=0, compare=False, repr=False)
    id: str | None = None
    _src: Source | None = field(default=None, compare=False, repr=False)  # title line; of a plain quote, only where it opens
    _end: Source | None = field(default=None, compare=False, repr=False)  # line of the id

    def state(self) -> tuple:
        return self.kind, self.fold, self.title


@dataclass
class Block(_Element):
    id: str | None
    kind: Literal["para", "item", "table", "figure", "heading", "code", "rule", "math", "html",
                  "comment", "embed", "footnote", "linkdef"]
    raw: str  # source without id, quote signs, indentation of the items around it, marker
    segments: list[Segment] = field(default_factory=list)  # of para, item, heading and footnote
    depth: int = 0
    marker: str | None = None  # item: "-", "*", "+", "3.", "3)"
    number: int | None = None  # ordered item: as printed; follows from the list, not written
    task: str | None = None  # item: the character of its box
    level: int | None = None  # heading
    info: str | None = None  # code: the words after the opening fence
    label: str | None = None  # footnote, linkdef
    quote: list[Quote] = field(default_factory=list)
    _src: Source | None = field(default=None, compare=False, repr=False)

    @property
    def callout(self) -> Quote | None:
        """The innermost callout around the block."""
        return next((q for q in reversed(self.quote) if q.kind is not None), None)

    @property
    def is_empty_callout(self) -> bool:
        """The stand-in block of a callout without text."""
        return bool(self.quote) and self.id is None and not self.raw and self.kind == "para" and not self.segments

    @property
    def takes_id(self) -> bool:
        """Whether the block can carry an id. After a comment that is never closed, an id
        would be a part of the comment."""
        if ("%%" in self.raw or "<!--" in self.raw) and (
                self.kind in _PARA and open_comment(self.raw)
                or self.kind == "table" and any(map(open_comment, self.raw.split("\n")))):
            return False
        if self.kind == "item":
            return bool(self.raw or self.segments)
        return (self.kind in SAME_LINE_ID or self.kind in OWN_LINE_ID) and not self.is_empty_callout

    def state(self) -> tuple:
        """The fields the writer writes, segments and quotes left out."""
        return (self.kind, self.raw, self.depth, self.marker, self.task, self.level, self.label)


@dataclass
class Div(_Element):
    kind: Literal["variant", "optional"]
    id: str
    attrs: dict[str, Union[str, bool]] = field(default_factory=dict)
    blocks: list[Block] = field(default_factory=list)
    _src: Source | None = field(default=None, compare=False, repr=False)
    _end: Source | None = field(default=None, compare=False, repr=False)

    def state(self) -> tuple:
        return self.kind, self.id, list(self.attrs.items())


@dataclass
class Rubric(_Element):
    key: str | None
    title: str
    level: Literal[0, 2, 3]
    classes: list[str] = field(default_factory=list)
    items: list[Union[Block, Div]] = field(default_factory=list)
    id: str | None = None
    _src: Source | None = field(default=None, compare=False, repr=False)

    def state(self) -> tuple:
        return self.key, self.title, self.level, list(self.classes), self.id


# --- line patterns ------------------------------------------------------------------

_BLOCK_ID = re.compile(r"\^([A-Za-z0-9-]+)$")
_ID_LINE = re.compile(r"\^([A-Za-z0-9-]+)[ \t]*$")
_ATX = re.compile(r"(#{1,6})(?:[ \t]+|$)")
_ATTRIBUTE = re.compile(
    r"\{#(?P<key>[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*)(?P<classes>(?: \.[A-Za-z0-9_-]+)*)\}$")
_SETEXT = re.compile(r"(?:=+|-+)[ \t]*$")
_ITEM = re.compile(r"([-*+]|[0-9]{1,9}[.)])(?=[ \t]|$)")
_TASK = re.compile(r"\[(.)\][ \t]+")
_FENCE = re.compile(r"(`{3,}|~{3,})(.*)$")
_CALLOUT = re.compile(r"\[!([A-Za-z][A-Za-z0-9_-]*)\]([+-]?)(?:[ \t]+(.*))?$")
_IMAGE_EXT = r"(?:avif|bmp|gif|jpe?g|png|svg|webp)"
_FIGURE = re.compile(r"!\[[^\]]*\]\([^)]*\)$|!\[\[[^\[\]|]+\." + _IMAGE_EXT + r"(?:\|[^\[\]]*)?\]\]$", re.I)
_EMBED = re.compile(r"!\[\[[^\[\]]+\]\]$")
_FOOTNOTE = re.compile(r"\[\^([^\]\s]+)\]:[ \t]*")
_LABEL = re.compile(r"\[(?!\^)((?:\\.|[^\[\]\\])+)\]:")
_LINKDEF = re.compile(
    _LABEL.pattern + r"[ \t]*\n?(?:<[^<>\n]*>|[^\s<]\S*)"
    r"(?:(?:[ \t]+\n?|\n)(?:\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)))?$", re.S)
_DELIMITER = re.compile(r"\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$")
_CELL_END = re.compile(r"(?<!\\)\|")

_FENCE_DIV = ":::"
_DIV_START = re.compile(r":::(?:variant|optional)#")
_DIV_OPEN = re.compile(r":::(?P<kind>variant|optional)#(?P<id>[A-Za-z0-9_-]+)(?P<added>\+?)(?P<rest>.*)$")
_DIV_ATTR = re.compile(r'\s+(?:([A-Za-z][A-Za-z0-9_-]*)="((?:[^"\\]|\\.)*)"|([A-Za-z][A-Za-z0-9_-]*)=(\S+)|([A-Za-z][A-Za-z0-9_-]*))')

_HTML_TAGS = (
    "address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|"
    "fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|"
    "menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|"
    "track|ul")
_HTML_ATTR = r"""[ \t]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \t]*=[ \t]*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?"""
# (opening, what ends the block, closer): None ends at a blank line
_HTML = [
    (re.compile(r"<(script|pre|style|textarea)(?=[\s>]|$)", re.I),
     re.compile(r"</(?:script|pre|style|textarea)>", re.I), None),
    (re.compile(r"<\?"), re.compile(r"\?>"), "?>"),
    (re.compile(r"<![A-Za-z]"), re.compile(r">"), ">"),
    (re.compile(r"<!\[CDATA\["), re.compile(r"\]\]>"), "]]>"),
    (re.compile(rf"</?(?:{_HTML_TAGS})(?=[\s>]|/>|$)", re.I), None, None),
]
# a whole tag alone on its line; it does not interrupt a paragraph
_HTML_ANY = re.compile(rf"<(?:[A-Za-z][A-Za-z0-9-]*(?:{_HTML_ATTR})*[ \t]*/?|/[A-Za-z][A-Za-z0-9-]*[ \t]*)>[ \t]*$")

# first characters of a line that may open something else than a paragraph
_OPENERS = frozenset(">#`~=-_*+<%$|![:0123456789")
_NOT_PLAIN = _OPENERS | frozenset("^ \t")
_PARA = frozenset({"para", "item", "footnote"})


def _blanks(s: str, i: int, col: int) -> tuple[int, int]:
    """``(columns, offset after)`` of the blanks at ``i``, which stands in column ``col``."""
    n, c0 = len(s), col
    while i < n:
        c = s[i]
        if c == " ":
            col += 1
        elif c == "\t":
            col += 4 - col % 4
        else:
            break
        i += 1
    return col - c0, i


def _take(s: str, i: int, col: int, n: int) -> tuple[int, int, bool]:
    """Skip up to ``n`` columns of blanks: ``(offset, column, whether it ends within a tab)``."""
    while n and i < len(s):
        if s[i] == " ":
            w = 1
        elif s[i] == "\t":
            w = 4 - col % 4
            if w > n:
                return i, col + n, True
        else:
            break
        i, col, n = i + 1, col + w, n - w
    return i, col, False


def _rest(s: str, i: int, col: int, part: bool) -> str:
    """The line from ``i`` on; the rest of a tab cut in two becomes blanks."""
    return " " * (4 - col % 4) + s[i + 1 :] if part else s[i:]


def _soft(s: str) -> str:
    """A line of text without its trailing blanks, unless they are a hard break."""
    return s if s.endswith("  ") else s.rstrip(" \t")


def _cells(row: str) -> int:
    row = row.strip(" \t")
    n = len(_CELL_END.findall(row))
    if row.startswith("|"):
        n -= 1
    if len(row) > 1 and row.endswith("|") and not row.endswith("\\|"):
        n -= 1
    return n + 1


def _is_delimiter(row: str, header: str) -> bool:
    """Whether ``row`` is the delimiter row of a GFM table under ``header``."""
    row = row.strip(" \t")
    return ("|" in row or ":" in row) and bool(_DELIMITER.match(row)) and _cells(row) == _cells(header)


def _split_id(text: str) -> tuple[str, str | None]:
    """The text without the block id that ends it, and that id."""
    k = text.rfind("^")
    if k > 0 and text[k - 1] in " \t" and (m := _BLOCK_ID.match(text, k)):
        return text[:k].rstrip(" \t"), m[1]
    return text, None


def _split_attribute(title: str) -> tuple[str, re.Match | None]:
    """The title without the ``{#key .class}`` that ends it, and its match."""
    k = title.rfind("{#")
    if k >= 0 and (not k or title[k - 1] in " \t") and (m := _ATTRIBUTE.match(title, k)):
        return title[:k].rstrip(" \t"), m
    return title, None


def _heading_text(text: str) -> tuple[str, str | None]:
    """Text of an ATX heading without its closing ``#`` run, and its id."""
    text, bid = _split_id(" " + text.strip(" \t"))
    text = text.strip(" \t")
    bare = text.rstrip("#")
    if not bare or bare[-1] in " \t":
        text = bare
    if bid is None:
        text, bid = _split_id(" " + text.rstrip(" \t"))
    return text.strip(" \t"), bid


def _after_comments(t: str, i: int = 0) -> tuple[int, str | None]:
    """Skip the comments that start at ``i``: ``(offset of what follows, None)``, or ``(offset of the last,
    its closing sign)`` when that one is not closed in ``t``. Blanks at the end count as nothing."""
    n = len(t.rstrip(" \t"))
    while i < n and t[i] in " \t":
        i += 1
    while i < n and (close := comment_close(t, i)):
        end = comment_end(t, i, close)
        if end < 0:
            return i, close
        i = end
        while i < n and t[i] in " \t":
            i += 1
    return min(i, n), None


@lru_cache(maxsize=256)
def _goes_on(line: str) -> bool:
    """Whether ``line`` is read as text when it stands under a line of text."""
    if line[0] not in _NOT_PLAIN:
        return True
    try:
        rubrics, _, _ = read_body(f"x\n{line}\n")
    except ArticleError:
        return False
    items = [it for r in rubrics for it in r.items]
    return len(items) == 1 and isinstance(items[0], Block) and items[0].kind == "para"


# --- reader -------------------------------------------------------------------------


class _Box:
    """An open container: the article or div itself, a quote, or a list item."""

    __slots__ = ("quote", "item", "width", "quotes", "depth", "path", "last", "list", "fresh", "used")

    def __init__(self, parent: "_Box | None" = None, quote: Quote | None = None, extra: int = 0,
                 item: Block | None = None, width: int = 0):
        self.quote, self.item, self.width = quote, item, width
        self.quotes: tuple | None = parent.quotes if parent else None  # chains, see ``Source``
        self.path: tuple | None = parent.path if parent else None
        self.depth: int = parent.depth if parent else 0
        if quote is not None:
            self.quotes = (self.quotes, quote)
            self.path = (self.path, " " * extra + "> ")
        elif item is not None:
            self.depth += 1
            self.path = (self.path, " " * width)
        self.last: Block | Quote | None = None  # last child
        self.list: tuple[str, int] | None = None  # sign and next number of the list that may go on
        self.fresh = item is not None  # an item that holds nothing yet
        self.used = False  # a quote that holds a block


class _Leaf:
    """The block being read."""

    __slots__ = ("block", "src", "no", "lines", "last", "at", "skip", "end", "closer", "indent", "fence", "sign",
                 "comments", "gfm", "header", "stop")

    def __init__(self, block: Block, src: Source, k: int):
        self.block, self.src = block, src
        self.no = k  # index of its first line
        self.lines: list[str] = []
        self.last = k  # index of its last line that is not blank
        self.at = src.content or src.start  # offset of its first character of text
        self.skip = 0  # 1 for an item whose text starts on the line after its marker
        self.end: re.Pattern | None = None  # html: what ends it
        self.closer: str | None = None
        self.indent = 0  # of the opening fence
        self.fence = ""
        self.sign: str | None = None  # closing sign of the comment it is in
        self.comments: CommentState | None = None  # of its text, from the first comment sign on
        self.gfm = False  # a table with a delimiter row
        self.header = ""  # the last line, blanks before it included: it may head a table
        self.stop: int | None = None  # a comment: its end, when text follows on the same line

    @property
    def empty(self) -> bool:
        """A task whose text has not come yet."""
        return len(self.lines) == self.skip


class _Reader:
    def __init__(self, text: str, start: int, first: int, inline: bool = True):
        self.text, self.first, self.reads_inline = text, first, inline
        self.lines = text[start:].split("\n")
        if not self.lines[-1]:
            self.lines.pop()
        self.at = [start]  # offset of each line, then of the end
        for ln in self.lines:
            self.at.append(self.at[-1] + len(ln) + 1)
        self.at[-1] = len(text)
        self.k = 0
        self.rubrics: list[Rubric] = []
        self.div: Div | None = None
        self.boxes = [_Box()]
        self.leaf: _Leaf | None = None
        self.pending: Block | None = None  # the item opened on this line, until its text is known
        self.end = start  # of the last piece
        self.blank = True  # whether the line before is blank
        self.open_comment: int | None = None
        self.skip = 0  # index of the first line not taken by the block before
        self.run: tuple[int, str, int] = (-1, "", 0)  # line, sign and start of the run that ends it
        self.signs: dict[str, int] = {}  # where a closing sign stands last

    def later(self, sign: str, at: int) -> bool:
        """Whether ``sign`` stands somewhere from the offset ``at`` on."""
        if sign not in self.signs:
            self.signs[sign] = self.text.rfind(sign)
        return self.signs[sign] >= at

    def number(self, k: int) -> int:
        return self.first + k

    def error(self, message: str, k: int | None = None) -> ArticleError:
        return ArticleError(message, self.number(self.k if k is None else k))

    # --- pieces and blocks

    def piece(self, start: int, extra: int = 0, content: int | None = None) -> Source:
        src = Source(self.text, self.end, start, self.boxes[-1].path, extra)
        src.content = start if content is None else content
        return src

    def finish(self, src: Source, end: int) -> None:
        src.end = self.end = end

    def target(self) -> list:
        if self.div is not None:
            return self.div.blocks
        if not self.rubrics:
            self.rubrics.append(Rubric(None, "", 0))
        return self.rubrics[-1].items

    def add(self, kind: str, src: Source | None, **fields) -> Block:
        box = self.boxes[-1]
        b = Block(None, kind, "", depth=box.depth, quote=list(_chain(box.quotes)), _src=src, **fields)
        self.target().append(b)
        box.last = b
        if kind != "item":
            box.list = None
        box.fresh = False
        for x in reversed(self.boxes):
            if x.used:
                break  # and so are those around it
            x.used = True
        return b

    def drop(self, b: Block) -> None:
        """Take back the last block, which turns out to be something else."""
        items = self.target()
        items.pop()
        box = self.boxes[-1]
        box.last, box.fresh = None, False
        before = {id(q) for q in items[-1].quote} if items and isinstance(items[-1], Block) else ()
        used = False  # a quote is used when the block now last stands in it
        for x in reversed(self.boxes):
            used = x.used = used or x.quote is not None and id(x.quote) in before
        if self.div is None and self.rubrics[-1].level == 0 and not self.rubrics[-1].items:
            self.rubrics.pop()

    def seal(self, b: Block, src: Source, k: int) -> None:
        """Note where the block ends without its id, on line ``k``, and its fields as read."""
        line = self.lines[k]
        if b.kind not in OWN_LINE_ID:
            line = line.rstrip(" \t")
        if b.id is not None:
            line = line[: -len(b.id) - 1].rstrip(" \t")
        src.body = max(self.at[k] + len(line), src.content or src.start)
        src.was = (b.state(), b.id, b.quote[:])

    def inline(self, text: str, k: int, end: int, lines: list[str] | None = None, table: bool = False) -> list[Segment]:
        """The inline notation of a text that starts on line ``k`` and ends at the offset ``end``.
        ``lines``: those that were joined to one, in an underlined heading."""
        if not self.reads_inline:
            return []
        try:
            return parse_inline(text, lambda sign: self.later(sign, end))
        except InlineError as e:
            if lines is None:
                k += text.count("\n", 0, e.pos)
            else:
                pos = e.pos
                while pos > len(lines[0]) and len(lines) > 1:
                    pos -= len(lines.pop(0)) + 1
                    k += 1
            kind = "" if isinstance(e, CriticError) else "inline notation: "
            cut = table and e.message.startswith("unclosed")
            raise self.error(f"{kind}{e}" + (r"; in a table, write \|" if cut else ""), k) from e

    def single(self, kind: str, start: int, w: int, j: int, raw: str, bid: str | None = None, **fields) -> Block:
        """A block of the one line being read."""
        self.enter()
        src = self.piece(start, w, self.at[self.k] + j)
        b = self.add(kind, src, **fields)
        b.raw, b.id = raw, bid
        self.finish(src, self.at[self.k + 1])
        self.seal(b, src, self.k)
        if kind == "heading":
            b.segments = self.inline(raw, self.k, src.end)
        return b

    def open(self, kind: str, start: int, w: int, j: int, first: str | None = None, **fields) -> _Leaf:
        """Start a block. ``first``: its first line, when that keeps the blanks before it."""
        src = self.piece(start, w, self.at[self.k] + j)
        if first is not None:
            line = self.lines[self.k]
            src.content = self.at[self.k] + len(line) - len(first) if line.endswith(first) else None
        self.leaf = _Leaf(self.add(kind, src, **fields), src, self.k)
        return self.leaf

    def close_leaf(self) -> None:
        leaf, self.leaf = self.leaf, None
        if leaf is None:
            return
        b, src = leaf.block, leaf.src
        lines = leaf.lines[leaf.skip : leaf.last - leaf.no + 1]
        if not lines:
            if b.kind != "item":  # a task without text is complete as it is
                self.drop(b)
            return
        self.finish(src, self.at[leaf.last + 1] if leaf.stop is None else leaf.stop)
        if b.kind in _PARA:
            lines[-1] = lines[-1].rstrip(" \t")
            if b.kind != "footnote" and leaf.sign is None:
                lines[-1], b.id = _split_id(lines[-1])
                if b.kind == "item" and b.id is None and len(lines) == 1 and (m := _ID_LINE.match(lines[0])):
                    lines[0], b.id = "", m[1]
        b.raw = "\n".join(lines)
        src.closer = leaf.sign or leaf.closer
        self.seal(b, src, leaf.last)
        if b.kind in _PARA:
            b.segments = self.inline(b.raw, leaf.no + leaf.skip, src.end)
        elif b.kind == "table":
            self.check_table(b, leaf.no)

    def check_table(self, b: Block, k: int) -> None:
        """Malformed notation in the cells. The text of a table is not read into segments."""
        if "{" not in b.raw:
            return
        for n, row in enumerate(b.raw.split("\n")):
            if "{" not in row:
                continue
            line = self.lines[k + n].rstrip(" \t")
            at = self.at[k + n] + len(line) - len(row)
            cells = table_cells(row)
            for c, (cell, offset) in enumerate(cells):
                if "{" in cell:
                    self.inline(cell_text(cell), k + n, at + offset + len(cell), table=c < len(cells) - 1)

    # --- containers

    def enter(self, n: int | None = None) -> None:
        """End the block being read, and the containers beyond the first ``n``."""
        self.close_leaf()
        while n is not None and len(self.boxes) > n:
            box = self.boxes[-1]
            if box.quote is not None and box.quote.kind is not None and not box.used:
                self.add("para", None)
            self.boxes.pop()
            if box.quote is not None and not box.used:
                self.boxes[-1].last = None  # a quote without block is blank space

    def match(self, ln: str, boxes: list[_Box] | None = None) -> tuple[int, int, int, bool]:
        """How many open containers the line goes on in, and where its own text starts."""
        i = col = 0
        part = False
        n = 1
        w, j = _blanks(ln, 0, 0)
        text = w  # column of the first character that is not blank
        for box in (boxes or self.boxes)[1:]:
            w = text - col
            if box.quote is not None:
                if w > 3 or j >= len(ln) or ln[j] != ">":
                    break
                i, col, part = _take(ln, j + 1, text + 1, 1)
                w, j = _blanks(ln, i, col)
                text = col + w
            elif j >= len(ln):
                if box.fresh:
                    break  # an item without text ends at a blank line
                i, col, part = _take(ln, i, col, box.width)
            elif w >= box.width:
                i, col, part = _take(ln, i, col, box.width)
            else:
                break
            n += 1
        return n, i, col, part

    # --- lines

    def is_rule(self, ln: str, j: int) -> bool:
        """Whether the line is a rule from ``j`` on. Where the run of its sign starts is kept, for the
        many markers that one line may hold."""
        c = ln[j]
        if self.run[:2] != (self.k, c):
            self.run = self.k, c, len(ln.rstrip(c + " \t"))
        return j >= self.run[2] and ln.count(c, j) >= 3

    def read(self) -> list[Rubric]:
        for k, ln in enumerate(self.lines):
            if k >= self.skip:
                self.k = k
                self.line(ln)
        self.enter(1)
        if self.div is not None:
            raise ArticleError("div not closed by ':::'", self.div._src.line)
        return self.rubrics

    def hidden(self, leaf: _Leaf, ln: str) -> None:
        """A line within a comment, whatever it holds."""
        _, i, col, part = self.match(ln)
        rest = _rest(ln, i, col, part)
        text = rest if leaf.block.kind == "comment" else _soft(rest.lstrip(" \t"))
        leaf.lines.append(text)
        if rest.strip(" \t"):
            leaf.last = self.k
        at = text.find(leaf.sign)
        if leaf.block.kind == "comment" and at >= 0:
            at += len(leaf.sign)
            leaf.sign = self.open_comment = None
            self.blank = False
            self.end_comment(leaf, ln, text, at)
        elif leaf.block.kind != "comment":
            self.comments(leaf, text)
            self.blank = False

    def end_comment(self, leaf: _Leaf, ln: str, text: str, at: int) -> None:
        """A block comment ends at ``at`` of ``text``, the last line of ``leaf``: other comments right
        after it belong to it, what follows them is a new paragraph."""
        x, sign = _after_comments(text, at)
        if sign:
            leaf.sign, self.open_comment = sign, self.number(self.k)
            return
        if x == len(text.rstrip(" \t")):
            self.close_leaf()
            return
        first = len(ln) - len(text) + x  # of the paragraph, in the line
        leaf.lines[-1] = text[:x].rstrip(" \t")
        leaf.stop = self.at[self.k] + len(ln[:first].rstrip(" \t"))
        self.close_leaf()
        self.append(self.open("para", self.at[self.k] + first, 0, first), ln, first, 0, False, first)

    def comments(self, leaf: _Leaf, text: str) -> None:
        """Note whether the paragraph is within a comment after ``text``, its last line."""
        state = leaf.comments
        if state is None:
            if "%%" not in text and "<!--" not in text:
                return
            state = leaf.comments = CommentState()
            for ln in leaf.lines[leaf.skip : -1]:
                state.feed(ln)
        size, had = state.size, leaf.sign
        leaf.sign = state.feed(text)
        if leaf.sign is None:
            self.open_comment = None
        elif not had or state.at >= size:  # it opens on this line
            self.open_comment = self.number(self.k)

    def comment_from_here(self, text: str) -> None:
        """After a heading, table row or callout title: a comment it opens and nothing closes takes
        the lines that follow."""
        if "%%" not in text and "<!--" not in text:
            return
        op = open_comment(text)
        k = self.k + 1
        if op is None or self.later(op[1], self.at[k]):
            return
        self.open_comment = self.number(self.k)
        if k < len(self.lines):
            self.enter()
            src = self.piece(self.at[k])
            self.leaf = _Leaf(self.add("comment", src), src, k)
            self.leaf.sign, self.leaf.last = op[1], k - 1

    def line(self, ln: str) -> None:
        leaf = self.leaf
        if leaf is not None and leaf.sign:
            self.hidden(leaf, ln)
            return
        if len(self.boxes) == 1:
            if ln and ln[0] not in _NOT_PLAIN and (leaf is None or leaf.block.kind == "para"):  # most lines
                if leaf is None:
                    leaf = self.open("para", self.at[self.k], 0, 0)
                self.append(leaf, ln, 0, 0, False, 0)
                self.blank = False
                return
            n = 1
            i = col = 0
            part = False
        else:
            n, i, col, part = self.match(ln)
        whole = n == len(self.boxes)
        w, j = _blanks(ln, i, col)
        if leaf is not None and whole and leaf.block.kind in ("code", "math", "html"):
            if self.verbatim(leaf, ln, i, col, part, w, j):
                self.blank = j >= len(ln)
                return
            leaf = self.leaf
        if j >= len(ln):
            if leaf is not None and leaf.block.kind == "footnote" and whole:
                leaf.lines.append("")
            elif leaf is not None:
                self.close_leaf()
            if not whole:
                self.enter(n)
            self.blank = True
            return
        self.blank = bool(self.text_line(ln, n, i, col, part, w, j, whole))

    def verbatim(self, leaf: _Leaf, ln: str, i: int, col: int, part: bool, w: int, j: int) -> bool:
        """A line of code, a formula or HTML; False when the block ended before it."""
        kind, blank = leaf.block.kind, j >= len(ln)
        rest = _rest(ln, i, col, part)
        if kind == "code" and not leaf.fence:
            if not blank and w < 4:
                self.close_leaf()
                return False
        elif kind == "html" and leaf.end is None:
            if blank or (w < 4 and _ID_LINE.match(ln, j)):
                self.close_leaf()
                return False
        elif leaf.indent:
            rest = _rest(ln, *_take(ln, i, col, leaf.indent))
        leaf.lines.append(rest)
        if not blank:
            leaf.last = self.k
        if kind == "code" and leaf.fence:
            m = _FENCE.match(ln, j) if w < 4 else None
            done = bool(m) and m[1][0] == leaf.fence[0] and len(m[1]) >= len(leaf.fence) and not m[2].strip(" \t")
        elif kind == "math":
            done = "$$" in rest
        else:
            done = leaf.end is not None and bool(leaf.end.search(rest))
        if done:
            leaf.closer = None
            self.close_leaf()
        return True

    def id_line(self, bid: str, n: int, whole: bool) -> bool:
        """A line ``^id``: whether it names the table, code, quote… before it."""
        if not whole and self.boxes[n].quote is not None:
            self.enter(n)
        elif whole and self.leaf is not None and self.leaf.block.kind == "table":
            self.close_leaf()
        elif self.leaf is not None:
            return False
        named = self.boxes[n - 1].last
        if named is None or named.id is not None or (isinstance(named, Block) and named.kind not in OWN_LINE_ID):
            return False
        self.enter(n)
        end = self.at[self.k + 1]
        named.id = bid
        if isinstance(named, Quote):
            named._end = self.piece(self.at[self.k])
            named._end.was = (bid,)
            self.finish(named._end, end)
        else:
            self.finish(named._src, end)
            named._src.was = (named.state(), bid, named.quote[:])
        return True

    def div_line(self, ln: str) -> bool:
        """A line starting ``:::`` at the left margin: whether it opens or closes a div."""
        t, k = ln.rstrip(" \t"), self.k
        if t == _FENCE_DIV and self.div is not None:
            self.enter(1)
            self.div._end = self.piece(self.at[k])
            self.finish(self.div._end, self.at[k + 1])
            self.div = None
            self.boxes = [_Box()]
            return True
        if not _DIV_START.match(t):
            return False
        self.enter(1)
        if self.div is not None:
            raise self.error(f"nested div (div opened at line {self.div._src.line} not closed)")
        m = _DIV_OPEN.match(t)
        if m is None:
            raise self.error(f"malformed div line {t!r}")
        attrs: dict[str, Union[str, bool]] = {"added": True} if m["added"] else {}
        rest, pos = m["rest"], 0
        while pos < len(rest):
            am = _DIV_ATTR.match(rest, pos)
            if am is None:
                raise self.error(f"malformed div attributes {rest[pos:].strip()!r}")
            if am[1]:
                attrs[am[1]] = re.sub(r"\\(.)", r"\1", am[2])
            elif am[3]:
                attrs[am[3]] = am[4]
            else:
                attrs[am[5]] = True
            pos = am.end()
        div = Div(m["kind"], m["id"], attrs, [], self.piece(self.at[k]))
        div._src.was = div.state()
        self.finish(div._src, self.at[k + 1])
        self.target().append(div)
        self.div = div
        self.boxes = [_Box()]
        return True

    def append(self, leaf: _Leaf, ln: str, i: int, col: int, part: bool, j: int) -> None:
        """Add a line of text, which starts at ``j``, to a paragraph, item or footnote."""
        text = _soft(ln[j:])
        if len(leaf.lines) == leaf.skip:
            leaf.at = self.at[self.k] + j
        leaf.lines.append(text)
        leaf.last = self.k
        leaf.header = _rest(ln, i, col, part) if i < j else ln[j:]
        self.comments(leaf, text)

    def item(self, marker: str, start: int, w: int, j: int, i: int, width: int) -> None:
        """Open a list item; its text, if any, starts at ``i`` of the line."""
        box = self.boxes[-1]
        sign, number = marker[-1], None
        if len(marker) > 1:
            number = box.list[1] if box.list and box.list[0] == sign else int(marker[:-1])
        src = self.piece(start, w, self.at[self.k] + j)
        src.text_at, src.width = self.at[self.k] + i, width
        self.pending = self.add("item", src, marker=marker, number=number)
        box.list = (sign, (number or 0) + 1)
        self.boxes.append(_Box(box, item=self.pending, width=width))

    def end_item(self, end: int) -> None:
        """The item opened on this line has no text of its own: what follows it, at ``end``, is a block in it."""
        b, self.pending = self.pending, None
        if b is not None:
            self.empty_item(b, end)
            self.boxes[-1].fresh = False

    def empty_item(self, b: Block, end: int) -> None:
        src = b._src
        self.finish(src, end)
        src.body = src.content + len(b.marker) if b.task is None else None
        src.was = (b.state(), None, b.quote[:])

    def heading(self, level: int, text: str, start: int, w: int, j: int) -> None:
        raw, bid = _heading_text(text)
        if not self.rubric(level, [raw], bid, start, w, self.at[self.k] + j, self.k):
            self.single("heading", start, w, j, raw, bid, level=level)
        self.comment_from_here(raw)

    def rubric(self, level: int, lines: list[str], bid: str | None, start: int, w: int, content: int, k: int) -> bool:
        """Open a rubric when a heading of this level does so here; it starts on line ``k``."""
        if len(self.boxes) > 1 or level not in (2, 3):
            return False
        whole = " ".join(lines)
        title, m = _split_attribute(whole)
        if self.div is not None:
            if m:
                raise self.error("heading inside a div (div not closed)", k)
            return False
        self.enter()
        src = self.piece(start, w, content)
        r = Rubric(None, title, level, id=bid, _src=src)
        if m:
            r.key, r.classes = m["key"], [c[1:] for c in m["classes"].split()]
        src.was = r.state()
        self.finish(src, self.at[self.k + 1])
        if "{" in title:
            self.inline(title, k, src.end, lines)
        self.rubrics.append(r)
        self.boxes = [_Box()]
        return True

    def take_back(self, para: _Leaf) -> tuple[int, int, int]:
        """The text of ``para`` turns out to be another block: ``(start, extra, content)`` for its piece.
        An item keeps its marker as a piece of its own."""
        self.leaf = None
        b, src = para.block, para.src
        if b.kind == "item":
            self.empty_item(b, para.at)
            return para.at, 0, para.at
        self.drop(b)
        return src.start, src.extra, src.content

    def setext(self, para: _Leaf, level: int) -> None:
        """An underline: the paragraph above it is a heading, its lines joined by a blank."""
        lines = [ln.rstrip(" \t") for ln in para.lines[para.skip :]]
        lines[-1], bid = _split_id(lines[-1])
        k = para.no + para.skip
        start, w, content = self.take_back(para)
        if not self.rubric(level, lines, bid, start, w, content, k):
            src = self.piece(start, w, content)
            b = self.add("heading", src, level=level)
            b.raw, b.id = " ".join(lines), bid
            self.finish(src, self.at[self.k + 1])
            src.was = (b.state(), b.id, b.quote[:])
            b.segments = self.inline(b.raw, k, src.end, lines)

    def link_definition(self, ln: str, j: int, start: int, w: int, boxes: list[_Box], begin: Callable[[], None]) -> bool:
        """A link definition at ``j`` of the line, over up to three lines: whether there is one."""
        if not _LABEL.match(ln, j):
            return False
        lines = [ln[j:].strip(" \t")]
        m = _LINKDEF.match(lines[0])
        after = self.lines[self.k + 1 : self.k + 3]
        if m and not any(c in after[0] for c in "\"'(") if after else True:
            after = []  # no title follows
        for nxt in after:
            n, i, _, _ = self.match(nxt, boxes)
            text = nxt[i:].strip(" \t")
            if n != len(boxes) or not text or not _goes_on(text):
                break
            lines.append(text)
        if len(lines) > 1:
            while lines and not (m := _LINKDEF.match("\n".join(lines))):
                lines.pop()
        if not m or not m[1].strip():
            return False
        begin()
        self.enter()
        src = self.piece(start, w, self.at[self.k] + j)
        b = self.add("linkdef", src, label=m[1])
        b.raw = "\n".join(lines)
        last = self.k + len(lines) - 1
        self.finish(src, self.at[last + 1])
        self.seal(b, src, last)
        self.skip = last + 1
        return True

    def table_under(self, para: _Leaf, row: str) -> None:
        """A delimiter row: the last line of the paragraph above it heads a table."""
        k = self.k - 1
        if len(para.lines) - para.skip == 1:
            start, w, content = self.take_back(para)
            content -= len(para.header) - len(para.header.lstrip(" \t"))
        else:
            para.lines.pop()
            para.last -= 1
            self.close_leaf()
            start, w = self.at[k], 0
            content = start + self.lines[k].rfind(para.header.rstrip(" \t"))
        src = self.piece(start, w, content)
        self.leaf = leaf = _Leaf(self.add("table", src), src, k)
        leaf.lines, leaf.last, leaf.gfm = [para.header.rstrip(" \t"), row], self.k, True

    def text_line(self, ln: str, n: int, i: int, col: int, part: bool, w: int, j: int, whole: bool) -> bool | None:
        """A line that is not blank, outside code, formulas, HTML and comments. ``n`` containers go on;
        ``i`` is where its own text starts, after ``w`` columns of blanks its first character at ``j``.
        True when it only opens a quote, without anything in it."""
        leaf, at = self.leaf, self.at[self.k]
        if leaf is not None and leaf.block.kind == "footnote" and leaf.lines[-1] == "" and len(leaf.lines) > 1:
            if whole and w >= 4:
                self.append(leaf, ln, i, col, part, j)
                return
            self.close_leaf()
        if n == 1 and not w and ln.startswith(_FENCE_DIV) and self.div_line(ln):
            return
        if w < 4 and ln[j] == "^" and (m := _ID_LINE.match(ln, j)) and self.id_line(m[1], n, whole):
            return
        leaf = self.leaf
        # the text or table that this line may go on with
        para = leaf if leaf is not None and leaf.block.kind in _PARA else None
        table = leaf if leaf is not None and whole and leaf.block.kind == "table" else None
        interrupt = para is not None and whole  # what may not interrupt a paragraph is then text
        # what an underline or a delimiter row under it makes a heading or a table
        headed = interrupt and para.block.kind != "footnote" and not para.empty
        start = at  # of the next piece of this line
        entered = False  # whether this line opened a container

        def begin() -> None:
            """The line opens a block here: end what it does not go on with."""
            if not entered:
                self.enter(n)
            self.end_item(start)

        while True:
            if w >= 4:
                if para is None and table is None and (self.blank or entered) and self.pending is None \
                        and not any(b.item for b in (self.boxes if entered else self.boxes[:n])):
                    begin()
                    leaf = self.open("code", start, 0, j, _rest(ln, i, col, part))
                    leaf.lines.append(_rest(ln, i, col, part))
                    return
                break
            c = ln[j]
            if c not in _OPENERS:
                break
            m = None
            deep = (len(self.boxes) if entered else n) > MAX_DEPTH
            if c == ">" and not deep:
                begin()
                q = Quote(line=self.number(self.k))
                box = self.boxes[-1]
                box.last, box.list, box.fresh = q, None, False
                src = q._src = self.piece(start, w, at + j)
                self.boxes.append(_Box(box, quote=q, extra=w))
                i, col, part = _take(ln, j + 1, col + w + 1, 1)
                w, j = _blanks(ln, i, col)
                para, table, interrupt, headed, entered = None, None, False, False, True
                if j >= len(ln):
                    return True
                if w < 4 and ln[j] == "[" and (m := _CALLOUT.match(ln.rstrip(" \t"), j)):
                    q.kind, q.fold, q.title = m[1], m[2] or None, (m[3] or "").strip(" \t")
                    src.was = q.state()
                    self.finish(src, self.at[self.k + 1])
                    self.comment_from_here(q.title)
                    return
                continue
            rule = c in "-_*" and self.is_rule(ln, j)
            if (c in "-*+" or c.isdigit()) and not deep and not rule and not (headed and c == "-" and _SETEXT.match(ln, j)):
                m = _ITEM.match(ln, j)
            if m:
                after = col + w + len(m[1])
                sp, x = _blanks(ln, m.end(), after)
                empty = x >= len(ln)
                if not (interrupt and (empty or (c.isdigit() and int(m[1][:-1]) != 1))):
                    begin()
                    pad = 1 if empty or sp >= 5 else sp
                    i, col, part = _take(ln, m.end(), after, pad)
                    self.item(m[1], start, w, j, i, w + len(m[1]) + pad)
                    para, table, interrupt, headed, entered = None, None, False, False, True
                    if tm := _TASK.match(ln, i):
                        self.pending.task = tm[1]
                        i = j = tm.end()
                        w = 0
                        if j < len(ln):
                            break
                        b, self.pending, self.boxes[-1].fresh = self.pending, None, False
                        self.empty_item(b, self.at[self.k + 1])
                        self.leaf = leaf = _Leaf(b, b._src, self.k)  # its text may stand on the next line
                        leaf.lines, leaf.skip = [""], 1
                        return
                    if empty:
                        self.empty_item(self.pending, self.at[self.k + 1])
                        self.pending = None
                        return
                    w, j = _blanks(ln, i, col)
                    start = at + i
                    continue
                break
            t = ln[j:].rstrip(" \t")
            if c == "#" and (m := _ATX.match(ln, j)):
                begin()
                self.heading(len(m[1]), ln[m.end() :], start, w, j)
                return
            if c in "`~" and (m := _FENCE.match(ln, j)) and not (c == "`" and "`" in m[2]):
                begin()
                leaf = self.open("code", start, w, j, info=m[2].strip(" \t") or None)
                leaf.src.info = leaf.block.info
                leaf.fence, leaf.closer, leaf.indent = m[1], m[1], w
                leaf.lines.append(ln[j:])
                return
            if c in "=-" and headed and _SETEXT.match(t):
                self.setext(para, 1 if c == "=" else 2)
                return
            if rule:
                begin()
                self.single("rule", start, w, j, t)
                return
            if c in "%<" and comment_close(ln, j):
                x, sign = _after_comments(t)
                if self.pending is not None and not sign and x < len(t):
                    break  # text of the item
                begin()
                text = _rest(ln, i, col, part)
                leaf = self.open("comment", start, w, j, text)
                leaf.lines.append(text)
                self.end_comment(leaf, ln, text, len(text) - len(ln) + j)
                return
            if c == "<":
                end, closer, found = None, None, False
                for rx, end, closer in _HTML:
                    if m := rx.match(ln, j):
                        found = True
                        if end is not None and closer is None:
                            closer = f"</{m[1]}>"
                        break
                if not found:
                    end = closer = None
                    found = para is None and _HTML_ANY.match(ln, j) is not None
                if found:
                    begin()
                    leaf = self.open("html", start, w, j, _rest(ln, i, col, part))
                    leaf.end, leaf.closer = end, closer
                    leaf.lines.append(_rest(ln, i, col, part))
                    if end is not None and end.search(ln, j + 1):
                        leaf.closer = None
                        self.close_leaf()
                    return
                break
            if c == "$" and t.startswith("$$"):
                close = t.find("$$", 2)
                if close == len(t) - 2 or (close < 0 and self.later("$$", self.at[self.k + 1])):
                    begin()
                    leaf = self.open("math", start, w, j)
                    leaf.lines.append(ln[j:])
                    leaf.indent, leaf.closer = w, "$$"
                    if close > 0:
                        leaf.closer = None
                        self.close_leaf()
                    return
                break
            if c == "|" and self.pending is None and table is None:
                if headed and _is_delimiter(t, para.header):
                    break
                begin()
                leaf = self.open("table", start, w, j, _rest(ln, i, col, part))
                leaf.lines.append(_rest(ln, i, col, part).rstrip(" \t"))
                self.comment_from_here(t)
                return
            if c == "!" and self.pending is None:
                raw, bid = _split_id(t)
                kind = "figure" if _FIGURE.match(raw) else "embed" if _EMBED.match(t) else None
                if kind:
                    begin()
                    self.single(kind, start, w, j, raw, bid)
                    return
            if c == "[" and (m := _FOOTNOTE.match(ln, j)):
                begin()
                leaf = self.open("footnote", start, w, j, label=m[1])
                self.append(leaf, ln, m.end(), 0, False, m.end())
                return
            if c == "[" and para is None and self.link_definition(
                    ln, j, start, w, self.boxes if entered else self.boxes[:n], begin):
                return
            if c == ":" and _DIV_START.match(ln, j):
                box = self.boxes[-1 if entered else n - 1]
                if box.quote is not None or box.item is not None:
                    raise self.error("div inside a " + ("list item" if box.item else "quote or callout"))
            break

        # a line of text
        if para is not None:
            if headed and ln[j] in "|:-" and _is_delimiter(ln[j:], para.header):
                self.table_under(para, _rest(ln, i, col, part).rstrip(" \t"))
            else:
                self.append(para, ln, i, col, part, j)
            return
        if table is not None:
            row = _rest(ln, i, col, part).rstrip(" \t")
            if len(table.lines) == 1 and _is_delimiter(row, table.lines[0]):
                table.gfm = True
            if table.gfm or (ln[j] == "|" and w < 4):
                table.lines.append(row)
                table.last = self.k
                self.comment_from_here(row)
                return
        if not entered:
            self.enter(n)
        box = self.boxes[-1]
        if box.fresh:  # the text of an item, on the line of its marker or on the next
            b, self.pending, box.fresh = box.item, None, False
            self.leaf = leaf = _Leaf(b, b._src, self.k if entered else self.k - 1)
            if not entered:
                leaf.lines, leaf.skip = [""], 1
        else:
            leaf = self.open("para", start, w, j)
        self.append(leaf, ln, i, col, part, j)


def read_body(text: str, start: int = 0, inline: bool = True) -> tuple[list[Rubric], int | None, int]:
    """Read ``text`` from the offset ``start``, the beginning of a line: the rubrics, the line of a
    comment that is never closed, and the offset where the last piece ends. ``inline=False`` reads the
    blocks only, without their inline notation and its errors."""
    reader = _Reader(text, start, text.count("\n", 0, start) + 1, inline)
    collecting = gc.isenabled()
    gc.disable()  # nothing read becomes garbage, and looking for it takes half the time of a long text
    try:
        return reader.read(), reader.open_comment, reader.end
    finally:
        if collecting:
            gc.enable()
