# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""CriticMarkup « à relire » marks in the intermediate model.

Five kinds, as the Obsidian Track Changes plugin writes them::

    {++ins++}  {--del--}  {~~old~>new~~}  {>>comment<<}  {==highlight==}

with an optional metadata prefix between ``{`` and the sigil, e.g.
``{author="A. Author" date="2026-12-15"++added++}``: ``key="value"`` pairs, lowercase
keys, pairs separated by one space, no space after ``{``, the closing quote touches the
sigil; a value holds no ``"``, ``{``, ``}`` or newline.

Further rules: a mark stays on one line, never contains another mark (an opener
inside a mark makes the outer one literal), a backslash escapes the next character, and
a comment directly after an ins/del/sub/hl is that mark's rationale.

Pure: no file access, no import from the rest of openspecs_import. Offsets are Python offsets
(code points).
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

__all__ = [
    "KINDS", "OPEN_SIGIL", "CLOSE_SIGIL", "MID", "Mark", "scan_opener", "scan_mark", "why_not",
    "find_marks", "count_marks",
    "resolve", "resolve_counting", "resolve_body", "split_front",
]

KINDS = ("ins", "del", "sub", "comment", "hl")

OPEN_SIGIL = {"ins": "++", "del": "--", "sub": "~~", "comment": ">>", "hl": "=="}
CLOSE_SIGIL = {"ins": "++", "del": "--", "sub": "~~", "comment": "<<", "hl": "=="}
MID = "~>"
_KIND_OF_OPEN = {v: k for k, v in OPEN_SIGIL.items()}

_PAIR = re.compile(r'([a-z][a-z0-9_-]*)="([^"{}\n]*)"')
_PAIR_WINDOW = 400  # the TS matches against a 400-unit slice
_ID_ONLY = re.compile(r" ?(\^b[0-9]+)")
# a line that is not text of a paragraph or list item: heading, table row, div fence,
# figure, or a line that already ends with a block id
_NOT_PARA_TEXT = re.compile(r"#+\s|\||:::|!\[[^\]]*\]\([^)]*\)$|(?:.* )?\^b[0-9]+$")


_QUOTE = re.compile(r"> ?")  # a line of a callout: read behind its ``> ``
_CALLOUT_HEAD = re.compile(r"\[![A-Za-z][A-Za-z0-9_-]*\](?: |$)")


def _quoted(line: str) -> tuple[str, str]:
    """``(quote prefix, rest)`` of a line; the prefix is empty outside a quote."""
    m = _QUOTE.match(line)
    return (line[: m.end()], line[m.end():]) if m else ("", line)


@dataclass(frozen=True)
class Mark:
    kind: str
    prefix: str
    meta: dict[str, str]
    start: int
    end: int  # after the closing "}"
    open_end: int  # after the opening sigil
    part_end: int  # first part [open_end, part_end); for a substitution the old text
    mid_end: int  # substitution only: new text [mid_end, close_start)
    close_start: int
    rationale: "Mark | None" = None


def scan_opener(s: str, i: int) -> tuple[str, str, dict[str, str], int] | None:
    """Opener at ``i`` (which must hold ``{``): ``(kind, prefix, meta, end)`` or None."""
    if s[i : i + 1] != "{":
        return None
    j = i + 1
    meta: dict[str, str] = {}
    while True:
        m = _PAIR.match(s, j, j + _PAIR_WINDOW)
        if not m:
            break
        meta[m.group(1)] = m.group(2)
        j += m.end() - m.start()
        if s[j : j + 1] == " " and _PAIR.match(s, j + 1, j + 1 + _PAIR_WINDOW):
            j += 1
            continue
        break
    kind = _KIND_OF_OPEN.get(s[j : j + 2])
    if not kind:
        return None
    return kind, s[i + 1 : j], meta, j + 2


def _walk(s: str, i: int) -> tuple[Mark | None, str | None]:
    """Scan the mark at ``i``: ``(mark, None)``, ``(None, reason)`` or ``(None, None)``
    when ``i`` holds no opener."""
    op = scan_opener(s, i)
    if not op:
        return None, None
    kind, prefix, meta, op_end = op
    close = CLOSE_SIGIL[kind] + "}"
    mid = -1
    k = op_end
    n = len(s)
    while k < n:
        c = s[k]
        if c in "\n\r":
            return None, "a mark cannot span lines"
        if c == "\\":
            if k + 1 >= n or s[k + 1] in "\n\r":
                return None, "a backslash at the end of the line"
            k += 2
            continue
        if c == "{" and scan_opener(s, k):
            return None, "a mark cannot contain another mark"
        if kind == "sub" and mid < 0 and s.startswith(MID, k):
            mid = k
            k += 2
            continue
        if s.startswith(close, k):
            if kind == "sub" and mid < 0:
                return None, "a substitution needs '~>'"
            return Mark(
                kind=kind, prefix=prefix, meta=meta, start=i, end=k + 3, open_end=op_end,
                part_end=k if mid < 0 else mid, mid_end=k if mid < 0 else mid + 2,
                close_start=k,
            ), None
        k += 1
    return None, f"no closing '{close}' on this line"


def scan_mark(s: str, i: int) -> Mark | None:
    """Whole mark starting at ``i``; None if there is none (the text is then literal)."""
    return _walk(s, i)[0]


def why_not(s: str, i: int) -> str | None:
    """Reason why the opener at ``i`` does not form a mark; None when ``{`` at ``i`` is
    not an opener, or the mark is valid."""
    return _walk(s, i)[1]


def find_marks(text: str) -> list[Mark]:
    """Marks of a text, in order. A mark directly followed by a comment gets it as
    ``rationale`` (the comment is then not listed on its own)."""
    out: list[Mark] = []
    i = 0
    n = len(text)
    while i < n:
        c = text[i]
        if c == "\\":
            i += 2
            continue
        if c == "{":
            s = scan_mark(text, i)
            if s:
                if s.kind != "comment" and text[s.end : s.end + 1] == "{":
                    r = scan_mark(text, s.end)
                    if r and r.kind == "comment":
                        out.append(_with_rationale(s, r))
                        i = r.end
                        continue
                out.append(s)
                i = s.end
                continue
        i += 1
    return out


def _with_rationale(s: Mark, r: Mark) -> Mark:
    return Mark(
        kind=s.kind, prefix=s.prefix, meta=s.meta, start=s.start, end=s.end,
        open_end=s.open_end, part_end=s.part_end, mid_end=s.mid_end,
        close_start=s.close_start, rationale=r,
    )


def count_marks(text: str) -> int:
    """Number of marks to review (a rationale comment counts with its suggestion)."""
    return len(find_marks(text))


def split_front(text: str) -> tuple[str, str]:
    """``(head, body)`` with ``head + body == text``: head is the BOM and front matter
    (through its closing ``---`` line), body the rest. No front matter: head is the BOM
    or empty and body the whole text."""
    bom = "\ufeff" if text.startswith("\ufeff") else ""
    lines = text.split("\n")
    if lines[0].lstrip("\ufeff").rstrip() == "---":
        for i in range(1, len(lines)):
            if lines[i].rstrip() == "---":
                n = min(len(text), sum(len(x) + 1 for x in lines[: i + 1]))
                return text[:n], text[n:]
    return bom, text[len(bom):]


def resolve(text: str, mode: Literal["accept", "reject"], author: str | None = None) -> str:
    """Resolve every mark. accept keeps insertions and the new side, drops deletions;
    reject is the reverse. Comments are dropped and highlights unwrapped in both modes.
    A line left empty inside a paragraph is dropped (the paragraph stays one); a whole
    paragraph left empty, or with nothing but its block id, is removed with the blank
    line before it; a last line left with its block id alone after a text line of its
    paragraph gives the id to that line; a CRLF line counts as its LF line (the tests ignore
    the ``\r``) and keeps its ending. A line of a callout is read behind its ``> ``, and the
    callout's opening line starts a paragraph as a blank line does. With ``author``, only the marks
    whose ``author`` metadata equals it are resolved (a rationale follows its mark); the
    others stay byte-identical."""
    return resolve_counting(text, mode, author)[0]


def resolve_counting(text: str, mode: Literal["accept", "reject"],
                     author: str | None = None) -> tuple[str, int]:
    """``resolve`` and the number of marks resolved (a rationale counts with its mark)."""
    acc = mode == "accept"
    out: list[str] = []
    count = 0
    lines = text.split("\n")
    for k, full in enumerate(lines):
        line = full.removesuffix("\r")
        eol = full[len(line):]
        marks = [s for s in find_marks(line) if author is None or s.meta.get("author") == author]
        if not marks:
            out.append(full)
            continue
        count += len(marks)
        r = ""
        last = 0
        for s in marks:
            r += line[last : s.start]
            a = line[s.open_end : s.part_end]
            b = line[s.mid_end : s.close_start]
            if s.kind == "ins":
                r += a if acc else ""
            elif s.kind == "del":
                r += "" if acc else a
            elif s.kind == "sub":
                r += b if acc else a
            elif s.kind == "hl":
                r += a
            last = s.rationale.end if s.rationale else s.end
        r += line[last:]
        prefix, r = _quoted(r)
        prev = out[-1].removesuffix("\r") if out else ""
        prev_text = _quoted(prev)[1]
        prev_head = bool(prefix and out) and bool(_CALLOUT_HEAD.match(prev_text))
        prev_blank = bool(out) and (prev_text == "" or prev_head)
        if r in ("", " "):
            nxt = _quoted(lines[k + 1].removesuffix("\r"))[1] if k + 1 < len(lines) else ""
            if prev_blank and nxt == "":
                if not prev_head:
                    out.pop()  # a whole paragraph emptied: it goes with the blank line before
                continue
            if (out and not prev_blank) or nxt != "":
                continue  # one line of a paragraph: dropped, the paragraph stays one
            out.append(prefix + r + eol)
            continue
        bid = _ID_ONLY.fullmatch(r)
        if bid and prev_blank:
            if not prev_head:
                out.pop()  # a paragraph emptied to its block id
            continue
        if bid and out and not _NOT_PARA_TEXT.match(prev_text):
            out[-1] = prev + " " + bid.group(1) + out[-1][len(prev):]  # the paragraph's last line: its id goes up a line
            continue
        r = prefix + r
        out.append(r + eol)
    return "\n".join(out), count


def resolve_body(text: str, mode: Literal["accept", "reject"],
                 author: str | None = None) -> tuple[str, int]:
    """``resolve_counting`` on the body of an article file; the BOM and front matter are
    left untouched."""
    head, body = split_front(text)
    new, n = resolve_counting(body, mode, author)
    return head + new, n
