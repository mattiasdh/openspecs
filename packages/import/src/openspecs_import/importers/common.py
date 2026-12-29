# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Helpers shared by the importers: report, safe zip/XML reading, output folder, writing of articles, YAML and
review CSV, segment merging.

The importers build an article in the intermediate model (``intermediate``); ``ArticleWriter`` converts it to
OpenSpecs 1.0 (``convert``) and takes the block ids off (``block_ids``).
"""
from __future__ import annotations

import csv
import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from xml.etree import ElementTree as ET

import yaml

from ..block_ids import numbered, strip_library
from ..intermediate.article import Article, _MetaDumper
from ..intermediate.inline import Segment, Text
from ..intermediate.subsup import escape_spans
from ..scheme import Reference, office_scheme
from ..convert import IMPORT_NAME, ConvertError, convert_import, write_import

MAX_MEMBER = 256 * 1024 * 1024          # refuse absurd (zip-bomb) members
REVIEW_HEADER = ["path", "block", "reason", "excerpt"]
MEDIA_EXT = {".jpg", ".jpeg", ".png", ".gif"}    # image formats copied to media/


@dataclass
class ImportReport:
    articles: int = 0
    review: list[dict] = field(default_factory=list)
    placeholders: int = 0
    tomes: list[str] = field(default_factory=list)


def read_member(zf: zipfile.ZipFile, name: str) -> bytes:
    """Read one zip member in memory, refusing members over ``MAX_MEMBER``."""
    info = zf.getinfo(name)
    if info.file_size > MAX_MEMBER:
        raise ValueError(f"{name}: member too large ({info.file_size} bytes)")
    return zf.read(name)


def check_xml(data: bytes, name: str) -> bytes:
    if b"<!DOCTYPE" in data or b"<!ENTITY" in data:
        raise ValueError(f"{name}: DOCTYPE/ENTITY declarations are not accepted")
    return data


def require_members(zf: zipfile.ZipFile, suffix: str, src: Path) -> None:
    """Refuse a zip without a member of this kind, so that a wrong zip does not replace an earlier import."""
    if not any(n.lower().endswith(suffix) for n in zf.namelist()):
        raise ValueError(f"{src.name}: no {suffix} file in the zip")


def _leaves(rel: PurePosixPath) -> bool:
    """Whether a path, made from the codes of the source, could point outside the output folder."""
    return rel.is_absolute() or "\\" in rel.as_posix() \
        or any(part == ".." or re.match(r"[A-Za-z]:", part) for part in rel.parts)


def parse_xml(zf: zipfile.ZipFile, name: str) -> ET.Element:
    """Parse a zip member with the stdlib parser; DOCTYPE/ENTITY are refused."""
    return ET.fromstring(check_xml(read_member(zf, name), name))


def prepare_out(out_root: Path) -> None:
    """Create ``out_root``; refuse a non-empty folder that holds no ``_scheme.yaml``."""
    if out_root.exists():
        if not out_root.is_dir():
            raise ValueError(f"{out_root} is not a folder")
        if any(out_root.iterdir()) and not (out_root / "_scheme.yaml").exists():
            raise ValueError(f"{out_root} is not empty and holds no _scheme.yaml: refusing to write there")
    out_root.mkdir(parents=True, exist_ok=True)


class ArticleWriter:
    """Writes the articles of an import in format 1.0 and keeps where their blocks came from, for ``_import.csv``."""

    def __init__(self, out_root: Path, report: ImportReport, refs: dict[str, Reference] | None = None):
        self.out, self.report, self.refs = out_root, report, refs or {}
        self.scheme = office_scheme()
        self.rows: dict[str, list[tuple[str, str]]] = {}
        self.written: set[str] = set()

    def write(self, rel: PurePosixPath, article: Article, pending: list[tuple], ids: dict[int, str]) -> None:
        """Write one article; ``pending``: its review rows as (block, reason, excerpt), ``ids``: the id of each block.
        A row about a block that became part of a measurement names the block of the measurement. An article that has
        no form in 1.0, or whose path leaves the output folder, is not written, and a review row says so."""
        path = rel.as_posix()
        moved: dict[str, str] = {}
        try:
            if _leaves(rel):
                raise ConvertError(f"the code gives a path outside the output folder: {path}")
            text, rows, moved, doubt = convert_import(article, self.scheme, self.refs)
        except ConvertError as e:
            self.report.review.append({"path": path, "block": "", "reason": "article-write-failed",
                                       "excerpt": " ".join(str(e).split())[:200]})
        else:
            target = self.out / Path(*rel.parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8", newline="\n")
            self.report.articles += 1
            self.written.add(path)
            if rows:
                self.rows[path] = rows
            if doubt:
                self.report.review.append({"path": path, "block": "", "reason": "measure-unsettled", "excerpt": doubt})
        for block, reason, excerpt in pending:
            b = ids.get(id(block), "")
            self.report.review.append({"path": path, "block": moved.get(b, b), "reason": reason, "excerpt": excerpt})

    def finish(self) -> None:
        """Write ``_import.csv``, beside the rows that an import of other parts left there, take the block ids off
        what was written, unless a link points to one, and name the blocks of the rows by their number. Call it
        before ``_review.csv`` is written."""
        write_import(self.out / IMPORT_NAME, self.rows)
        known = strip_library(self.out, only=self.written).numbers
        for row in self.report.review:
            if row["path"] in known:
                row["block"] = numbered(row["block"], known[row["path"]])


def dump_yaml(data, path: Path) -> None:
    text = yaml.dump(data, Dumper=_MetaDumper, sort_keys=False, allow_unicode=True, width=10**9)
    path.write_text(text, encoding="utf-8", newline="\n")


def write_review(rows: list[dict], path: Path) -> None:
    with open(path, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=REVIEW_HEADER, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def merge_texts(segs: list[Segment]) -> list[Segment]:
    """Drop empty Text segments and join adjacent ones."""
    out: list[Segment] = []
    for s in segs:
        if isinstance(s, Text):
            if not s.text:
                continue
            if out and isinstance(out[-1], Text):
                out[-1] = Text(out[-1].text + s.text)
                continue
        out.append(s)
    return out


# Unicode sub/superscript characters; a run is mapped only when all its characters have one
_SUB_MAP = str.maketrans({**{str(d): chr(0x2080 + d) for d in range(10)},
                          "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
                          **dict(zip("aehijklmnoprstuvx", "ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ"))})
_SUP_MAP = str.maketrans({"0": "⁰", "1": "¹", "2": "²", "3": "³",
                          **{str(d): chr(0x2070 + d) for d in range(4, 10)},
                          "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
                          **dict(zip("abcdefghijklmnoprstuvwxyz", "ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ")),
                          **dict(zip("ABDEGHIJKLMNOPRTUVW", "ᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁⱽᵂ"))})


def script(text: str, vert: str) -> str:
    """Sub/superscript text as Unicode sub/superscript characters when every
    character has one (spaces kept), otherwise unchanged."""
    table = _SUB_MAP if vert == "sub" else _SUP_MAP if vert == "sup" else None
    if table is None:
        return text
    if all(ch.isspace() or ord(ch) in table for ch in text):
        return text.translate(table)
    return text


_MD_ESC = re.compile(r"\\(?=[!-/:-@\[-`{-~])|[*`]|(?<![^\W_])_|_(?![^\W_])")


_URL = re.compile(r"(?:https?://|www\.)\S+")


def md_escape(text: str) -> str:
    """Source text with the characters that Markdown reads as emphasis or code
    escaped: ``*``, a backtick, an ``_`` not inside a word (so URLs keep theirs)
    and a backslash before punctuation. Bare URLs (``https?://`` or ``www.``
    up to the next blank) are left verbatim. A ``~`` or ``^`` is escaped only where two
    of them would read as a sub- or superscript (``1~230 V`` stays as it is)."""
    esc = lambda t: escape_spans(_MD_ESC.sub(lambda m: "\\" + m.group(0), t))
    out, pos = [], 0
    for m in _URL.finditer(text):
        out.append(esc(text[pos:m.start()]))
        out.append(m.group(0))
        pos = m.end()
    out.append(esc(text[pos:]))
    return "".join(out)


def md_emphasis(text: str, fmts: list[int]) -> str:
    """Text with bold/italic runs wrapped in ``**`` and ``*`` (``fmts``: one per
    character, bit 1 bold, bit 2 italic); blanks stay outside the markers.
    Literal emphasis characters in the text are escaped (``md_escape``)."""
    out: list[str] = []
    i, n = 0, len(text)
    while i < n:
        j = i
        while j < n and fmts[j] == fmts[i]:
            j += 1
        chunk = md_escape(text[i:j])
        mk = {1: "**", 2: "*", 3: "***"}.get(fmts[i], "")
        if mk and chunk.strip():
            lead = len(chunk) - len(chunk.lstrip())
            trail = len(chunk) - len(chunk.rstrip())
            chunk = chunk[:lead] + mk + chunk.strip() + mk + chunk[len(chunk) - trail:]
        out.append(chunk)
        i = j
    return "".join(out)


# ---------------------------------------------------------------- w:sym characters

# Adobe Symbol encoding, 0x20-0xFE (Word writes it as private-use F020-F0FE)
_SYMBOL = dict(zip(range(0x20, 0x7F), (
    " !∀#∃%&∋()∗+,−./0123456789:;<=>?"
    "≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_"
    "‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼")))
_SYMBOL.update(zip(range(0xA0, 0xFF), (
    "€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵"
    "ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓"
    "◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪\x00〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭")))
del _SYMBOL[0xF0]                       # the Apple logo slot: no Unicode character
# the Wingdings glyphs found in specification texts (bullets, ticks, arrows)
_WINGDINGS = {0x6C: "●", 0x6E: "■", 0x6F: "□", 0x71: "❑", 0x75: "◆", 0x76: "❖", 0x9F: "•",
              0xA7: "▪", 0xA8: "◻", 0xD8: "➢", 0xE8: "➔", 0xFB: "✗", 0xFC: "✓", 0xFD: "☒", 0xFE: "☑"}
_SYM_FONTS = {"symbol": _SYMBOL, "mt symbol": _SYMBOL, "wingdings": _WINGDINGS}


def sym_char(font: str | None, char: str | None) -> str | None:
    """The Unicode character for a ``<w:sym w:font=… w:char=…>``, or None when
    unknown. Symbol-font code points (``F0A3``, or ``00A3``) go through the
    Symbol table; a code point outside the private-use area is itself."""
    try:
        code = int(char or "", 16)
    except ValueError:
        return None
    table = _SYM_FONTS.get((font or "").strip().lower())
    low = code - 0xF000 if 0xF000 <= code <= 0xF0FF else code
    if table is not None:
        return table.get(low)
    if 0x20 <= code < 0xE000 or 0xF8FF < code <= 0xEFFFF:
        return chr(code)
    return None


def font_text(font: str | None, text: str, ascii_only: bool = False) -> tuple[str, list[str]]:
    """Text of a run as the reader sees it: characters typed in a symbol font
    (Symbol, MT Symbol, Wingdings) go through that font's table, and
    private-use characters (U+E000-U+F8FF) of any other font are unknown. Returns
    (text, unknown codes); an unknown character becomes ``[symbool FONT CODE]``.
    ``ascii_only``: only 0x20-0x7E (and F020-F0FF) go through the symbol table and
    other characters are taken as Unicode (DOCA text, where a no-break space in a
    Symbol run is a space, not the euro slot 0xA0)."""
    table = _SYM_FONTS.get((font or "").strip().lower())
    if table is None and not any(0xE000 <= ord(ch) <= 0xF8FF for ch in text):
        return text, []
    out: list[str] = []
    unknown: list[str] = []
    for ch in text:
        code = ord(ch)
        if 0xE000 <= code <= 0xF8FF and not 0xF000 <= code <= 0xF0FF:
            unknown.append(f"{code:04X}")
            out.append(f"[symbool {font or '?'} {code:04X}]")
            continue
        pua = 0xF000 <= code <= 0xF0FF
        low = code - 0xF000 if pua else code
        limit = 0x7F if ascii_only else 0x100
        if (table is not None and low < limit) or pua:
            mapped = table.get(low) if table is not None else (" " if low == 0x20 else None)
            if mapped is None and not pua and not ch.isprintable():
                mapped = ch                 # tabs, line breaks
            if mapped is None:
                unknown.append(f"{code:04X}")
                mapped = f"[symbool {font or '?'} {code:04X}]"
            out.append(mapped)
        else:
            out.append(ch)
    return "".join(out), unknown
