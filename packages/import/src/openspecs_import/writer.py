# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Write the body of an article: what was read and not edited as it was, the rest in canonical form.

``blocks`` explains the model (pieces and gaps). Canonical form: ATX headings; ``- `` for an item
without marker, else its marker and one blank; 4 blanks per level of a list; ``> `` before each line
of a quote; one blank line between blocks, none between two items; the id after the last line, or on
its own line after a blank line. A new item beside others takes their indentation, and an edited
item keeps its own, so that the blocks in it stay in it.

What is written reads back as the same blocks. Text that would be read as something
else gets a backslash before the character that opens it (``safe_text``), a fence is made longer than those
in its code, and a comment, code, formula or HTML that a new text opens and does not close is closed. When something was
edited, the result is read again; a block that comes out otherwise is written anew, with its neighbours,
as if it were new. So text that was safe only through its old surroundings is caught too.

A model that Markdown cannot say (point 19): a paragraph or item with a blank line in its ``raw``, outside a
comment, raises ``ValueError``, as does ``info`` of code or ``label`` of a link definition that its ``raw`` does
not hold; an item deeper than the one before it allows is written at the deepest depth there is; the first
paragraph in an item without text becomes its text; a paragraph without text is left out.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from .blocks import (_CALLOUT, _FENCE, _HTML, _ID_LINE, _LABEL, INDENTED_RAW, OWN_LINE_ID, SAME_LINE_ID, TEXT_KINDS,
                     ArticleError, Block, Div, Quote, Rubric, Source, _after_comments, _cells, _Reader, _soft,
                     _split_attribute, _split_id, read_body)
from .inline import InlineError, open_comment, parse_inline, write_inline

__all__ = ["callout_head", "write_body"]


@dataclass
class _Frame:
    """An open quote or list item of the text being written: what it puts before a line."""

    prefix: str
    extra: int  # blanks before its own sign or marker
    quote: Quote | None = None
    # an item as wide as in its source: what stood outside it there, stands outside it here. None for
    # one that got its first text: only when something follows in it, else it ended at the blank line
    same: bool | None = False
    depth: int = 0  # of the item in the model, which may be more than Markdown allows


def _always(sign: str) -> bool:
    return True


def block_text(b: Block) -> str:
    """The text of a block: ``raw``, or its segments written when only they were changed."""
    if b.kind not in TEXT_KINDS or not b.segments:
        return b.raw
    try:
        if parse_inline(b.raw, _always) == b.segments:
            return b.raw
    except InlineError:
        pass
    raw = b._src.was[0][1] if b._src else ""
    if b.raw == raw:
        return write_inline(b.segments)
    try:
        if parse_inline(raw, _always) == b.segments:
            return b.raw
    except InlineError:
        pass
    raise ValueError(f"block {b.id or b.raw[:30]!r}: raw and segments were both changed and disagree; "
                     "set one, or make them agree")


def _fenced(text: str) -> str:
    """Code by indentation as fenced code: after a list, its indentation would put it in the last item,
    after a footnote or other such code in that."""
    fence = "`" * max([3, *(len(m) + 1 for m in re.findall(r"`+", text))])
    return "\n".join([fence, *(re.sub(r"^(?: {4}| {0,3}\t| {0,3}$)", "", ln) for ln in text.split("\n")), fence])


def _code(text: str) -> str:
    """The lines of code with a fence that closes them, and that none of them closes earlier."""
    if text.startswith((" ", "\t")) and text.strip():
        return text
    first, *lines = text.split("\n")
    m = _FENCE.match(first)
    if m is None:
        return _fenced("\n".join("    " + ln for ln in [first, *lines]))
    sign, size = m[1][0], len(m[1])
    closing = re.compile(rf" {{0,3}}{re.escape(sign)}{{{size},}}[ \t]*$")
    if lines and closing.match(lines[-1]):
        lines.pop()
    # behind a quote sign, a tab may be less than 4 blanks wide
    inner = [len(ln.strip()) for ln in lines if closing.match(ln.lstrip(" \t"))]
    if inner:
        size = max(inner) + 1
        first = sign * size + m[2]
    return "\n".join([first, *lines, sign * size])


def _with_end(kind: str, text: str) -> str:
    """The lines of a formula or HTML with the sign that closes them, where an edit took it away: without it the
    block would hold what follows. HTML that ends at a blank line needs none."""
    if kind == "math":
        opened = text.lstrip(" \t")
        if not opened.startswith("$$"):
            return f"$$\n{re.sub(r'(?:^|\n)[ \t]*[$]{2}[ \t]*$', '', text)}\n$$"
        return text if "$$" in opened[2:] else f"{text}\n$$"
    for rx, end, closer in _HTML:
        if m := rx.match(text.lstrip(" \t")):
            if end is None or end.search(text.lstrip(" \t"), 1):
                break
            return f"{text}\n{closer or f'</{m[1]}>'}"
    return text


def _sign(sign: str, text: str) -> str:
    """The sign that closes a comment, behind ``text``. After a lone ``%`` it needs a blank: ``%%%`` closes one
    character early, and the last one would print."""
    return " " + sign if sign == "%%" and text.endswith("%") else sign


def _closed(text: str) -> str:
    """The text with the comment closed that it opens."""
    for _ in range(3):
        if (op := open_comment(text)) is None:
            break
        text += _sign(op[1], text)  # a lone backtick before the comment may then pair with one in it, and leave this sign alone
    return text


def _closed_rows(raw: str) -> str:
    """The rows of a table, each with the comment closed that it opens."""
    rows = raw.split("\n")
    for n, row in enumerate(rows):
        if op := open_comment(row):
            end = re.search(r"(?<!\\)\|[ \t]*$", row[op[0] :])
            at = op[0] + end.start() if end else len(row)
            rows[n] = row[:at] + _sign(op[1], row[:at]) + row[at:]
    return "\n".join(rows)


def _title(text: str, bid: str | None, key: bool) -> str:
    """The text of a heading on one line, what ends it kept from being read as a closing ``#`` run, an
    id or, where a heading opens a rubric (``key``), an attribute."""
    text = _closed(re.sub(r"[ \t]*\n[ \t]*", " ", text).strip(" \t"))
    bare = text.rstrip("#")
    if bare != text and (not bare or bare[-1] in " \t"):
        return bare + "\\" + text[len(bare) :]
    if bid is None and _split_id(" " + text)[1]:
        k = text.rfind("^")
    elif key and _split_attribute(text)[1]:
        k = text.rfind("{#")
    else:
        return text
    return text[:k] + "\\" + text[k:]


# --- text that must stay text

_MAY_OPEN = re.compile(r"[>#`~=\-_*+<%$|!\[:0-9^]")
_NUMBER = re.compile(r"[0-9]{1,9}(?=[.)])")


def _escaped(lines: list[str], k: int) -> None:
    """Put a backslash before what opens a block on line ``k``. The closing ``%%`` of a comment gets one too:
    it would open another comment. A comment under other text gets 4 blanks instead, so that it stays one."""
    ln = lines[k]
    if k and ln.startswith(("%%", "<!--")):
        lines[k] = "    " + ln
        return
    m = _NUMBER.match(ln)
    at = m.end() if m else 0
    if ln.startswith("%%"):
        for n in range(k, len(lines)):
            if (x := lines[n].find("%%", 2 if n == k else 0)) >= 0:
                lines[n] = lines[n][:x] + "\\" + lines[n][x:]
                break
    lines[k] = lines[k][:at] + "\\" + lines[k][at:]


def _first_other(head: str, lines: list[str], k: int, tail: str, kind: str) -> int:
    """Index of the first line, from ``k`` on, that is not read as text of the one block that all of them
    should be; their number when there is none. ``head`` stands before the first line, ``tail`` after the last."""
    indent, first = " " * (2 if kind == "item" else 0), 0
    if k > 1 and not any("%%" in ln or "<!--" in ln for ln in lines[:k]):
        # the lines before it are known: one above it is enough, itself under some line of text
        first = k - 1
        lines = [head + "x" + "|x" * _cells(lines[first]), *(indent + ln for ln in lines[first:])]
    else:
        lines = [head + lines[0], *(indent + ln for ln in lines[1:])]
        first = 1
    lines[-1] += tail
    # a formula opens only when its end follows somewhere
    reader = _Reader("\n".join([*lines, "", "$$", ""]), 0, 1)
    for n, ln in enumerate(lines):
        reader.k = n
        hidden = reader.leaf is not None and reader.leaf.sign
        if not ln.strip(" \t") and not hidden:
            if n == 0:
                break
            raise ValueError("a paragraph or item cannot hold a blank line: split it")
        try:
            reader.line(ln)
        except ArticleError:
            break
        leaf = reader.leaf
        if leaf is None or leaf.no or leaf.last != n and not hidden:
            break
        items = reader.rubrics[0].items
        if len(items) > 1 or items[0] is not leaf.block or leaf.block.kind != kind or leaf.block.quote:
            break
    else:
        return n + first
    return n + first - 1


def safe_text(kind: str, text: str, bid: str | None, task: str | None = None, names: bool = False) -> str:
    """The text of a paragraph or item, with the backslashes that make it one wherever it stands. ``names``:
    a line ``^id`` here would name the block before it."""
    lines = [_soft(ln.lstrip(" \t")) for ln in text.strip("\n").split("\n")]
    lines[-1] = lines[-1].rstrip(" \t")
    if not lines[-1] and len(lines) == 1:
        return ""
    if kind == "item" and _whole_comment(text):  # never print it: with its closing sign, and without id no escape
        lines = _closed("\n".join(lines)).split("\n")
        if not bid:
            return "\n".join(lines)
    if names and _ID_LINE.match(lines[0]):
        lines[0] = "\\" + lines[0]
    if any(not ln or _MAY_OPEN.match(ln) for ln in lines) or "\n" in text and bid is None or kind == "item":
        head = "" if kind == "para" else "- " if task is None else f"- [{task}] "
        tails = ["", f" ^{bid}"] if bid else [""]  # the id may go one day: the text must stand without it
        if bid and kind == "item" and _whole_comment(text):
            del tails[0]  # but never print a comment
        for tail in tails:
            k, done = 0, set()
            while (k := _first_other(head, lines, k, tail, kind)) < len(lines) and k not in done:
                _escaped(lines, k)
                done.add(k)
                if lines[0].startswith("["):
                    k = 0  # with the line as it is now, a link definition may stand over both
        if kind == "item" and task is None and re.match(r"\[.\](?:[ \t]|$)", lines[0]):
            lines[0] = "\\" + lines[0]
    text = _closed("\n".join(lines))
    last = text[text.rfind("\n") + 1 :]
    if bid is None and (_split_id(last)[1] or kind == "item" and last == text and _ID_LINE.match(text)):
        k = text.rfind("^")
        text = text[:k] + "\\" + text[k:]
    return text


def _whole_comment(text: str) -> bool:
    x, sign = _after_comments(text)
    return bool(x or sign) and (sign is not None or x == len(text.rstrip(" \t")))


def callout_title(title: str) -> str:
    return _closed(re.sub(r"[ \t]*\n[ \t]*", " ", title).strip(" \t"))


def callout_head(q: Quote) -> str:
    """The title line of a callout, without its ``> ``."""
    return f"[!{q.kind}]{q.fold or ''}" + (f" {title}" if (title := callout_title(q.title)) else "")


def _div_open(d: Div) -> str:
    out = f":::{d.kind}#{d.id}" + ("+" if d.attrs.get("added") else "")
    for k, v in d.attrs.items():
        if k == "added" or v is False or v is None:
            continue
        if v is True:
            out += f" {k}"
        elif k == "label" or not re.fullmatch(r"[^\s\"\\]+", str(v)):
            esc = str(v).replace("\\", "\\\\").replace('"', '\\"')
            out += f' {k}="{esc}"'
        else:
            out += f" {k}={v}"
    return out


def _heading(level: int, text: str, bid: str | None) -> str:
    return " ".join(filter(None, ["#" * level, text, f"^{bid}" if bid else ""]))


class _Writer:
    def __init__(self, head: str, start: Source | None, anew: set[int]):
        self.anew = anew  # elements to write as if they were new, by ``id()``
        self.depths: dict[int, int] = {}  # of the blocks as written
        self.touched = False  # whether something was edited, moved or removed
        self.names = False  # a line ``^id`` would name what was written last
        self.out = [head]
        self.last = start  # the piece written last, when what followed it in its source may still follow
        self.newline = head.endswith("\n") or not head
        self.any = bool(head)
        self.after = ""  # what was written last: "item", "open" (what follows goes on in it), "code" (what is
        # indented goes on in it: such code, a footnote), or ""
        self.closer = ""  # closes the last block, if it was never closed
        self.apart = False  # an item got its first text: a line right under it would now go on with it
        self.opened = False  # a plain quote opens at the block being written
        self.frames: list[_Frame] = []
        self.within = False  # in a div, which a line ``:::`` at the margin closes

    @property
    def prefix(self) -> str:
        return "".join(f.prefix for f in self.frames)

    # --- pieces

    def source(self, x) -> Source | None:
        """Where the element came from, when it may keep its characters."""
        return None if id(x) in self.anew else x._src

    def follows(self, src: Source | None) -> bool:
        """Whether the piece comes right after the last one, as in its source."""
        return src is not None and self.last is not None and src.text is self.last.text and src.gap == self.last.end

    def leave_line(self, src: Source | None, extra: int | None) -> None:
        """A piece that stood on the line of another one and has other quotes or items around it now
        (``extra`` is None) starts a line of its own."""
        if extra is None and self.follows(src) and not self.newline:
            self.last, self.touched = None, True

    def emit(self, text: str, src: Source | None, gap: str | None = "", after: str = "", closer: str = "",
             moved: bool = False) -> None:
        """Write a piece. ``gap``: the blank line before it when it has a new neighbour or has ``moved`` in or
        out of a list, None for none."""
        if self.follows(src):
            self.out.append(src.text[src.gap : src.start])
            if (self.apart or moved) and src.gap == src.start and gap is not None and self.newline:
                self.out.append(gap.rstrip(" ") + "\n")
        elif self.any:
            if not self.newline:
                self.out.append("\n")
            self.out.append(self.closer)
            if gap is not None:
                self.out.append(gap.rstrip(" ") + "\n")
        self.out.append(text)
        self.any, self.newline = True, text.endswith("\n")
        self.last, self.after, self.closer, self.apart = src, after, closer, False

    def place(self, src: Source | None, beside: _Frame | None) -> int | None:
        """Blanks before a piece beyond its containers when its own indentation still holds here,
        else None. ``beside``: the list item before it at the same depth."""
        if src is None:
            return None
        if src.start and src.text[src.start - 1] != "\n" and not self.follows(src):
            return None  # it stood on the line of an item
        path, extra = [f.prefix for f in self.frames], src.extra
        if list(src.path) != path:
            if len(src.path) != len(path):
                return None
            k = len(path)
            while k and not path[k - 1].strip() and not src.path[k - 1].strip():
                k -= 1
            extra += sum(map(len, src.path[k:])) - sum(map(len, path[k:]))
            if list(src.path[:k]) != path[:k] or not 0 <= extra <= 3:
                return None
        if beside and extra >= len(beside.prefix) and not (beside.same and self.follows(src)):
            return None  # it would be read as a part of that item
        return extra

    def indent(self, beside: _Frame | None) -> int:
        """The same for a piece in canonical form."""
        if beside:
            return min(beside.extra, 3)
        k = len(self.frames)
        while k and self.frames[k - 1].quote is None:
            k -= 1
        items = self.frames[k:]
        extra = 4 * len(items) - sum(len(f.prefix) for f in items)
        return extra if 0 <= extra <= 3 else 0

    # --- quotes and items

    def close(self, n: int) -> None:
        """Leave the containers beyond the first ``n``."""
        while len(self.frames) > n:
            q = self.frames.pop().quote
            if q is None and self.after == "open":
                self.after = "item"
            if q is not None:
                if q.id is not None:
                    src, prefix = q._end, self.prefix
                    same = src is not None and src.was == (q.id,) and self.place(src, None) is not None
                    self.touched = self.touched or not same or not self.follows(src)
                    self.emit(src.text[src.start : src.end] if same else f"{prefix}^{q.id}\n", src, prefix)
                self.after, self.names = "", q.id is None

    def enter(self, b: Block) -> tuple[_Frame | None, str]:
        """Close and open containers up to those of the block. Returns the item beside it and the
        prefix of a blank line before it."""
        k = 0  # quotes that go on
        n = 0
        for f in self.frames:
            if f.quote is not None:
                if k >= len(b.quote) or f.quote is not b.quote[k]:
                    break
                k += 1
            elif f.depth >= b.depth:
                break
            n += 1
        beside = self.frames[n] if n < len(self.frames) and self.frames[n].quote is None else None
        self.close(n)
        gap = self.prefix
        self.opened = len(b.quote) > k and b.quote[-1].kind is None
        for q in b.quote[k:]:
            src = self.source(q)
            extra = self.place(src, beside)
            self.leave_line(src, extra)
            if q.kind is not None:
                self.touched = self.touched or src is None or src.was != q.state()
                if extra is not None and src and src.was == q.state():
                    text = src.text[src.start : src.end]
                elif extra is not None and src:
                    text = src.text[src.start : src.content] + f"> {callout_head(q)}\n"
                else:
                    text = f"{self.prefix}> {callout_head(q)}\n"
                self.emit(text, src, None if self.after == "open" else gap, "open")
            self.frames.append(_Frame(" " * (extra or 0) + "> ", extra or 0, q))
            beside = None
        return beside, gap

    # --- elements

    def block(self, b: Block) -> None:
        text = block_text(b)
        if b.kind == "para" and not b.quote and not text.strip(" \t\n"):
            return  # Markdown has no empty paragraph
        before = self.after
        self.touched = self.touched or id(b) in self.anew
        beside, gap = self.enter(b)
        self.depths[id(b)] = sum(f.quote is None for f in self.frames)
        if b.is_empty_callout or b.kind == "para" and not text.strip(" \t\n"):
            head = b.quote[-1]._src  # it has no characters of its own: only its title line tells where it stood
            self.touched = self.touched or head is None or self.depths[id(b)] != sum(not p.strip() for p in head.path)
            return
        src = self.source(b)
        if src is not None and src.was[0][0] != b.kind:
            src = None
        if b.kind == "heading" and self.names and not self.follows(src) and _ID_LINE.match(text.split("\n")[0]):
            src = None  # underlined, its text would name the block before it
        _check_fields(b, text, b._src if b._src and b._src.was[0][0] == b.kind else None)
        listed = beside is not None or any(f.quote is None for f in self.frames)
        extra = self.place(src, beside)
        # the first text in an item without text becomes that of the item
        first = b.kind == "para" and self.after == "open" and bool(self.frames) and self.frames[-1].quote is None
        body, own, indented = self.text(b, text, src, listed or "open" in (before, self.after) or before == "code", extra is not None)
        self.leave_line(src, extra)
        inline = src is not None and src.start > 0 and src.text[src.start - 1] != "\n"  # on the line of an item
        down = inline and extra is None and not beside and src.path == tuple(f.prefix for f in self.frames)
        if down:  # now on a line of its own, at the same place
            extra = src.extra
        if self.follows(src) or inline:
            for f in self.frames:
                f.same = f.same is not False
        if extra is not None and extra > 3 and b.kind != "code" and not self.follows(src):
            extra = None  # after a blank line it would be code
        was = src.was[0] if src else None
        kept = src is not None and extra is not None and was[3] == b.marker
        same = kept and not down and body == was[1] and was == b.state() and not (own and src.closer)
        if same and len(src.was[2]) == len(b.quote) and all(p is q for p, q in zip(src.was[2], b.quote)):
            if b.id == src.was[1]:
                out = src.text[src.start : src.end]
                self.touched = self.touched or not self.follows(src)
            elif src.body is not None:
                self.touched = True
                out = src.text[src.start : src.body] + self.id_after(b, extra) + self.end(src)
            else:
                same = False
        else:
            same = False
        width = src.width - src.extra + extra if kept else 0
        if not same:
            self.touched = True
            out, extra, width = self.anew_block(b, body, src, beside, extra, width, kept, down, first)
            out += self.id_after(b, extra) + self.end(src)
        prefix = self.prefix
        if self.opened and b.kind == "para" and _CALLOUT.match(body.split("\n")[0]) and not (same and self.follows(src)):
            out = f"{prefix.rstrip(' ')}\n{out}"  # on the first line of a quote it would be a callout
        # under the text of an item, only a filled item without number or with number 1 starts a list
        starts = beside is not None or (bool(text) and re.match(r"[-*+]|0*1[.)]", b.marker or self.marker(b)))
        tight = self.after == "open" or (self.after == "item" and b.kind == "item" and starts)
        closer = f"{prefix}{src.closer}\n" if src is not None and src.closer and same else ""
        after = "code" if indented or b.kind == "footnote" else ""
        if b.kind == "item":
            after = "item" if text or b.id is not None or b.task is not None else "open"
        elif first:
            after = "item"
        moved = src is not None and not starts and b.kind == "item" and (was[2], was[3]) != (b.depth, b.marker)
        self.emit(out, src, None if tight else gap, after, closer, moved)
        self.names = b.kind in OWN_LINE_ID and b.id is None
        if src is not None and out.endswith("\n") and src.text[src.end - 1] != "\n" and src.end < len(src.text):
            self.last = None  # what followed on the same line can no longer
        elif src is not None and b.kind == "item" and text and not was[1]:
            self.apart = True
        if b.kind == "item":
            wide = kept and width == src.width and (True if bool(text) == bool(was[1]) else None)
            self.frames.append(_Frame(" " * width, extra, same=wide, depth=b.depth))

    def text(self, b: Block, text: str, src: Source | None, after: bool, placed: bool) -> tuple[str, bool, bool]:
        """The text of a block as it is written: ``(text, whether its id stands on a line of its own,
        whether it is code by indentation)``. ``placed``: its own indentation holds here."""
        own = b.id is not None and b.kind in OWN_LINE_ID
        indented = b.kind == "code" and text.startswith((" ", "\t"))
        read = src is not None and text == src.was[0][1]
        names = self.names or self.after == "open" and self.frames[-1:] and self.frames[-1].quote is None
        named = names and not self.follows(src) and _ID_LINE.match(text.split("\n")[0])
        # with its own characters it is most likely read as before; if not, it is written anew
        stays = read and placed and b.state() == src.was[0] and b.id == src.was[1] and not named
        body = text
        if b.kind in ("para", "item"):
            if not stays and (named or not (read and src.closer and b.id is None)):
                if b.kind == "para" and text.startswith(("%%", "<!--")) and b._src and text == b._src.was[0][1]:
                    return _closed(text), own, indented  # read as text by its place only; never print the comment
                body = safe_text(b.kind, text, b.id, b.task, names)
                if self.within and b.kind == "para" and not self.frames:
                    body = re.sub(r"^:::[ \t]*$", r"\\\g<0>", body, flags=re.M)
        elif b.kind == "heading":
            if not read or b.id != src.was[1]:
                body = _title(text, b.id, not (b.depth or b.quote) and b.level in (2, 3))
        elif b.kind == "code":
            if indented:
                # behind a sign that it did not have, a tab is less wide
                moved = self.frames and (src is None or list(src.path) != [f.prefix for f in self.frames])
                if after and (self.apart or not self.follows(src)) or moved and re.search(r"^ *\t", text, re.M):
                    body, indented = _fenced(text), False
            elif not read or own and src.closer:
                body = _code(text)
        elif b.kind == "table":
            if not read:
                body = _closed_rows(text)
            if src is None and re.match(r"[ \t]*[^| \t]", body) and _MAY_OPEN.match(body.lstrip(" \t")):
                body = "| " + body.lstrip(" \t")  # a first row without its pipe, as ``1.``, may open a block
        elif b.kind == "comment" and not self.follows(src) and not _whole_comment(text):  # the block before opened it
            body = f"%%{text}%%" if "%%" not in text else f"<!--{text.replace('-->', '--')}-->"
        elif b.kind in ("footnote", "comment") and not read:
            body = _closed(text)
        elif b.kind in ("html", "math") and b._src and b._src.closer and text == b._src.was[0][1] and (own or src is None):
            body = f"{text}\n{b._src.closer}"
        elif b.kind in ("html", "math") and not read and not (b._src and text == b._src.was[0][1]):
            body = _with_end(b.kind, text)
        return body, own, indented

    def id_after(self, b: Block, extra: int) -> str:
        """The id of a block, as it follows its text."""
        if b.id is None or b.kind not in SAME_LINE_ID | OWN_LINE_ID:
            return ""
        if b.kind in SAME_LINE_ID:
            return f" ^{b.id}"
        blanks = "" if b.kind in INDENTED_RAW else " " * extra
        return f"\n{self.prefix.rstrip(' ')}\n{self.prefix}{blanks}^{b.id}"

    @staticmethod
    def end(src: Source | None) -> str:
        """The line end of a block written anew; none where the source had none at its end."""
        return "\n" if src is None or src.end < len(src.text) or src.text.endswith("\n") else ""

    def anew_block(self, b: Block, text: str, src: Source | None, beside: _Frame | None, extra: int | None,
                   width: int, kept: bool, down: bool, first: bool) -> tuple[str, int, int]:
        """The characters of a block without its id: ``(characters, blanks before it, width of an item)``. When
        ``kept``, it keeps its own indentation and marker. ``first``: it is the first text in an item, and
        stands under its marker with the indentation of the item."""
        prefix = self.prefix
        if kept and not down and src.content is not None:
            lead = src.text[src.start : src.content]
        else:
            extra = 0 if b.kind in INDENTED_RAW else extra if kept else 0 if first else self.indent(beside)
            lead = prefix + " " * extra
        if b.kind in INDENTED_RAW:
            if not kept:
                text = text.lstrip(" \t")  # its own blanks may put it in an item, or make it code
            extra = 0
        rest = prefix + " " * extra  # before each further line
        if b.kind == "item":
            mark = src.text[src.content : src.text_at].rstrip("\n") if kept else f"{b.marker or self.marker(b)} "
            if not kept:
                width = extra + len(mark)
            if not mark.endswith((" ", "\t")) and (text or b.task is not None or b.id is not None):
                mark += " "
            if b.task is not None:
                mark += f"[{b.task}] "
            text = mark + text
            if text.endswith(" ") and b.id is not None:
                text = text[:-1]  # the id brings its own blank
            elif b.task is None:
                text = text.rstrip(" ")
            rest = prefix + " " * width
        elif b.kind == "heading":
            text = _heading(b.level or 4, text, None)
        elif b.kind == "footnote":
            text, rest = f"[^{b.label}]: {text}", rest + "    "
        return lead + "\n".join([ln if not n else (rest + ln if ln else rest.rstrip(" "))
                                  for n, ln in enumerate(text.split("\n"))]), extra, width

    @staticmethod
    def marker(b: Block) -> str:
        return "-" if b.number is None else f"{b.number}."

    def top(self, e: Rubric | Div) -> bool:
        """End all quotes and items. Returns whether the heading or first line of a div that follows
        may keep its characters: it was not edited, and its indentation does not put it in an item."""
        beside = self.frames[0] if self.frames and self.frames[0].quote is None else None
        self.close(0)
        src = self.source(e)
        names, self.names = self.names, False
        if src is None or src.was != e.state():
            self.touched = True
            return False
        extra = self.place(src, beside)
        kept = extra is not None and (extra <= 3 or self.follows(src))
        if names and not self.follows(src) and _ID_LINE.match(src.text[src.start : src.end].split("\n")[0].strip()):
            kept = False  # underlined, its title would name the quote or block before it
        self.touched = self.touched or not kept or not self.follows(src)
        return kept

    def rubric(self, r: Rubric) -> None:
        kept = self.top(r)
        if not r.level:
            return
        src = self.source(r)
        if kept:
            text = src.text[src.start : src.end]
        else:
            key = f"{{#{r.key}{''.join(f' .{c}' for c in r.classes)}}}" if r.key is not None else ""
            title = _closed(r.title) if key else _title(r.title, r.id, True)
            text = _heading(r.level, " ".join(filter(None, [re.sub(r"[ \t]*\n[ \t]*", " ", title), key])), r.id) + "\n"
        self.emit(text, src)

    def div(self, d: Div) -> None:
        kept = self.top(d)
        src, end = self.source(d), d._end
        self.emit(src.text[src.start : src.end] if kept else _div_open(d) + "\n", src)
        self.within = True
        for b in d.blocks:
            self.block(b)
        self.close(0)
        self.within = False
        self.emit(end.text[end.start : end.end] if end is not None else ":::\n", end)


def _check_fields(b: Block, text: str, src: Source | None) -> None:
    """``info`` and ``label`` follow from ``raw``: an edit of the field alone would be lost."""
    if b.kind == "code" and (src is None or b.info != src.info):
        m = _FENCE.match(text.split("\n")[0])
        if b.info is not None and b.info != (m[2].strip(" \t") if m else ""):
            raise ValueError(f"code block {b.id!r}: info {b.info!r} is not that of its raw; change raw")
        if b.info is None and src is not None and m and m[2].strip(" \t"):
            raise ValueError(f"code block {b.id!r}: info was removed but stands in its raw; change raw")
    elif b.kind == "linkdef" and b.label is not None and (m := _LABEL.match(text)) and m[1] != b.label:
        raise ValueError(f"link definition: label {b.label!r} is not that of its raw; change raw")


# --- does it read back as the same blocks

_ESCAPE = re.compile(r"\\([!-/:-@\[-`{-~])")


def _plain(b: Block, text: str) -> str:
    """The text of a block without what the writer may add or leave out."""
    if b.kind == "code":
        lines = _code(text).split("\n")
        if lines[0].startswith((" ", "\t")):
            lines = _fenced(text).split("\n")
        return repr(lines[1:-1])  # one empty line is not none
    if b.kind in TEXT_KINDS or b.kind == "comment":
        text = re.sub(r"(?:\s*(?:%%|-->|\\))+\s*$", "", _ESCAPE.sub(r"\1", text))  # it may have been closed
        if b.kind == "comment":
            text = re.sub(r"%%|<!--|-->?", "", text).strip()
    elif b.kind == "table":
        text = re.sub(r"^[ \t]*\|[ \t]*", "", _closed_rows(text))
    elif b.kind in ("html", "math"):
        text = _with_end(b.kind, text)
    if b.kind in INDENTED_RAW:
        return text.lstrip(" \t")
    if b.kind in TEXT_KINDS:
        lines = text.strip("\n").split("\n")
        return (" " if b.kind == "heading" else "\n").join(ln.strip(" \t") for ln in lines)
    return text


def _elements(rubrics: list[Rubric], depths: dict[int, int] | None) -> list[tuple[tuple, tuple]]:
    """``((element,), what it says)`` in document order; an item without text goes with the paragraph that
    becomes its text. ``depths``: those of the blocks as written, for a model."""
    out: list[tuple[tuple, tuple]] = []
    quotes: dict[int, tuple] = {}

    filled = {id(q) for r in rubrics for b in _blocks(r) if b.kind != "para" or block_text(b).strip(" \t\n")
              for q in b.quote}

    def block(b: Block) -> None:
        text = block_text(b)
        if b.kind == "para" and not text.strip(" \t\n") and (not b.quote or id(b.quote[-1]) in filled):
            return
        inside = tuple(quotes.setdefault(id(q), (len(quotes), q.kind, q.fold, _ESCAPE.sub(r"\1", callout_title(q.title)),
                                                 q.id)) for q in b.quote)
        depth = b.depth if depths is None else depths.get(id(b), b.depth)
        text = _plain(b, text)
        if out and b.kind == "para" and isinstance(last := out[-1][0][0], Block) and last.kind == "item":
            _, raw, bid, over, marker, task, *_, around = out[-1][1]
            if not raw and bid is None and task is None and depth == over + 1 and around == inside:
                out[-1] = (last, b), ("item", text, b.id, over, marker, task, None, None, inside)
                return
        marker = (b.marker or "-")[-1:] if b.kind == "item" else None
        out.append(((b,), (b.kind, text, b.id, depth, marker, b.task, b.level, b.label, inside)))

    for r in rubrics:
        if r.level:
            title = " ".join(_ESCAPE.sub(r"\1", _closed(r.title)).split())
            out.append(((r,), (r.key, title, r.level, tuple(r.classes), r.id)))
        for it in r.items:
            if isinstance(it, Div):
                out.append(((it,), (it.kind, it.id, repr({k: v for k, v in it.attrs.items() if v not in (None, False)}))))
                for b in it.blocks:
                    block(b)
                out.append(((it,), ()))
            else:
                block(it)
    return out


def _misread(rubrics: list[Rubric], depths: dict[int, int], text: str, start: int) -> tuple[list, list] | None:
    """The first element that reads back otherwise, and those beside it; none when all is well, None when
    the text cannot be read."""
    try:
        again = _elements(read_body(text, start)[0], None)
    except ArticleError:
        return None
    here = _elements(rubrics, depths)
    for n in range(max(len(here), len(again))):
        if n >= len(here) or n >= len(again) or here[n][1] != again[n][1]:
            return [x for xs, _ in here[n : n + 1] for x in xs], [x for xs, _ in here[max(n - 1, 0) : n + 2] for x in xs]
    return [], []


def write_body(rubrics: list[Rubric], head: str = "", start: Source | None = None,
               source: str | None = None, end: int = 0) -> str:
    """The text of an article: ``head`` (front matter), then the rubrics. ``start`` is the piece that
    ``head`` was read from, ``source`` the whole text read and ``end`` where its last piece ends."""
    anew: set[int] = set()
    unread = None  # the text as first written, when it cannot be read
    while True:
        w = _write(rubrics, head, start, source, end, anew)
        text = "".join(w.out)
        if not w.touched:
            return text
        misread = _misread(rubrics, w.depths, text, len(head))
        if misread is None:
            if unread is not None:
                return unread  # an edit took one half of a mark, or gave a text that is malformed
            unread, misread = text, ([x for r in rubrics for x in (r, *r.items, *_blocks(r))], [])
        for elements in map(_ids, misread):  # first the element itself, then those beside it
            if not elements <= anew:
                anew |= elements
                break
        else:
            return text  # nothing is wrong, or Markdown cannot say it


def _ids(elements: list[object]) -> set[int]:
    """The identity of elements and of the quotes around them."""
    return {id(x) for x in elements} | {id(q) for x in elements if isinstance(x, Block) for q in x.quote}


def _blocks(r: Rubric) -> list[Block]:
    return [b for it in r.items for b in (it.blocks if isinstance(it, Div) else [it])]


def _write(rubrics: list[Rubric], head: str, start: Source | None, source: str | None, end: int, anew: set[int]) -> _Writer:
    w = _Writer(head, start, anew)
    for r in rubrics:
        w.rubric(r)
        for it in r.items:
            if isinstance(it, Div):
                w.div(it)
            else:
                w.block(it)
    w.close(0)
    if source is not None and w.last is not None and w.last.text is source and w.last.end == end:
        w.out.append(source[end:])
    else:
        w.touched = True
        if not w.newline:
            w.out.append("\n")
    return w
