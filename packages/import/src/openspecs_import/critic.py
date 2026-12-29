# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""CriticMarkup « à relire » marks, as the Track Changes plugin for Obsidian (2.4.0) writes them
(OpenSpecs 1.0, section 8; shared cases: ``conformance/critic``)::

    {++ins++}  {--del--}  {~~old~>new~~}  {>>comment<<}  {==highlight==}  {=+AI text+=}

with an optional metadata prefix between ``{`` and the sigil, e.g.
``{author="A. Author" date="2026-12-15"++added++}``: ``key="value"`` pairs, keys kept as written (look them
up in lower case), blanks allowed before a pair and before the sigil; a value holds no ``"``, ``{``, ``}`` or
newline. OpenSpecs writes lower case, one blank between pairs, none before the sigil. Of a key given twice
the first counts.

A mark ends at the first closing sign of its kind, also on a later line or in a later paragraph; a mark
inside it is part of its text. A comment behind another mark, with only blanks between them on the line, is
that mark's rationale. A backslash escapes the next character. Marks in code spans, code blocks and comments
are text; a mark may hold a code span or a code block, and a closing sign in that does not close it. A comment
protects nothing: a sign in it closes the mark that holds it.

``MarkScanner`` reads the marks of one block (``inline`` uses it); the functions below it work on a text as a
whole, blocks included. Offsets are Python offsets (code points). Time grows linearly with the text.
"""
from __future__ import annotations

import re
from bisect import bisect_right
from dataclasses import dataclass, replace
from typing import Callable, Literal

from .scan import TICKS, CodeSpans, comment_close, comment_end

__all__ = [
    "KINDS", "OPEN_SIGIL", "CLOSE_SIGIL", "MID", "Mark", "MarkScanner", "scan_opener",
    "find_marks", "count_marks", "broken_marks", "has_opener",
    "resolve", "resolve_counting", "resolve_body", "split_front", "review_label",
]

KINDS = ("ins", "del", "sub", "comment", "hl", "ai")

OPEN_SIGIL = {"ins": "++", "del": "--", "sub": "~~", "comment": ">>", "hl": "==", "ai": "=+"}
CLOSE_SIGIL = {"ins": "++", "del": "--", "sub": "~~", "comment": "<<", "hl": "==", "ai": "+="}
MID = "~>"
_KIND_OF_OPEN = {v: k for k, v in OPEN_SIGIL.items()}

_PAIR = re.compile(r'[ \t]*([A-Za-z][A-Za-z0-9_-]*)="([^"{}\n]*)"')
_BLANKS = re.compile(r"[ \t]*")
_OPENING = re.compile(r'\{(?:[ \t]*[A-Za-z][A-Za-z0-9_-]*="|\+\+|--|~~|>>|==|=\+)')
# where the walk over a text stops, and where that within a mark does
_STOP = re.compile(r"[\\`%<{]")
_IN_MARK = {k: re.compile(r"[\\`]|" + re.escape(v + "}") + (r"|~>" if k == "sub" else "")) for k, v in CLOSE_SIGIL.items()}

_MAY_HIDE = re.compile(r"```|~~~|%%|<!--|^(?:> ?)*(?: {4}| {0,3}\t)", re.M)

# what follows the marks of a line that is left without text: nothing, or a block id
_NO_TEXT = re.compile(r"[ \t]*(?:\^[A-Za-z0-9-]+)?[ \t]*")
# how what stands before them ends: quote signs, a marker, a task box, a heading, a comment
_BEFORE = re.compile(r"(?:^|[->*+.)\]#%])[ \t]*$")
_ID_LINE = re.compile(r"[ \t>]*\^[A-Za-z0-9-]+[ \t]*")
_HAS_ID = re.compile(r"(?:^|[ \t])\^[A-Za-z0-9-]+[ \t]*$")
_HARD_BREAK = re.compile(r"(?<!\\)(?:\\\\)*(\\)$")
_OPEN = frozenset({"para", "item", "footnote"})  # blocks that go on with a line of text
_GOES_ON = _OPEN | {"table"}  # those that may take a block below for their own
_MAY_JOIN = frozenset({"para", "table", "html", "linkdef", "code", "rule"})
_DIV_LINE = re.compile(r"^([ \t>]*):::(?:(?:variant|optional)#.*|[ \t]*)$")


@dataclass(frozen=True)
class Mark:
    kind: str
    prefix: str
    meta: dict[str, str]  # keys as written
    start: int
    end: int  # after the closing "}"
    open_end: int  # after the opening sigil
    part_end: int  # first part [open_end, part_end); for a substitution the old text
    mid_end: int  # substitution only: new text [mid_end, close_start)
    close_start: int
    rationale: "Mark | None" = None

    def get(self, key: str) -> str | None:
        """The metadata value of a key given in lower case."""
        return next((v for k, v in self.meta.items() if k.lower() == key), None)


def scan_opener(s: str, i: int) -> tuple[str, str, dict[str, str], int] | None:
    """Opener at ``i`` (which must hold ``{``): ``(kind, prefix, meta, end)`` or None."""
    if s[i : i + 1] != "{":
        return None
    j = i + 1
    meta: dict[str, str] = {}
    while m := _PAIR.match(s, j):
        meta.setdefault(m[1], m[2])
        j = m.end()
    if j > i + 1:
        j = _BLANKS.match(s, j).end()
    kind = _KIND_OF_OPEN.get(s[j : j + 2])
    return (kind, s[i + 1 : j], meta, j + 2) if kind else None


class MarkScanner:
    """The marks of one text, asked for from left to right: a closing sign that was not found from one
    opener on is not looked for again from the next. ``blocks``: where the code blocks of the text stand."""

    def __init__(self, s: str, code: CodeSpans | None = None, blocks: list[tuple[int, int]] = []):
        self.s = s
        self.code = code or CodeSpans(s)
        self.blocks = blocks
        self.missing: set[str] = set()  # kinds whose closing sign does not follow any more
        self.no_mid = -1  # a substitution that opens before this offset ends there, without "~>"

    def opener(self, i: int) -> tuple[str, str, dict[str, str], int] | None:
        return scan_opener(self.s, i)

    def scan(self, i: int) -> tuple[Mark | None, str | None]:
        """The mark at ``i``: ``(mark, None)``, ``(None, reason)`` or ``(None, None)`` when ``i`` holds
        no opener."""
        s = self.s
        op = scan_opener(s, i)
        if op is None:
            return None, None
        kind, prefix, meta, k = op
        open_end, mid = k, -1
        if kind == "sub" and k <= self.no_mid:
            return None, "a substitution needs '~>'"
        while kind not in self.missing and (m := _IN_MARK[kind].search(s, k)):
            k = m.start()
            block = bisect_right(self.blocks, (k, len(s))) - 1
            if block >= 0 and k < self.blocks[block][1]:
                k = self.blocks[block][1]
            elif s[k] == "\\":
                k += 2
            elif s[k] == "`":
                k = max(self.code.end(k), TICKS.match(s, k).end())
            elif m[0] == MID:
                mid = k if mid < 0 else mid
                k += 2 if mid == k else 1
            elif kind == "sub" and mid < 0:
                self.no_mid = k
                return None, "a substitution needs '~>'"
            else:
                return Mark(kind, prefix, meta, start=i, end=k + 3, open_end=open_end, part_end=k if mid < 0 else mid,
                            mid_end=k if mid < 0 else mid + 2, close_start=k), None
        self.missing.add(kind)
        return None, f"no closing '{CLOSE_SIGIL[kind]}}}'"


# --- a text as a whole


def _hidden(text: str) -> list[tuple[int, int, str]]:
    """``(start, end, kind)`` of the code blocks and comments of a text: what stands there is no mark."""
    if not _MAY_HIDE.search(text):
        return []
    from .blocks import ArticleError, Div, read_body  # it reads inline text, and so this module
    flat = text.replace("\r\n", "\n")
    try:
        rubrics, _, _ = read_body(flat, inline=False)
    except ArticleError:
        return []  # a malformed variant: the article is refused anyway
    out = []
    for r in rubrics:
        for it in r.items:
            for b in it.blocks if isinstance(it, Div) else [it]:
                if b.kind in ("code", "comment") and b._src is not None:
                    out.append((b._src.start, b._src.end, b.kind))
    if len(flat) == len(text):
        return out
    ends = [m.start() - n for n, m in enumerate(re.finditer("\r\n", text))]  # in ``flat``, those written with "\r"
    return [(a + bisect_right(ends, a - 1), b + bisect_right(ends, b - 1), kind) for a, b, kind in out]


def _openers(text: str, hidden: list[tuple[int, int, str]], code: CodeSpans, visit: Callable[[int], int]) -> None:
    """Walk the openers of a text that are not in code or a comment; ``visit`` returns where to go on."""
    h = i = 0
    while m := _STOP.search(text, i):
        i = m.start()
        while h < len(hidden) and hidden[h][1] <= i:
            h += 1
        if h < len(hidden) and hidden[h][0] <= i:
            i = hidden[h][1]
        elif text[i] == "\\":
            i += 2
        elif text[i] == "`":
            i = max(code.end(i), TICKS.match(text, i).end())
        elif sign := comment_close(text, i):
            end = comment_end(text, i, sign)
            i = len(text) if end < 0 else end
        elif text[i] == "{" and scan_opener(text, i):
            i = visit(i)
        else:
            i += 1


def _scan(text: str) -> tuple[list[Mark], list[tuple[int, str]]]:
    """The marks of a text, and its broken openers with the reason."""
    marks: list[Mark] = []
    broken: list[tuple[int, str]] = []
    if not _OPENING.search(text):  # most texts
        return marks, broken
    hidden, code = _hidden(text), CodeSpans(text, paragraphs=True)
    scanner = MarkScanner(text, code, [(a, b) for a, b, kind in hidden if kind == "code"])

    def visit(i: int) -> int:
        mark, why = scanner.scan(i)
        if mark is None:
            broken.append((i, why))
            return i + 1
        if mark.kind != "comment":
            k = _BLANKS.match(text, mark.end).end()
            if (op := scan_opener(text, k)) and op[0] == "comment" and (reason := scanner.scan(k)[0]):
                marks.append(replace(mark, rationale=reason))
                return reason.end
        marks.append(mark)
        return mark.end

    _openers(text, hidden, code, visit)
    return marks, broken


def find_marks(text: str) -> list[Mark]:
    """Marks of a text, in order. A mark followed by a comment, with only blanks between them on the
    line, gets it as ``rationale`` (the comment is then not listed on its own)."""
    return _scan(text)[0]


def count_marks(text: str) -> int:
    """Number of marks to review (a rationale comment counts with its suggestion)."""
    return len(find_marks(text))


def broken_marks(text: str) -> list[tuple[int, str]]:
    """``(offset, reason)`` of the openers that do not form a mark, outside the marks of the text
    (``{#key}``, ``{choice#…}`` and the other constructs are not openers)."""
    return _scan(text)[1]


def has_opener(text: str) -> bool:
    """Whether a text holds a mark to review or a broken one."""
    found = []

    def visit(i: int) -> int:
        found.append(i)
        return len(text)

    if _OPENING.search(text):  # few texts
        _openers(text, _hidden(text), CodeSpans(text, paragraphs=True), visit)
    return bool(found)


def review_label(n: int) -> str:
    """``"1 mark to review"`` / ``"N marks to review"``."""
    return f"{n} mark to review" if n == 1 else f"{n} marks to review"


def split_front(text: str) -> tuple[str, str]:
    """``(head, body)`` with ``head + body == text``: head is the BOM and front matter
    (through its closing ``---`` line), body the rest. No front matter, also when what stands between
    two such lines is no mapping: head is the BOM or empty and body the whole text."""
    from .article import ArticleError, split_article  # it reads the blocks, and so this module
    head = len(text) - len(text.removeprefix("\ufeff"))
    lines = text.split("\n")
    if lines[0].lstrip("\ufeff").rstrip() == "---":
        for i in range(1, len(lines)):
            if lines[i].rstrip() == "---":
                front = "\n".join(lines[: i + 1])
                try:
                    if split_article(front.replace("\r", ""))[0] is not None:
                        head = min(len(text), len(front) + 1)
                except ArticleError:  # front matter that is not well formed
                    head = min(len(text), len(front) + 1)
                break
    return text[:head], text[head:]


def resolve(text: str, mode: Literal["accept", "reject"], author: str | None = None) -> str:
    """Resolve every mark. accept keeps insertions, AI text and the new side, drops deletions;
    reject is the reverse. Comments are dropped and highlights unwrapped in both modes. Then the blocks in
    which a line is left without text are looked at (``_tidy``): the line goes, and with the last text of a
    block the block itself, its id included. With ``author``, only the marks whose ``author`` metadata
    equals it are resolved (a rationale follows its mark); the others stay byte-identical. Line ends stay
    as they are."""
    return resolve_counting(text, mode, author)[0]


def _kept(text: str, m: Mark, accept: bool) -> str:
    """What stays of a mark."""
    first = text[m.open_end : m.part_end]
    if m.kind in ("ins", "ai"):
        return first if accept else ""
    if m.kind == "del":
        return "" if accept else first
    if m.kind == "sub":
        return text[m.mid_end : m.close_start] if accept else first
    return first if m.kind == "hl" else ""


def resolve_counting(text: str, mode: Literal["accept", "reject"],
                     author: str | None = None) -> tuple[str, int]:
    """``resolve`` and the number of marks resolved (a rationale counts with its mark)."""
    marks = [m for m in find_marks(text) if author is None or m.get("author") == author]
    if not marks:
        return text, 0
    parts: list[str] = []
    touched: dict[int, int] = {}  # line of the result where a mark stood -> column of the first
    line = col = last = 0
    for m in marks:
        for part in (text[last : m.start], _kept(text, m, mode == "accept")):
            parts.append(part)
            if n := part.count("\n"):
                line, col = line + n, len(part) - part.rfind("\n") - 1
            else:
                col += len(part)
            touched.setdefault(line, col)
        last = (m.rationale or m).end
    lines = "".join([*parts, text[last:]]).split("\n")
    bare = [ln.removesuffix("\r") for ln in lines]
    emptied = {k: c for k, c in touched.items()
               if _NO_TEXT.fullmatch(bare[k], min(c, len(bare[k]))) and _BEFORE.search(bare[k][:c])}
    if emptied:
        _tidy(lines, bare, emptied)
    return "\n".join(lines), len(marks)


def _signs(line: str) -> int:
    """How many quote signs start a line."""
    return line[: len(line) - len(line.lstrip(" \t>"))].count(">")


def _tidy(lines: list[str], bare: list[str], emptied: dict[int, int]) -> None:
    """Clear ``lines`` of what the marks left behind. ``bare``: the lines without ``\\r``. ``emptied``: the lines
    where nothing follows the place of a mark but perhaps a block id, with the column of that place.

    To know what each of them was, the text is read with a letter in that place, by the reader of blocks:

    * a line within a block that keeps text goes; what followed the first line takes its place, behind the
      marker; the id of the block goes to the end of the text that is left, unless an id stands there;
    * a paragraph, item or heading without any text left goes whole, with its id and one of the blank
      lines around it. An item that holds other blocks keeps its marker alone, so that they stay in it.
    """
    from .blocks import OWN_LINE_ID, ArticleError, Div, read_body
    ends = [ln[len(b) :] for ln, b in zip(lines, bare)]
    trial = [_DIV_LINE.sub(r"\1***", b) if ":::" in b else b for b in bare]  # any other block parts as well
    for k, c in emptied.items():
        trial[k] = bare[k][:c] + "x" + bare[k][c:]
    try:
        rubrics, _, _ = read_body("\n".join(trial), inline=False)
    except ArticleError:
        return  # a malformed variant: the article is refused anyway
    at = [0]
    for ln in trial:
        at.append(at[-1] + len(ln) + 1)
    blocks = []
    for r in rubrics:
        blocks += [r] if r.level else []
        blocks += [b for it in r.items for b in (it.blocks if isinstance(it, Div) else [it]) if b._src is not None]

    new: dict[int, str | None] = {}  # what a line becomes; None: it goes
    alone: set[int] = set()  # items (``id``) of which only the marker is left
    before: set[int] = set()  # lines that need a blank line before them
    lone: list[tuple[int, int]] = []  # emptied paragraphs: place in ``blocks``, last line
    whole: dict[int, int] = {}  # first line -> last line of the blocks that go
    stays = [True] * len(blocks)
    below = 0  # depth of the block after this one that stays

    def line_of(b) -> int:
        return bisect_right(at, b._src.start) - 1

    def blank(k: int) -> bool:
        return not bare[k].strip(" \t>")

    def without(k: int, c: int) -> str | None:
        """Line ``k`` up to column ``c``, where a block that goes started: None unless a comment stands there."""
        kept = bare[k][:c]
        return kept.rstrip(" \t") if "%%" in kept or "-->" in kept else None

    def marker_only(n: int, first: int, last: int, c: int) -> None:
        """The item ``n`` without its text, up to column ``c`` of its line, for the sake of the blocks in it."""
        alone.add(id(blocks[n]))
        new[first] = bare[first][:c]
        while last + 1 < len(bare) and new.get(last + 1, None if blank(last + 1) else "") is None:  # else what follows is not in the item any more
            last += 1
            new[last] = None
        p = blocks[n - 1] if n else None
        if first and not blank(first - 1) and getattr(p, "kind", "") in _OPEN and blocks[n].depth >= p.depth + (p.kind == "item"):
            before.add(first)  # an item without text cannot follow a paragraph directly

    for n in range(len(blocks) - 1, -1, -1):
        b = blocks[n]
        src, kind, depth = b._src, getattr(b, "kind", "heading"), getattr(b, "depth", 0)
        first = line_of(b)
        last = bisect_right(at, max(src.start, src.end - 1)) - 1
        start = (src.start if src.content is None else src.content) - at[first]
        if kind == "item" and not b.raw:  # its first block stands on the same line, and may have gone
            if new.get(first, "") is None:
                if below <= depth:
                    stays[n] = False
                    continue
                marker_only(n, first, whole.get(first, first), src.text_at - at[first])
            below = depth
            continue
        gone = []
        for k in range(first, last + 1):
            c = emptied.get(k, -1)
            if c >= 0 and (kind in ("item", "heading") or not bare[k][start:c].strip(" \t") if k == first
                           else not bare[k][:c].strip(" \t>")):
                gone.append(k)
        if not gone:
            below = depth
            continue
        if kind in ("para", "item", "heading"):
            lost = set(gone)  # the line under a heading is no text
            text = [k for k in range(first, last + (kind != "heading" or first == last)) if k not in lost]
            if all(_ID_LINE.fullmatch(bare[k]) for k in text):
                for k in range(first + 1, last + 1):
                    new[k] = None
                new[first] = without(first, start)
                if kind == "item" and below > depth:
                    marker_only(n, first, last, emptied[first])
                    below = depth
                    continue
                whole[first] = max(last, whole.get(first, 0))
                stays[n] = False
                if kind == "para":
                    lone.append((n, last))
                continue
            if gone[0] == first:  # the text that is left starts behind the marker
                c, k = emptied[first], text[0]
                rest = re.match(r"(?:[ \t]*>){0,%d}[ \t]*" % len(getattr(b, "quote", ())), bare[k]).end()
                new[first] = bare[first][:c] + bare[k][rest:]
                new[k] = None
                gone.remove(first)
                if text[-1] == k:
                    text[-1] = first
            if last in gone and kind != "heading":
                end = new.get(text[-1], bare[text[-1]]).rstrip(" \t")
                if m := _HARD_BREAK.search(end):
                    end = end[: m.start(1)].rstrip(" \t")
                new[text[-1]] = end + (f" ^{b.id}" if b.id and not _HAS_ID.search(end) else "")
        for k in gone:
            new[k] = None
        below = depth

    named, i = None, 0  # the last block that stays before one that went
    for n, last in reversed(lone):
        named = next((blocks[j] for j in range(n - 1, i - 1, -1) if stays[j]), named)
        i = n
        b = blocks[n + 1] if n + 1 < len(blocks) else None
        # an id on a line of its own, for what the paragraph was before
        if getattr(b, "kind", "") != "para" or b.id or not _ID_LINE.fullmatch(b.raw):
            continue
        if getattr(named, "kind", "") in OWN_LINE_ID and not named.id:
            continue  # it names that one now
        stays[n + 1] = False
        for k in range(last + 1, line_of(b) + 1):
            new[k] = None

    out: list[str] = []

    def part(k: int) -> None:
        """A blank line in the quotes around line ``k``."""
        out.append(bare[k][: len(bare[k]) - len(bare[k].lstrip(" \t>"))].rstrip(" \t") + ends[k - 1])

    inner = {line_of(b): b for n, b in enumerate(blocks) if stays[n]}
    outer = {line_of(b): b for b in reversed(blocks)}
    p, k = None, 0  # the block of the line before, and the line
    while k < len(lines):
        if new.get(k, "") is not None:
            p = inner.get(k, p)
            if k in before:
                part(k)
            out.append(lines[k] if k not in new else new[k] + ends[k])
            k += 1
            continue
        went = -1  # the first line of a block that went whole
        while k < len(lines) and new.get(k, "") is None:
            went = k if went < 0 and k in whole else went
            k += 1
        if went >= 0 and out and k < len(lines) and k not in before and out[-1].strip(" \t>\r"):
            # what parted two blocks, or two quotes, is gone: they must not become one
            kind, nxt = "" if id(p) in alone else getattr(p, "kind", ""), getattr(outer.get(k), "kind", "")
            if kind in _GOES_ON and (nxt in _MAY_JOIN or nxt == "item" and kind != "item") or (
                    _signs(bare[went]) < min(_signs(out[-1]), _signs(bare[k]))):
                part(went)
        after = k == len(lines) or k not in new and blank(k)
        if after and out and not out[-1].strip(" \t>\r"):
            if k < len(lines) and _signs(bare[k]) > _signs(out[-1]):
                k += 1
            else:
                out.pop()
        elif after and not out and k < len(lines):
            k += 1
    if out:  # the last line of the text ends as it did
        out[-1] = out[-1].removesuffix("\r") + ends[-1]
    lines[:] = out


def resolve_body(text: str, mode: Literal["accept", "reject"],
                 author: str | None = None) -> tuple[str, int]:
    """``resolve_counting`` on the body of an article file; the BOM and front matter are
    left untouched."""
    head, body = split_front(text)
    new, n = resolve_counting(body, mode, author)
    return head + new, n
