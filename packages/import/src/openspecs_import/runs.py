# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The text of a block to runs, in one pass: what an article prints for it (OpenSpecs 1.0, section 5).

Read order: escapes, code spans, comments, the notation of clauses, then links, tags, formulas and emphasis
as CommonMark, GFM and Obsidian read them. What a construct prints is told by the caller (``Reading``);
emphasis, a link or a script around it applies to it. Every implementation must cut any text the same way (shared cases: ``runs`` of
``conformance/markdown``). Time grows linearly with the text: brackets are paired once, and a sign that is
looked for in vain is not looked for again.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from html.entities import html5
from typing import Callable, NamedTuple

from .inline import Segment, _find_close, _parse_construct
from .scan import CONSTRUCT, PUNCT, TICKS, CodeSpans, comment_close, comment_end
from .subsup import Tag, pair_tags, tag_at, value_runs

__all__ = ["Reading", "Run", "link_label", "md_plain", "md_runs", "merge_runs", "plain_address", "read_runs", "value_text"]


class Run(NamedTuple):
    """Text of one style. ``highlight``: ``==text==``; ``code``: a code span; ``address``: the web link it
    stands in."""

    text: str
    bold: bool = False
    italic: bool = False
    script: str = ""  # "", "sub" or "sup"
    strike: bool = False
    highlight: bool = False
    code: bool = False
    address: str = ""


@dataclass
class Reading:
    """What the reader of a text asks its caller."""

    construct: Callable[[Segment], list[Run]] | None = None  # what a construct prints; None: braces are text, as in a title
    links: dict[str, str] = field(default_factory=dict)  # address of the link definition of a label (``link_label``)
    notes: frozenset[str] = frozenset()  # labels of the footnotes
    gap: Callable[[str, str], None] | None = None  # told of what is printed as typed: (embed, image, math or html, source)


def link_label(s: str) -> str:
    """One name for the spellings of a link label."""
    return " ".join(s.split()).lower()


def value_text(s: str) -> list[Run]:
    """A value of the notation: literal text, its sub- and superscripts kept."""
    return [Run(t, script=k) for t, k in value_runs(s)]


# --- links, entities, tags

_WEB = re.compile(r"(?:https?://|mailto:)[^\s<>|]", re.I)
_BARE = re.compile(r"https?://", re.I)
_IN_BARE = re.compile(r"(?:\\\S|(?!%%|\{(?:choice|fill|prop|ref|measure)#)[^\s<>|\\*&])*")
_AUTOLINK = re.compile(r"<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>")
_MAIL = re.compile(r"<([A-Za-z0-9_.!#$%&'*+/=?^`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)>")
_LINK_TITLE = re.compile(r"""[ \t]*\n?[ \t]*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\))""", re.S)
_ANGLED = re.compile(r"<((?:\\.|[^\\<>\n])*)>")
_WIKI = re.compile(r"\[\[((?:\\[\\\]]|(?!\\[\\\]]|\]\]).)*)\]\]", re.S)
_IN_FORMULA = re.compile(r"[\\{$]")
_IN_BRACKETS = re.compile(r"[\\`%<{\[\]]")
_LINK_BLANKS = re.compile(r"[ \t\n]*")
# the id of a block at the end of the target of a link, in the form of today and of before
_LINK_BLOCK = re.compile(r"#\^[A-Za-z0-9-]+$|\^b\d+$")
_IMAGE_FILE = re.compile(r"\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$", re.I)
_ENTITY = re.compile(r"&(?:#[xX]([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([A-Za-z][A-Za-z0-9]{1,31}));")
_ESCAPE_OR_ENTITY = re.compile(r"\\([!-/:-@\[-`{-~])|&#?\w{1,32};", re.A)
_LAST_ENTITY = re.compile(r"(?<!\\)&#?[A-Za-z0-9]{1,32};$")
_HTML_TAG = re.compile(
    r"""<(?:([A-Za-z][A-Za-z0-9-]*)(?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*/?"""
    r"|/([A-Za-z][A-Za-z0-9-]*)\s*)>")
_LABEL_MAX = 999  # characters, as in CommonMark
# tags that leave no trace; those with a style give it to their text
_DROPPED = {"b": "bold", "strong": "bold", "i": "italic", "em": "italic",
            **dict.fromkeys(("u", "mark", "s", "del", "kbd", "span"), "")}
_STOP = re.compile(r"[\\\n`<\[{$&*_~=]|%%|!\[|https?://", re.I)


def _entity(s: str, i: int) -> tuple[str, int] | None:
    """The characters of the entity at ``i``, and the offset after it."""
    m = _ENTITY.match(s, i)
    if m is None:
        return None
    if m[3]:
        return (html5[m[3] + ";"], m.end()) if m[3] + ";" in html5 else None
    n = int(m[1], 16) if m[1] else int(m[2])
    return "\ufffd" if not n or n > 0x10FFFF or 0xD800 <= n < 0xE000 else chr(n), m.end()


def plain_address(s: str) -> str:
    """An address as written: its escapes and entities resolved."""
    return _ESCAPE_OR_ENTITY.sub(lambda m: m[1] or (_entity(m[0], 0) or m)[0], s)


def _is_web(a: str) -> bool:
    return bool(_WEB.match(a)) and not re.search(r"\s", a)


def _bare_address(s: str, i: int) -> str:
    """The characters of a bare address at ``i``, "" when there is none: up to a blank, also one written as an entity."""
    m = _BARE.match(s, i)
    if m is None:
        return ""
    k = _IN_BARE.match(s, m.end()).end()
    while s.startswith("&", k) and not ((e := _entity(s, k)) and e[0].isspace()):
        k = _IN_BARE.match(s, k + 1).end()
    return s[i:k]


def _trim_address(raw: str) -> str:
    """A bare address without the punctuation, entities and signs that end the sentence or the emphasis; a
    bracket opened in it stays."""
    left = {")": raw.count(")") - raw.count("("), "]": raw.count("]") - raw.count("[")}
    end = len(raw)
    while end > 0:
        c = raw[end - 1]
        if c in left:
            if left[c] <= 0:
                break
            left[c] -= 1
        elif end > 1 and raw[end - 2 : end] in ("==", "~~"):
            end -= 1
        elif c == ";" and (m := _LAST_ENTITY.search(raw, max(0, end - 35), end)):
            end = m.start()
            continue
        elif c not in ".,;:!?'\"»”’}\\":
            break
        end -= 1
    return raw[:end]


# --- emphasis


class _Delimiter:
    """A row of ``*`` or ``_``, or a pair ``~~`` or ``==``: what is left of it, and how many each match took."""

    __slots__ = ("char", "count", "size", "can_open", "can_close", "opens", "closes")

    def __init__(self, s: str, i: int, end: int):
        a = s[i - 1] if i else " "
        b = s[end] if end < len(s) else " "
        blank_a, blank_b = a.isspace(), b.isspace()
        point_a, point_b = _is_point(a), _is_point(b)
        left = not blank_b and (not point_b or blank_a or point_a)
        right = not blank_a and (not point_a or blank_b or point_b)
        self.char, self.count, self.size = s[i], end - i, end - i
        self.can_open = left and (self.char != "_" or not right or point_a)
        self.can_close = right and (self.char != "_" or not left or point_b)
        self.opens: list[int] = []
        self.closes: list[int] = []

    def fits(self, closing: "_Delimiter") -> bool:
        if self.char != closing.char:
            return False
        return not (self.char in "*_" and (self.can_close or closing.can_open)
                    and (self.size + closing.size) % 3 == 0 and (self.size % 3 or closing.size % 3))


def _is_point(c: str) -> bool:
    return unicodedata.category(c)[0] in "PS"


class _Style:
    """An HTML tag that gives its text a style; ``on`` when it has its partner."""

    __slots__ = ("style", "closes", "on")

    def __init__(self, style: str, closes: bool):
        self.style, self.closes, self.on = style, closes, False


class _Script:
    __slots__ = ("kind", "closes", "on", "source")

    def __init__(self, tag: Tag, source: str):
        self.kind, self.closes, self.on, self.source = tag.kind, tag.closes, False, source


def _match_delimiters(items: list) -> None:
    """Pair the rows, each closing one with the nearest that can open it."""
    open_: list[_Delimiter] = []
    # below this place in ``open_`` nothing opens for a closing row of this sort: it was looked for
    bottom: dict[tuple, int] = {}
    for d in items:
        if not isinstance(d, _Delimiter):
            continue
        sort = (d.char, d.can_open, d.size % 3)
        while d.can_close and d.count > 0:
            floor = min(bottom.get(sort, 0), len(open_))
            o = len(open_) - 1
            while o >= floor and not open_[o].fits(d):
                o -= 1
            if o < floor:
                bottom[sort] = len(open_)
                break
            x = open_[o]
            use = 2 if x.count >= 2 and d.count >= 2 else 1
            x.count -= use
            x.opens.append(use)
            d.count -= use
            d.closes.append(use)
            del open_[o + 1 if x.count else o :]  # rows inside the pair can no longer match
            for k, n in bottom.items():
                bottom[k] = min(n, len(open_))
        if d.can_open and d.count > 0:
            open_.append(d)


# --- reading


class _Reader:
    def __init__(self, s: str, reading: Reading, links: bool):
        self.s, self.ask, self.links = s, reading, links
        self.items: list = []  # lists of runs, _Delimiter, _Style, _Script
        self.lines: list[str] = []  # the text read since the last item: the lines that are ended,
        self.buf: list[str] = []  # and this one
        self.i = 0
        self.code = CodeSpans(s)
        self.absent: set[str] = set()  # signs that do not follow any more
        self.pairs = self.brackets() if "[" in s else {}

    def push(self, item) -> None:
        self.flush()
        self.items.append(item)

    def flush(self) -> None:
        if self.lines or self.buf:
            self.items.append([Run("".join(self.lines) + "".join(self.buf))])
            self.lines.clear()
            self.buf.clear()

    def next(self, sign: str, i: int) -> int:
        """The offset of ``sign`` from ``i`` on, or -1; a sign that is not there is looked for once."""
        k = -1 if sign in self.absent else self.s.find(sign, i)
        if k < 0:
            self.absent.add(sign)
        return k

    def brackets(self) -> dict[int, int]:
        """The offset of the bracket that closes each ``[``; what is escaped, code, a comment or a construct holds none."""
        s, pairs, open_, i = self.s, {}, [], 0
        while m := _IN_BRACKETS.search(s, i):
            i = m.start()
            c = s[i]
            if c == "\\":
                i += 2
            elif c == "`":
                i = max(self.code.end(i), TICKS.match(s, i).end())
            elif c == "{" and CONSTRUCT.match(s, i):
                try:
                    i = _find_close(s, i) + 1
                except ValueError:
                    i += 1
            elif sign := comment_close(s, i):
                end = comment_end(s, i, sign)
                i = len(s) if end < 0 else end
            else:
                if c == "[":
                    open_.append(i)
                elif c == "]" and open_:
                    pairs[open_.pop()] = i
                i += 1
        return pairs

    def typed(self, kind: str, end: int) -> None:
        """As typed, up to ``end``, and said to be missing."""
        source = self.s[self.i : end]
        if self.ask.gap is not None:
            self.ask.gap(kind, source)
        self.buf.append(source)
        self.i = end

    def link(self, runs: list[Run], address: str) -> None:
        self.push([r._replace(address=address) for r in runs] if _is_web(address) else runs)

    def destination(self, i: int) -> tuple[str, int] | None:
        """The address between the brackets that open at ``i``, and the offset after them; None when it is none."""
        s = self.s
        k = at = _LINK_BLANKS.match(s, i + 1).end()
        if s.startswith("<", k):
            m = _ANGLED.match(s, k) if self.next(">", k) >= 0 else None
            if m is None:
                return None
            address, k = m[1], m.end()
        else:
            depth = 0
            while k < len(s) and not s[k].isspace():
                if s[k] == "\\":
                    k += 1
                elif s[k] == "(":
                    depth += 1
                    if depth > 32:
                        return None
                elif s[k] == ")":
                    depth -= 1
                    if depth < 0:
                        break
                k += 1
            address = s[at:k]
        if s[k : k + 1] in ("\t", "\n", " ") and (title := _LINK_TITLE.match(s, k)):
            k = title.end()
        k = _LINK_BLANKS.match(s, k).end()
        return (plain_address(address), k + 1) if s.startswith(")", k) else None

    def bracket(self) -> bool:
        """``[[note]]``, ``[text](address)``, ``[text][label]``, ``[^1]``, ``![…]…``: whether one was read."""
        s, i = self.s, self.i
        image = s[i] == "!"
        start = i + 1 if image else i
        if s.startswith("[[", start) and not s.startswith("[[]]", start) and self.next("]]", start) >= 0:
            target, end = _wiki_link(s, start)
            if end >= 0:
                name, *text = target.split("|")
                if image:
                    self.typed("image" if _IMAGE_FILE.search(name.strip()) else "embed", end)
                else:
                    # the note, then its heading, as Obsidian shows a link without a text of its own
                    shown = "|".join(text) or " > ".join(filter(None, _LINK_BLOCK.sub("", name).split("#"))) or name
                    self.push([Run(shown.replace("\n", " "))])
                    self.i = end
                return True
        close = self.pairs.get(start)
        if close is None or close == start + 1:
            return False
        short = close - start <= _LABEL_MAX
        if not image and short and s[start + 1] == "^" and s[start + 2 : close] in self.ask.notes:
            self.push([Run(s[start + 2 : close], script="sup")])
            self.i = close + 1
            return True
        found = self.destination(close + 1) if s.startswith("(", close + 1) else None
        if found is None and self.ask.links:
            second = self.pairs.get(close + 1)
            if second is not None and second - close <= _LABEL_MAX:
                label = s[close + 2 : second] or (s[start + 1 : close] if short else "")
                if (address := self.ask.links.get(link_label(label))) is not None:
                    found = address, second + 1
            if found is None and short and (address := self.ask.links.get(link_label(s[start + 1 : close]))) is not None:
                found = address, close + 1
        if found is None or not image and not self.links:
            return False
        if image:
            self.typed("image", found[1])
        else:
            self.link(_Reader(s[start + 1 : close], self.ask, False).read(), found[0])
            self.i = found[1]
        return True

    def angle(self) -> bool:
        """``<address>``, a tag or another form of HTML: whether one was read."""
        s, i = self.s, self.i
        if auto := _AUTOLINK.match(s, i) or _MAIL.match(s, i):
            address = plain_address(auto[1])
            self.link([Run(address)], address if ":" in address else f"mailto:{address}")
            self.i = auto.end()
            return True
        if script := tag_at(s, i):
            self.push(_Script(script, s[i : script.end]))
            self.tags.append(script._replace(at=len(self.items) - 1))
            self.i = script.end
            return True
        m = _HTML_TAG.match(s, i)
        if m is None:
            sign = ("?>" if s.startswith("<?", i) else "]]>" if s.startswith("<![CDATA[", i)
                    else ">" if re.match(r"<![A-Za-z]", s[i : i + 3]) else "")
            end = self.next(sign, i + 2) if sign else -1
            if end >= 0:
                self.typed("html", end + len(sign))
            return end >= 0
        name = (m[1] or m[2]).lower()
        style = _DROPPED.get(name)
        if name == "br":
            self.buf.append("\n")
        elif style is None:
            self.typed("html", m.end())
        elif style:
            tag = _Style(style, bool(m[2]))
            self.push(tag)
            if not tag.closes:
                self.styled.append((tag, name))
                self.styles.setdefault(name, []).append(len(self.styled) - 1)
            elif self.styles.get(name):
                k = self.styles[name][-1]
                self.styled[k][0].on = tag.on = True
                while len(self.styled) > k:
                    self.styles[self.styled.pop()[1]].pop()
        self.i = m.end()
        return True

    def formula_end(self) -> int:
        """The end of ``$…$`` without blanks inside its signs, or of ``$$…$$``, at the current offset, or -1; a construct
        is never part of one."""
        s = self.s
        sign = "$$" if s.startswith("$$", self.i) else "$"
        start = k = self.i + len(sign)
        if sign == "$" and (start >= len(s) or s[start].isspace()):
            return -1
        while m := _IN_FORMULA.search(s, k):
            k = m.start()
            if s[k] == "\\":
                k += 2
            elif s[k] == "{" and CONSTRUCT.match(s, k):
                return -1
            elif s.startswith(sign, k):
                closes = k > start and (sign == "$$" or not s[k - 1].isspace() and not s[k + 1 : k + 2].isdecimal())
                return k + len(sign) if closes else -1
            else:
                k += 1
        return -1

    def read(self) -> list[Run]:
        s, buf, ask = self.s, self.buf, self.ask
        spans, open_ = [], []
        self.tags: list[Tag] = []
        self.styled: list[tuple[_Style, str]] = []  # style tags that are open
        self.styles: dict[str, list[int]] = {}  # their places in ``styled``, by name
        no_formula = -1
        while m := _STOP.search(s, self.i):
            if m.start() > self.i:
                buf.append(s[self.i : m.start()])
            i = self.i = m.start()
            c = s[i]
            if c == "\\":
                nxt = s[i + 1 : i + 2]
                if nxt and nxt in PUNCT:
                    buf.append(nxt)
                elif nxt != "\n":  # else a hard break
                    buf.append(c)
                self.i += 2 if nxt and nxt in PUNCT else 1
            elif c == "\n":
                self.lines += ["".join(buf).rstrip(" \t"), "\n"]
                buf.clear()
                self.i += 1
            elif c == "`":
                ticks = TICKS.match(s, i).end()
                end = self.code.end(i)
                if end < 0:
                    buf.append(s[i:ticks])
                else:
                    text = s[ticks : end - (ticks - i)].replace("\n", " ")
                    if text.startswith(" ") and text.endswith(" ") and text.strip():
                        text = text[1:-1]
                    self.push([Run(text, code=True)])
                self.i = max(end, ticks)
            elif sign := comment_close(s, i):
                end = comment_end(s, i, sign)
                self.i = len(s) if end < 0 else end
            elif c == "{" and ask.construct is not None and CONSTRUCT.match(s, i):
                end = _find_close(s, i)
                pair_tags(self.tags, spans, open_)
                self.tags = []
                self.push(ask.construct(_parse_construct(s[i + 1 : end], i)))
                self.i = end + 1
            elif c in "[!" and self.bracket() or c == "<" and self.angle():
                pass
            elif c == "$" and i > no_formula:
                end = self.formula_end()
                if end >= 0:
                    self.typed("math", end)
                else:
                    no_formula = i + 1 if s.startswith("$$", i) else i  # both signs of an open ``$$`` are text
                    buf.append(c)
                    self.i += 1
            elif c == "&":
                text, self.i = _entity(s, i) or (c, i + 1)
                buf.append(text)
            elif c in "hH":
                raw = _trim_address(_bare_address(s, i)) if self.links and not s[i - 1 : i].isalnum() else ""
                address = plain_address(raw)
                if _is_web(address):
                    self.link([Run(address)], address)
                else:
                    raw = c  # what follows it is read as any text
                    buf.append(raw)
                self.i += len(raw)
            elif c in "*_~=":
                end = i + 1
                while end < len(s) and s[end] == c:
                    end += 1
                if c in "*_" or end - i == 2:
                    self.push(_Delimiter(s, i, end))
                else:
                    buf.append(s[i:end])
                self.i = end
            else:
                buf.append(c)
                self.i += 1
        buf.append(s[self.i :])
        self.flush()
        pair_tags(self.tags, spans, open_)
        for x in spans:
            self.items[x.start].on = self.items[x.text_end].on = True
        _match_delimiters(self.items)
        return _styled(self.items)


def _wiki_link(s: str, start: int) -> tuple[str, int]:
    """Target of the ``[[…]]`` at ``start``, its escapes resolved, and the offset after it, or -1."""
    m = _WIKI.match(s, start)
    return (re.sub(r"\\([\\\]])", r"\1", m[1]), m.end()) if m else ("", -1)


def merge_runs(runs: list[Run]) -> list[Run]:
    """The runs with neighbours of one style joined, and without empty ones."""
    out: list[Run] = []
    texts: list[str] = []
    for r in runs:
        if not r.text:
            continue
        if out and out[-1][1:] == r[1:]:
            texts.append(r.text)
            continue
        if out:
            out[-1] = out[-1]._replace(text="".join(texts))
        out.append(r)
        texts = [r.text]
    if out:
        out[-1] = out[-1]._replace(text="".join(texts))
    return out


def _styled(items: list) -> list[Run]:
    """The runs of the items read."""
    out: list[Run] = []
    on = {"bold": 0, "italic": 0, "strike": 0, "highlight": 0}
    script: list[str] = []

    def emit(r: Run) -> None:
        out.append(Run(r.text, r.bold or on["bold"] > 0, r.italic or on["italic"] > 0, r.script or (script[-1] if script else ""),
                       r.strike or on["strike"] > 0, r.highlight or on["highlight"] > 0, r.code, r.address))

    def turn(d: _Delimiter, uses: list[int], by: int) -> None:
        for use in uses:
            on["strike" if d.char == "~" else "highlight" if d.char == "=" else "bold" if use == 2 else "italic"] += by

    for it in items:
        if isinstance(it, list):
            for r in it:
                emit(r)
        elif isinstance(it, _Delimiter):
            turn(it, it.closes, -1)
            emit(Run(it.char * it.count))
            turn(it, it.opens, 1)
        elif isinstance(it, _Script):
            if not it.on:
                emit(Run(it.source))
            elif it.closes:
                script.pop()
            else:
                script.append(it.kind)
        elif it.on:
            on[it.style] += -1 if it.closes else 1
    return merge_runs(out)


def read_runs(s: str, reading: Reading) -> list[Run]:
    """The runs of the text of a block, a cell or a title."""
    return _Reader(s, reading, True).read()


def md_runs(s: str) -> list[Run]:
    """The runs of Markdown outside an article, a title for instance: braces are text."""
    return read_runs(s, Reading())


def md_plain(s: str) -> str:
    """Plain text of Markdown: its signs removed, escapes resolved."""
    return "".join(r.text for r in md_runs(s))
