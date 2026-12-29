# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""BBW importer: Flemish Standaardbestek bouwkunde (DOCX per part + XLSX
article list) -> OpenSpecs articles.

Vlaanderen publishes the BBW as one zip holding one DOCX per part ("Deel 0"
to "Deel 9") and, separately, an XLSX article list (columns Kop, Hfdstk,
Rubriek, Artikel, kop 1-5, meetchar, meetcode). Both are read in memory with
:mod:`zipfile`, :mod:`xml.etree.ElementTree` and openpyxl (read-only); nothing
is extracted or executed, and any XML member carrying a DOCTYPE or ENTITY
declaration is refused.

Mapping:

* **Articles** are the XLSX rows plus every DOCX heading 1-5 that carries a
  code. The code is the one typed in the heading (BBW numbering is not
  consecutive, so nothing is derived from position) and is cross-checked
  with the list: a row with no DOCX heading is written with its title and
  measure only (``text-missing``); a heading with no row is written from the
  DOCX (``not-in-list``); a title, level or measurement mismatch gives a row.
  ``id: bbw:<code>``; file ``<hh>-<d>/<code with hyphens>.nl.md`` where
  ``hh`` is the chapter and ``d`` the first digit of the second level
  (``30.13.130`` -> ``30-1/30-13-130.nl.md``); level-1 chapters sit at the
  root. ``parent`` is the nearest code of a lower level whose code (trailing
  zeros of its last level dropped) prefixes this one.
* **kind** is ``general`` for chapters (level 1), "… - algemeen" titles and
  level 2-3 headings without a measurement; ``article`` for levels 4-5 and
  for any heading with a measurement (``meetchar``).
* **Measure** comes from the list (``meetchar`` -> nature via the scheme
  aliases FH/VH/SOG/GP/PM/TVS; ``meetcode`` -> unit key). A "meetcode:" line
  in the Meting rubric becomes the entry's ``code`` when there is one entry.
* **Rubrics**: heading 6 (Omschrijving -> scope, Materiaal(en) -> materials,
  Uitvoering -> execution, Keuring -> controls, Meting -> measure, Toepassing
  -> location; "Keuring & onderhoud" -> controls and "Materiaal & Uitvoering"
  -> materials, each with a review row); heading 8 (Specificaties ->
  materials.general, Aanvullende specificaties -> materials.extra,
  Aanvullende uitvoeringsvoorschriften -> execution.extra, Prestatiecriteria
  -> materials.performance). A "(te schrappen …)" sub-rubric puts each of
  its paragraphs (with its deeper sub-items) in its own ``:::optional`` div;
  a heading 7/9 there gets a div of its own.
  Unknown titles become ``x-<slug>`` rubrics with a review row. Heading 7 is
  kept as a bold paragraph.
* **Inline**: runs in character style Keuze-blauw (or an inline blue colour)
  holding a spaced `` / `` become ``{choice#cN}`` with no default (the BBW
  has no default marker); a bare "…"/"..." option is the manual-input marker
  and is dropped. "…" or "..." elsewhere becomes ``{fill#fN: }``, except an
  "etc." ellipsis (right after a comma, not glued to what follows), which
  stays text. "(ofwel)" paragraphs form one ``:::variant`` group; each variant
  runs over the following, more indented paragraphs (a table or figure does
  not end it), and up to the next "(ofwel)" at its own depth when only
  tables, figures or deeper text come between. Several
  "(ofwel)" markers inside one paragraph become a choice. ``w:sym`` and text
  in a Symbol/Wingdings font are mapped to Unicode (unknown ones give a
  ``[symbool …]`` placeholder and a row). Direct bold/italic -> ``**``/``*``;
  literal ``*``, backticks and word-edge ``_`` are escaped.
* **Blocks**: bulleted styles become list items (nested levels flattened),
  other paragraphs become paragraphs, tables become pipe tables (cell text).
  A PNG/JPEG/GIF drawing alone in its paragraph is copied to ``media/`` as a
  figure; any other drawing or embedded object becomes the text
  "[figuur niet overgenomen]" with a ``figure-dropped`` row.
  Table-of-contents paragraphs (``PAGEREF``, ``toc N`` styles) are skipped.

Never silently: anything guessed or not matched goes to ``_review.csv``
(``path,block,reason,excerpt``); if the inline writer refuses a block, the
block falls back to its plain escaped text with a review row.
"""
from __future__ import annotations

import io
import posixpath
import re
import unicodedata
import zipfile
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path, PurePosixPath
from xml.etree import ElementTree as ET

from ..intermediate.article import (
    Article,
    ArticleError,
    Block,
    Div,
    Rubric,
    parse_article,
)
from ..index import build_index
from ..intermediate.inline import (
    Choice,
    Fill,
    InlineError,
    Option,
    Segment,
    Text,
    parse_inline,
    write_inline,
)
from ..scheme import nature_key
from ..intermediate.subsup import escape_spans, plain_value
from .common import (
    ArticleWriter,
    MEDIA_EXT,
    ImportReport,
    check_xml,
    dump_yaml,
    font_text,
    md_emphasis,
    md_escape,
    merge_texts,
    parse_xml,
    prepare_out,
    read_member,
    script,
    sym_char,
    require_members,
    write_review,
)

__all__ = ["ImportReport", "import_bbw", "measure_entries"]

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_PKG_REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
_V = "{urn:schemas-microsoft-com:vml}"
_MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
_FIGURE_TAGS = {_W + "drawing", _W + "object", _W + "pict"}
FIGURE_PLACEHOLDER = "[figuur niet overgenomen]"

_HEAD_CODE_RE = re.compile(r"^\s*(\d{2}\.(?:\d{2}\.(?:\d{3}\.(?:[A-Z]\.)?)?)?)(?=\s|$)")
_PART_RE = re.compile(r"Deel[_\- ]?(\d)", re.I)
_HEADING_STYLE = re.compile(r"^(?:heading|kop)\s*(\d)$", re.I)
_MARKER_RE = re.compile(r"\(\s*ofwel\s*\)", re.I)
_MARKER_ONLY_RE = re.compile(r"^\s*\(?\s*ofwel\s*\)?\s*:?\s*$", re.I)
_SLASH_RE = re.compile(r"\s+/\s*|\s*/\s+")
_ELLIPSIS_RE = re.compile(r"…|\.{3,}")
_ELLIPSIS_ONLY = re.compile(r"^[\s.…]*$")
_TRAILING_ELLIPSIS = re.compile(r"\s+(?:…|\.{3,})$")
_LINE_START_ESC = re.compile(r"(#|\||:::|!\[|\^b\d)")
_BLUE = {"0000ff", "0033cc"}

# paragraph depth used to decide how far an "(ofwel)" variant or an optional item runs
_DEPTH = {
    "body text indent": 1, "platte tekst met opsomming": 1, "list paragraph": 1,
    "ofwel inspringen": 1.5, "body text indent 2": 2, "ofwel inspringen 2": 2.5,
    "body text indent 3": 3,
}

_UNITS = {
    "st": "st", "stuk": "st", "stuks": "st", "m": "m", "lm": "lm", "m1": "m",
    "m2": "m2", "m²": "m2", "m3": "m3", "m³": "m3", "dm2": "dm2", "dm²": "dm2", "dm3": "dm3", "dm³": "dm3",
    "kg": "kg", "ton": "t", "t": "t", "maand": "ma", "dag": "d", "uur": "u", "week": "w",
    "l": "l", "km": "km", "cm": "cm", "ha": "ha",
}

# heading 6 titles (normalised) -> (key, review reason or None)
_H6 = {
    "omschrijving": ("scope", None),
    "materiaal": ("materials", None),
    "materialen": ("materials", None),
    "uitvoering": ("execution", None),
    "keuring": ("controls", None),
    "meting": ("measure", None),
    "toepassing": ("location", None),
    "keuring & onderhoud": ("controls", "maintenance-suggested"),
}
_H6_MAT_EXEC = re.compile(r"^materia(?:al|len) (?:&|en) uitvoering$")


@dataclass
class _Row:
    code: str
    level: int
    title: str
    meetchar: str | None
    meetcode: str | None
    row: int


@dataclass
class _Para:
    s: str                      # text
    k: list[str]                # per-character kind: "" plain, "k" keuze, "o" ofwel char, "m" MeetChar
    style: str
    item: bool
    heading: int = 0
    table: list[list[str]] | None = None
    span: bool = False
    optional: bool = False      # set when filed under a "(te schrappen …)" sub-rubric
    f: list[int] | None = None  # per-character format: bit 1 bold, bit 2 italic (None: plain)
    notes: list[tuple[str, str]] = field(default_factory=list)   # review rows (reason, excerpt)
    figure: tuple[str, str, bytes] | None = None                 # (media file name, alt, bytes)
    figs: list[tuple[str, str, bytes | None, str]] = field(default_factory=list)  # drawings read

    @property
    def depth(self) -> float:
        if self.table is not None or self.heading or self.figure is not None:
            return 0
        return _DEPTH.get(self.style.lower(), 1 if self.item else 0)

    @property
    def is_block(self) -> bool:
        """A table or a figure: never text, never a variant marker."""
        return self.table is not None or self.figure is not None

    @property
    def fmts(self) -> list[int]:
        return self.f if self.f is not None else [0] * len(self.s)

    @property
    def plain(self) -> str:
        return re.sub(r"\s+", " ", self.s).strip()


@dataclass
class _Node:
    code: str
    level: int
    title: str
    meetchar: str
    part: str
    paras: list[_Para] = field(default_factory=list)


# ---------------------------------------------------------------- helpers


def _norm(t: str) -> str:
    t = unicodedata.normalize("NFKC", t).replace("\xa0", " ")
    t = re.sub(r"\s+", " ", t).strip().lower()
    return t.rstrip(" :.,;").strip()


def _norm_title(t: str) -> str:
    t = _norm(re.sub(r"[‐-―]", "-", t))
    return re.sub(r"\s*/\s*", "/", re.sub(r"\s*-\s*", " - ", t))


def _slug(t: str) -> str:
    s = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:40] or "rubriek"


def _clean(t: str) -> str:
    return re.sub(r"\s+", " ", t).strip()


def _excerpt(t: str) -> str:
    return _clean(t)[:160]


def _level_of(code: str) -> int:
    parts = code.split(".")
    if len(parts) == 1:
        return 1
    if len(parts) == 2:
        return 2 if parts[1].endswith("0") else 3
    if len(parts) == 3:
        return 4 if parts[2].endswith("00") else 5
    return 5


def _prefix(code: str) -> str:
    parts = code.split(".")
    if len(parts) == 1:
        return code + "."
    return ".".join(parts[:-1] + [parts[-1].rstrip("0")])


def _stem_path(code: str) -> PurePosixPath:
    stem = code.replace(".", "-")
    parts = code.split(".")
    if len(parts) == 1:
        return PurePosixPath(f"{stem}.nl.md")
    return PurePosixPath(f"{parts[0]}-{parts[1][0]}") / f"{stem}.nl.md"


def _natures(text: str | None) -> tuple[list[str], list[str]]:
    keys: list[str] = []
    bad: list[str] = []
    for tok in re.split(r"[/|,]|\bof\b", text or ""):
        tok = tok.strip()
        if not tok:
            continue
        try:
            key = nature_key(tok)
        except KeyError:
            bad.append(tok)
            continue
        if key not in keys:
            keys.append(key)
    return keys, bad


def _units(text: str | None) -> tuple[list[str], list[str]]:
    keys: list[str] = []
    bad: list[str] = []
    for tok in re.split(r"/|\bof\b", text or ""):
        tok = tok.strip()
        if not tok:
            continue
        key = _UNITS.get(tok.lower())
        if key is None:
            bad.append(tok)
        elif key not in keys:
            keys.append(key)
    return keys, bad


def measure_entries(meetchar: str | None, meetcode: str | None) -> tuple[list[dict], list[str]]:
    """List columns ``meetchar`` (``FH``, ``FH/VH``, ``SOG``…) and ``meetcode``
    (the unit: ``m3``, ``st``, ``ton``…) -> (front-matter entries, review reasons).

    PM without a unit means nothing to measure: no entry and no reason."""
    reasons: list[str] = []
    natures, bad_n = _natures(meetchar)
    if bad_n:
        reasons.append("measure-nature-unknown")
    if not natures:
        return [], reasons
    units, bad_u = _units(meetcode)
    if bad_u:
        return [], reasons + ["measure-unit-unknown"]
    if not units:
        if all(n == "PM" for n in natures):
            return [], reasons
        return [], reasons + ["measure-unit-missing"]
    if len(natures) > 1:
        reasons.append("measure-multiple-natures")
    if len(units) > 1:
        reasons.append("measure-multiple-units")
    return [{"unit": u, "nature": n} for u in units for n in natures], reasons


def _heading_measure(text: str) -> tuple[set[str], set[str]]:
    """``|FH|m3`` / ``|SOG| of |FH|m2`` -> (nature keys, unit keys) as written."""
    toks = [t for t in re.split(r"[|\s/]+|\bof\b", text) if t.strip()]
    natures: set[str] = set()
    units: set[str] = set()
    for t in toks:
        m = re.match(r"(SOG|FH|VH|PM|TVS|GP|TP)(.*)$", t, re.I)
        nat, rest = (m[1], m[2]) if m else ("", t)
        if nat:
            try:
                natures.add(nature_key(nat))
            except KeyError:
                units.add(nat)
        if rest:
            units.add(_UNITS.get(rest.lower(), rest))
    return natures, units


# ---------------------------------------------------------------- reading the list


def _check_package(data: bytes, name: str) -> None:
    """Refuse an XLSX whose XML parts declare a DOCTYPE or entities, or hold huge members."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for info in z.infolist():
            if info.filename.endswith((".xml", ".rels")):
                check_xml(read_member(z, info.filename), f"{name}:{info.filename}")


def _read_list(xlsx: Path, review) -> list[_Row]:
    import openpyxl

    data = xlsx.read_bytes()
    _check_package(data, xlsx.name)
    wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        ws = wb.worksheets[0]
        it = ws.iter_rows(values_only=True)
        header = [str(h or "").strip().lower() for h in next(it, ())]

        def col(name: str) -> int:
            if name not in header:
                raise ValueError(f"{xlsx.name}: column {name!r} not found in {header}")
            return header.index(name)

        c_kop, c_rub, c_art = col("kop"), col("rubriek"), col("artikel")
        c_titles = [col(f"kop {i}") for i in range(1, 6)]
        c_char, c_code = col("meetchar"), col("meetcode")
        rows: list[_Row] = []
        seen: set[str] = set()
        for n, r in enumerate(it, start=2):
            r = list(r) + [None] * (len(header) - len(r))

            def cell(i):
                v = r[i]
                return None if v is None or str(v).strip() == "" else str(v).strip()

            raw = cell(c_art)
            if raw is None and cell(c_rub):
                raw = cell(c_rub)
                review("list-code-from-rubriek", f"row {n}: Artikel empty, code {raw} taken from Rubriek",
                       raw.rstrip("."))
            if raw is None:
                if any(cell(i) for i in range(len(header))):
                    review("list-row-invalid", f"row {n}: no code")
                continue
            code = raw.rstrip(".")
            if not _HEAD_CODE_RE.match(code + ".") or _HEAD_CODE_RE.match(code + ".")[1] != code + ".":
                review("list-row-invalid", f"row {n}: code {raw!r} not in the BBW pattern")
                continue
            if code in seen:
                review("list-duplicate", f"row {n}: code {code} listed twice", code)
                continue
            seen.add(code)
            titles = [(i + 1, cell(c)) for i, c in enumerate(c_titles) if cell(c)]
            title = titles[0][1] if titles else ""
            col_level = titles[0][0] if titles else None
            kop = cell(c_kop)
            level = int(kop) if kop and kop.isdigit() else None
            if level is None:
                level = col_level or _level_of(code)
                review("list-level-inferred", f"row {n}: {code} Kop empty, level {level} from the title column", code)
            elif col_level is not None and col_level != level:
                review("list-level-mismatch", f"row {n}: {code} Kop {level} but title in column kop {col_level}",
                       code)
            rows.append(_Row(code, level, title, cell(c_char), cell(c_code), n))
        return rows
    finally:
        wb.close()


# ---------------------------------------------------------------- reading the DOCX


class _Docx:
    def __init__(self, data: bytes, name: str):
        self.name = name
        self.zf = zipfile.ZipFile(io.BytesIO(data))
        names = set(self.zf.namelist())
        self.styles: dict[str, str] = {}
        self.style_num: dict[str, bool] = {}
        if "word/styles.xml" in names:
            st = parse_xml(self.zf, "word/styles.xml")
            based: dict[str, str] = {}
            own_num: dict[str, bool | None] = {}
            for s in st.iter(_W + "style"):
                sid = s.get(_W + "styleId") or ""
                nm = s.find(_W + "name")
                self.styles[sid] = nm.get(_W + "val") if nm is not None else sid
                b = s.find(_W + "basedOn")
                if b is not None:
                    based[sid] = b.get(_W + "val") or ""
                num = s.find(f"{_W}pPr/{_W}numPr/{_W}numId")
                own_num[sid] = None if num is None else (num.get(_W + "val") or "0") != "0"
            for sid in self.styles:
                cur, seen, val = sid, set(), False
                while cur and cur not in seen:
                    seen.add(cur)
                    if own_num.get(cur) is not None:
                        val = bool(own_num[cur])
                        break
                    cur = based.get(cur, "")
                self.style_num[sid] = val
        self.links: dict[str, str] = {}
        self.targets: dict[str, str] = {}
        if "word/_rels/document.xml.rels" in names:
            for r in parse_xml(self.zf, "word/_rels/document.xml.rels").iter(_PKG_REL + "Relationship"):
                if r.get("TargetMode") == "External":
                    self.links[r.get("Id") or ""] = r.get("Target") or ""
                else:
                    self.targets[r.get("Id") or ""] = r.get("Target") or ""
        self.names = names
        self.part = _part_of(name) or "x"
        self.doc = parse_xml(self.zf, "word/document.xml")

    def paragraphs(self):
        body = self.doc.find(_W + "body")
        if body is None:
            return
        yield from self._blocks(body)

    def _blocks(self, el: ET.Element):
        for child in el:
            tag = child.tag
            if tag == _W + "p":
                p = self._para(child)
                if p is not None:
                    yield from self._split_figures(p)
            elif tag == _W + "tbl":
                yield self._table(child)
            elif tag in (_W + "sdt", _W + "sdtContent", _W + "customXml"):
                yield from self._blocks(child.find(_W + "sdtContent") if tag == _W + "sdt" else child)

    def _split_figures(self, p: _Para):
        """A paragraph holding only drawings becomes one paragraph per drawing:
        a figure when its image can be copied, else the placeholder text."""
        figs = p.figs
        if not figs:
            yield p
            return
        if p.s.replace(FIGURE_PLACEHOLDER, "").strip() or p.heading:
            for fig in figs:                # drawings inside text: placeholder in place
                p.notes.append(("figure-dropped", fig[3] or "drawing inside a text paragraph"))
            yield p
            return
        for media, alt, data, why in figs:
            if data is not None:
                yield _Para("", [], "figure", False, figure=(media, alt, data))
            else:
                yield _Para(FIGURE_PLACEHOLDER, [""] * len(FIGURE_PLACEHOLDER), p.style, p.item,
                            notes=[("figure-dropped", why)])

    def _figure(self, el: ET.Element) -> tuple[str, str, bytes | None, str]:
        """(media name, alt, image bytes or None, why it is not copied) of a drawing/object."""
        if el.tag == _W + "object" or el.find(f".//{_V}imagedata") is not None and \
                any(x.tag.endswith("OLEObject") for x in el.iter()):
            return "", "", None, "embedded object (OLE) not imported"
        rid = ""
        for x in el.iter():
            if x.tag == _A + "blip":
                rid = x.get(_REL + "embed") or x.get(_REL + "link") or ""
            elif x.tag == _V + "imagedata":
                rid = x.get(_REL + "id") or ""
            if rid:
                break
        alt = "figuur"                 # Word's own descriptions are generated ("Afbeelding met tekst, …")
        target = self.targets.get(rid, "")
        if not target:
            return "", alt, None, f"drawing without an image part ({rid or 'no relationship'})"
        member = posixpath.normpath(target.lstrip("/") if target.startswith("/") else "word/" + target)
        ext = PurePosixPath(member).suffix.lower()
        if member not in self.names:
            return "", alt, None, f"{target}: image part missing"
        if ext not in MEDIA_EXT:
            return "", alt, None, f"{target}: {ext.lstrip('.') or 'unknown'} image not copied"
        return f"bbw-deel{self.part}-{PurePosixPath(member).name}", alt, read_member(self.zf, member), ""

    def _style(self, p: ET.Element) -> tuple[str, str]:
        ps = p.find(f"{_W}pPr/{_W}pStyle")
        sid = (ps.get(_W + "val") or "") if ps is not None else ""
        if not sid:
            return "", "-"
        return sid, self.styles.get(sid, sid)

    def _para(self, p: ET.Element) -> _Para | None:
        sid, style = self._style(p)
        if style.lower().startswith("toc") or style in ("header", "TOC Heading"):
            return None
        chars: list[str] = []
        kinds: list[str] = []
        fmts: list[int] = []
        notes: list[tuple[str, str]] = []
        figs: list[tuple[str, str, bytes | None, str]] = []
        toc = False

        def add(text: str, kind: str, fmt: int = 0) -> None:
            chars.append(text)
            kinds.extend([kind] * len(text))
            fmts.extend([fmt] * len(text))

        def figure(el: ET.Element) -> None:
            figs.append(self._figure(el))
            add(FIGURE_PLACEHOLDER, "")

        def run_child(x: ET.Element, kind: str, vert: str, fmt: int, font: str = "") -> None:
            nonlocal toc
            if x.tag == _W + "t":
                text, unknown = font_text(font, x.text or "")
                notes.extend(("symbol-unknown", f"{font or '?'} {code}") for code in unknown)
                add(script(text, vert), kind, fmt)
            elif x.tag in (_W + "tab", _W + "ptab"):
                add("\t", kind)
            elif x.tag in (_W + "br", _W + "cr"):
                add("\n", "")
            elif x.tag == _W + "noBreakHyphen":
                add("-", kind, fmt)
            elif x.tag == _W + "sym":
                font, code = x.get(_W + "font") or "", x.get(_W + "char") or ""
                ch = sym_char(font, code)
                if ch is None:
                    ch = f"[symbool {font} {code}]"
                    notes.append(("symbol-unknown", f"{font} {code}"))
                add(ch, kind, fmt)
            elif x.tag in _FIGURE_TAGS:
                figure(x)
            elif x.tag == _MC + "AlternateContent":
                for alt in x:               # the first branch only (Choice, else Fallback)
                    for y in alt:
                        run_child(y, kind, vert, fmt, font)
                    break
            elif x.tag == _W + "instrText":
                if re.search(r"\b(PAGEREF|TOC)\b", x.text or ""):
                    toc = True

        def runs(el: ET.Element) -> None:
            for c in el:
                t = c.tag
                if t == _W + "r":
                    kind, vert, fmt = self._run_kind(c)
                    rf = c.find(f"{_W}rPr/{_W}rFonts")
                    font = (rf.get(_W + "ascii") or rf.get(_W + "hAnsi") or "") if rf is not None else ""
                    for x in c:
                        run_child(x, kind, vert, fmt, font)
                elif t == _W + "hyperlink":
                    before = sum(len(x) for x in chars)
                    runs(c)
                    url = self.links.get(c.get(_REL + "id") or "", "")
                    label = "".join(chars)[before:]
                    if url and url not in label:
                        add(f" ({url})", "")
                elif t in (_W + "ins", _W + "smartTag", _W + "fldSimple", _W + "customXml"):
                    runs(c)
                elif t == _W + "sdt":
                    sc = c.find(_W + "sdtContent")
                    if sc is not None:
                        runs(sc)
                elif t in _FIGURE_TAGS:
                    figure(c)

        runs(p)
        if toc:
            return None
        s = "".join(chars)
        m = _HEADING_STYLE.match(style)
        heading = int(m[1]) if m else 0
        num = p.find(f"{_W}pPr/{_W}numPr/{_W}numId")
        if num is not None:
            item = (num.get(_W + "val") or "0") != "0"
        else:
            item = self.style_num.get(sid, False)
        # drawings are resolved by _split_figures (paragraphs) or _table (cells)
        return _Para(s, kinds, style, item and not heading, heading,
                     f=fmts if any(fmts) else None, notes=notes, figs=figs)

    @staticmethod
    def _on(el: ET.Element | None) -> bool:
        return el is not None and (el.get(_W + "val") or "true").lower() not in ("0", "false", "off", "none")

    def _run_kind(self, r: ET.Element) -> tuple[str, str, int]:
        """(kind, vertical alignment, format bits) of a run; format is the run's
        own bold (1) / italic (2), not inherited from its style."""
        rpr = r.find(_W + "rPr")
        if rpr is None:
            return "", "", 0
        vert = ""
        va = rpr.find(_W + "vertAlign")
        if va is not None:
            v = va.get(_W + "val") or ""
            vert = "sup" if v == "superscript" else "sub" if v == "subscript" else ""
        fmt = (1 if self._on(rpr.find(_W + "b")) else 0) | (2 if self._on(rpr.find(_W + "i")) else 0)
        rs = rpr.find(_W + "rStyle")
        if rs is not None:
            name = self.styles.get(rs.get(_W + "val") or "", rs.get(_W + "val") or "").lower()
            if name.startswith("keuze"):
                return "k", vert, fmt
            if name.startswith("ofwel"):
                return "o", vert, fmt
            if name.startswith("meetchar"):
                return "m", vert, fmt
        col = rpr.find(_W + "color")
        if col is not None and (col.get(_W + "val") or "").lower() in _BLUE:
            return "b", vert, fmt
        return "", vert, fmt

    def _table(self, tbl: ET.Element) -> _Para:
        rows: list[list[str]] = []
        notes: list[tuple[str, str]] = []
        span = False
        for tr in tbl.iter(_W + "tr"):
            cells = []
            for tc in tr.findall(_W + "tc"):
                if tc.find(f"{_W}tcPr/{_W}gridSpan") is not None or tc.find(f"{_W}tcPr/{_W}vMerge") is not None:
                    span = True
                texts = []
                for cp in tc.iter(_W + "p"):
                    para = self._para(cp)
                    if para is None:
                        continue
                    texts.append(para.s)
                    notes += para.notes
                    notes += [("figure-dropped", f"in a table cell: {fig[3] or 'image not copied'}")
                              for fig in para.figs]
                cells.append(_clean(" ".join(texts)))
            rows.append(cells)
        return _Para("", [], "table", False, 0, rows, span, notes=notes)


# ---------------------------------------------------------------- per-article conversion


def _table_raw(rows: list[list[str]]) -> str:
    width = max(len(r) for r in rows)
    out = []
    for i, r in enumerate(rows):
        cells = [c.replace("\\", "\\\\").replace("|", "\\|").replace("*", "\\*").replace("`", "\\`")
                 for c in r] + [""] * (width - len(r))
        out.append("| " + " | ".join(cells) + " |")
        if i == 0:
            out.append("|" + "---|" * width)
    return "\n".join(out)


def _is_etc(before: str, after: str) -> bool:
    """An ellipsis meaning "etc.": the last item of a comma list, i.e. right after
    a comma (with or without a space) and not glued to what follows ("….% van").
    After "/", "art.", "nl." or a word it is a fill."""
    return before.rstrip().endswith(",") and not re.match(r"[\w%]", after)


def _plain_segs(segs: list[Segment]) -> str:
    out = []
    for s in segs:
        if isinstance(s, Text):
            out.append(s.text)
        elif isinstance(s, Choice):
            out.append(" / ".join(plain_value(o.label) for o in s.options))
        elif isinstance(s, Fill):
            out.append("…")
    return "".join(out)


class _Art:
    """Per-article state: id counters, rubrics, pending review rows."""

    def __init__(self, path: str):
        self.path = path
        self.c = self.f = self.v = self.x = 0
        self.pending: list[tuple[object, str, str]] = []

    def review(self, reason: str, excerpt: str, block: object = None) -> None:
        self.pending.append((block, reason, _excerpt(excerpt)))

    def fill(self) -> Fill:
        self.f += 1
        return Fill(f"f{self.f}", "")


@dataclass
class _Rub:
    key: str
    title: str
    level: int
    group: str
    optional: bool = False      # the current heading says "(te schrappen …)"
    paras: list[_Para] = field(default_factory=list)
    notes: list[tuple[str, str]] = field(default_factory=list)   # rows for the next paragraph filed

    def add(self, p: _Para) -> None:
        if self.notes:
            p = replace(p, notes=self.notes + p.notes)
            self.notes = []
        self.paras.append(p)


class _Converter:
    """Turns the paragraphs of one node into rubrics, blocks and divs."""

    def __init__(self, art: _Art, scheme_titles: dict[str, str],
                 media: Callable[[str, bytes], str] | None = None):
        self.art = art
        self.titles = scheme_titles
        self.media = media          # (file name, bytes) -> path relative to the output root

    # ------------------------------------------------------------ rubrics

    def rubrics(self, paras: list[_Para]) -> list[Rubric]:
        art = self.art
        rubs: dict[str, _Rub] = {}
        order: list[str] = []
        cur: _Rub | None = None
        group = ""

        def open_rub(key: str, title: str, level: int, optional: bool = False) -> _Rub:
            nonlocal group
            if level == 2:
                group = key
            if key in rubs:
                r = rubs[key]
                # bound to the first block of the appended text
                r.notes.append(("rubric-repeated", f"{title} ({key}) appears twice; text appended to the first"))
                r.optional = optional
                if r.level == 3:
                    group = r.group
                return r
            if level == 3 and "." in key:
                parent = key.split(".")[0]
                if parent in rubs:
                    if rubs[parent].level == 2:
                        group = parent
                else:
                    open_rub(parent, self.titles.get(parent, parent), 2)
            r = _Rub(key, title, level, group if level == 3 else key, optional)
            rubs[key] = r
            order.append(key)
            return r

        for p in paras:
            heading_like = p.heading in (6, 8) or (not p.heading and not p.is_block and self._unstyled_heading(p))
            if heading_like:
                for reason, excerpt in p.notes:
                    art.review(reason, excerpt)
            if p.heading == 6 or (not p.heading and not p.is_block and self._unstyled_heading(p)):
                title = p.plain
                if not title:
                    continue
                key, reason, level = self._h6(title)
                if key is None:
                    art.review("heading-as-text", f"heading 6 kept as text: {title}")
                    if cur is None:
                        cur = open_rub("scope", self.titles["scope"], 2)
                    cur.add(_Para(p.s, p.k, "Body Text", False, f=p.f))
                    continue
                if not p.heading:
                    art.review("heading-unstyled", f"paragraph '{title}' ({p.style}) read as rubric heading")
                if reason:
                    art.review(reason, f"{title} -> {key}")
                cur = open_rub(key, self._title(key, title), level)
            elif p.heading == 8:
                title = p.plain
                if not title:
                    continue
                key, reason, optional = self._h8(title, group)
                if reason:
                    art.review(reason, f"{title} -> {key}")
                # a dotted key always sits under its parent (opened from the key prefix)
                level = 3 if ("." in key or group) else 2
                cur = open_rub(key, self._title(key, title), level, optional)
            elif p.heading in (7, 9) or (1 <= p.heading <= 5):
                if not p.plain:
                    continue
                if cur is None:
                    art.review("text-before-rubric", p.plain)
                    cur = open_rub("scope", self.titles["scope"], 2)
                cur.add(_Para(p.s, ["h"] * len(p.s), "heading", False, optional=cur.optional, notes=p.notes))
            else:
                if not p.is_block and not p.plain:
                    for reason, excerpt in p.notes:
                        art.review(reason, excerpt)
                    continue
                if cur is None:
                    art.review("text-before-rubric", p.plain or ("table" if p.table is not None else "figure"))
                    cur = open_rub("scope", self.titles["scope"], 2)
                cur.add(replace(p, optional=cur.optional))

        for r in rubs.values():         # repeated rubric with nothing appended
            for reason, excerpt in r.notes:
                art.review(reason, excerpt)
        out: list[Rubric] = []
        for key in order:
            r = rubs[key]
            if r.level != 2:
                continue
            for k2 in [r.key] + [k for k in order if rubs[k].level == 3 and rubs[k].group == r.key]:
                rr = rubs[k2]
                out.append(Rubric(rr.key, rr.title, rr.level, [], self._items(rr)))
        for key in order:          # level-3 rubrics with no level-2 rubric above them
            r = rubs[key]
            if r.level == 3 and r.group not in rubs:
                out.append(Rubric(r.key, r.title, 3, [], self._items(r)))
        keep = []
        for r in out:
            if r.items or (r.level == 2 and any(o.items for o in out
                                                if o.level == 3 and rubs[o.key].group == r.key)):
                keep.append(r)
        return keep

    def _title(self, key: str, source_title: str) -> str:
        return self.titles.get(key) or _clean(source_title).rstrip(":").strip() or key

    def _unstyled_heading(self, p: _Para) -> bool:
        if p.item or p.s.strip().endswith(":") or "k" in p.k:
            return False
        t = _norm(p.s)
        return t in _H6 or bool(_H6_MAT_EXEC.match(t))

    def _h6(self, title: str) -> tuple[str | None, str | None, int]:
        t = _norm(title)
        if t in _H6:
            key, reason = _H6[t]
            return key, reason, 2
        if _H6_MAT_EXEC.match(t):
            return "materials", "materials-and-execution", 2
        key8 = self._h8(title, "")[0]
        if not key8.startswith("x-"):
            return key8, "heading-level", 3
        if len(t) > 60 or ". " in title.strip() or title.strip().endswith("."):
            return None, None, 0
        return f"x-{_slug(title)}", "heading-unknown", 2

    def _h8(self, title: str, group: str) -> tuple[str, str | None, bool]:
        t = _norm(title)
        optional = "schrappen" in t
        base = re.sub(r"\s*\(\*\)\s*$", "", t).strip(" :")
        if re.fullmatch(r"specifi?caties?", base):
            return "materials.general", None, False
        if re.match(r"(aanvullende|bijkomende) specifi?ca?ties", base):
            key = "materials.extra"
        elif re.match(r"aanvullende? uitvoeringsvoorschrift", base):
            key = "execution.extra"
        elif re.match(r"aanvullende voorschriften", base):
            key = "execution.extra" if group == "execution" else "materials.extra"
            return key, "heading-ambiguous", optional
        elif base == "prestatiecriteria":
            return "materials.performance", None, False
        else:
            return f"x-{_slug(title)}", "heading-unknown", False
        return key, None if optional else "extra-not-optional", optional

    # ------------------------------------------------------------ blocks and divs

    def _items(self, r: _Rub) -> list[Block | Div]:
        paras = r.paras
        items: list[Block | Div] = []
        last_variant = False
        i, n = 0, len(paras)
        while i < n:
            p = paras[i]
            if self._ofwel_start(p):
                mark = len(self.art.pending)
                if last_variant:
                    self.art.review("variant-groups-adjacent", p.plain)
                group: list[list[_Para]] = []
                while i < n and self._ofwel_start(paras[i]):
                    start = paras[i]
                    body = [start]
                    marker_only = bool(_MARKER_ONLY_RE.match(start.s))
                    i += 1
                    while i < n and not self._ofwel_start(paras[i]) and paras[i].heading == 0 and \
                            (marker_only or paras[i].depth > start.depth or
                             (paras[i].is_block and self._deeper_after(paras, i, start.depth))):
                        body.append(paras[i])
                        i += 1
                    nxt = self._next_marker(paras, i, start.depth)
                    if nxt is not None:     # a table or same-level text before the next "(ofwel)"
                        body += paras[i:nxt]
                        i = nxt
                    group.append(body)
                if len(group[-1]) > 1 and not _MARKER_ONLY_RE.match(group[-1][0].s):
                    self.art.review("variant-end-uncertain", " / ".join(x.plain for x in group[-1])[:160])
                if group[0][0].optional:
                    self.art.review("variant-in-optional", group[0][0].plain)
                if len(group) == 1:
                    self.art.review("variant-single", group[0][0].plain)
                nxt = self._next_marker(paras, i, group[-1][0].depth, loose=True)
                if nxt is not None:     # same-depth text, then another "(ofwel)": one group or two?
                    self.art.review("variant-split", f"{group[-1][0].plain} / {paras[i].plain}")
                divs = [self._variant(body) for body in group]
                items += divs
                self._bind(mark, divs[0].blocks[0])
                last_variant = True
                continue
            last_variant = False
            if p.optional:
                body = [p]
                i += 1
                heading = bool(p.k) and all(x == "h" for x in p.k)    # its own div; items stay optional each
                while not heading and i < n and not self._ofwel_start(paras[i]) and paras[i].heading == 0 and \
                        paras[i].depth > p.depth:
                    body.append(paras[i])
                    i += 1
                blocks = [b for b in (self._block(x) for x in body) if b is not None]
                if blocks:
                    self.art.x += 1
                    items.append(Div("optional", f"x{self.art.x}", {}, blocks))
                continue
            b = self._block(p)
            if b is not None:
                items.append(b)
            i += 1
        return items

    def _next_marker(self, paras: list[_Para], i: int, depth: float, loose: bool = False) -> int | None:
        """Index of the next "(ofwel)" at ``depth`` when only tables, figures and
        deeper text come before it; a paragraph at the same depth ends the variant.
        ``loose`` also crosses same-depth text not ending in ":" (to flag a split)."""
        for j in range(i, len(paras)):
            q = paras[j]
            if q.heading or (q.k and all(x == "h" for x in q.k)):
                return None
            if self._ofwel_start(q):
                return j if q.depth == depth and j > i else None
            if q.is_block:
                continue
            if q.depth < depth or (q.depth == depth and (not loose or q.plain.endswith(":"))):
                return None
        return None

    def _deeper_after(self, paras: list[_Para], i: int, depth: float) -> bool:
        """A table or figure stays in a variant when the text after it is deeper."""
        j = i
        while j < len(paras) and paras[j].is_block:
            j += 1
        return j < len(paras) and not self._ofwel_start(paras[j]) and paras[j].heading == 0 and \
            not all(x == "h" for x in paras[j].k) and paras[j].depth > depth

    def _bind(self, mark: int, block: Block) -> None:
        """Bind the review rows added since ``mark`` that have no block yet."""
        pend = self.art.pending
        for x in range(mark, len(pend)):
            if pend[x][0] is None:
                pend[x] = (block, pend[x][1], pend[x][2])

    def _ofwel_start(self, p: _Para) -> bool:
        if p.is_block or p.heading:
            return False
        if _MARKER_ONLY_RE.match(p.s) and (p.style.lower().startswith("ofwel") or "(" in p.s):
            return True
        ms = list(_MARKER_RE.finditer(p.s))
        return len(ms) == 1 and not p.s[: ms[0].start()].strip()

    def _variant(self, body: list[_Para]) -> Div:
        art = self.art
        art.v += 1
        vid = f"v{art.v}"
        start = body[0]
        blocks: list[Block] = []
        if _MARKER_ONLY_RE.match(start.s):
            rest = body[1:]
            for reason, excerpt in start.notes:
                art.review(reason, excerpt)
        else:
            m = _MARKER_RE.search(start.s)
            cut = m.end()
            while cut < len(start.s) and start.s[cut] in " \t\xa0":
                cut += 1
            first = _Para(start.s[cut:], start.k[cut:], start.style, start.item,
                          f=start.f[cut:] if start.f is not None else None, notes=start.notes)
            rest = [first] + body[1:]
        for x in rest:
            b = self._block(x, in_variant=True)
            if b is not None:
                blocks.append(b)
        label = next((_clean(x.s.split("\n")[0]) for x in rest if not x.is_block and x.plain), "")
        label = label.rstrip(":").strip()
        if len(label) > 60:
            label = label[:59].rstrip() + "…"
        if not blocks:
            art.review("variant-empty", start.plain)
            blocks.append(Block(None, "para", "(ofwel)", [Text("(ofwel)")]))
        if not label:
            label = f"ofwel {art.v}"
        return Div("variant", vid, {"label": label}, blocks)

    def _block(self, p: _Para, in_variant: bool = False) -> Block | None:
        start = len(self.art.pending)
        for reason, excerpt in p.notes:
            self.art.review(reason, excerpt)
        b = self._make_block(p, in_variant)
        if b is not None:
            self._bind(start, b)
        return b

    def _make_block(self, p: _Para, in_variant: bool) -> Block | None:
        if p.figure is not None:
            name, alt, data = p.figure
            if self.media is None:
                return None
            target = self.media(name, data)
            depth = len(PurePosixPath(self.art.path).parts) - 1
            return Block(None, "figure", f"![{alt}]({'../' * depth}{target})", [])
        if p.table is not None:
            if not any(c for r in p.table for c in r):
                return None
            if p.span:
                self.art.review("table-span", " | ".join(p.table[0])[:160])
            return Block(None, "table", _table_raw(p.table), [])
        if all(k == "h" for k in p.k) and p.k:
            title = _clean(p.s)
            segs: list[Segment] = [Text(f"**{md_escape(title)}**")]
            kind = "para"
        else:
            segs = self._segs(p, in_variant)
            kind = "item" if p.item else "para"
        segs = self._sanitize(segs)
        if not segs:
            return None
        if isinstance(segs[0], Text) and segs[0].text.startswith("- "):
            kind = "item"
            segs = merge_texts([Text(segs[0].text[2:].lstrip())] + segs[1:])
            if not segs:
                return None
        b = Block(None, kind, "", [])
        self._set_segs(b, segs)
        return b

    def _sanitize(self, segs: list[Segment]) -> list[Segment]:
        """Normalise blanks and keep every line from opening another block."""
        out: list[Segment] = []
        for j, seg in enumerate(merge_texts(segs)):
            if isinstance(seg, Text):
                t = seg.text.replace("\t", " ").replace("\r", "")
                t = re.sub(r"[ ]{2,}", " ", t)
                t = re.sub(r"\s*\n\s*", "\n", t)
                t = re.sub(r"\n(?=- )", " ", t)
                if j == 0:
                    t = t.lstrip()
                lines = t.split("\n")
                for li, ln in enumerate(lines):
                    if (li > 0 or j == 0) and _LINE_START_ESC.match(ln):
                        lines[li] = "\\" + ln
                seg = Text("\n".join(lines))
            out.append(seg)
        out = merge_texts(out)
        if out and isinstance(out[-1], Text):
            out[-1] = Text(out[-1].text.rstrip())
        return merge_texts(out)

    def _set_segs(self, b: Block, segs: list[Segment]) -> None:
        plain = _clean(_plain_segs(segs))
        if _LINE_START_ESC.match(plain):
            plain = "\\" + plain
        for attempt, cand in enumerate((segs, [Text(plain)])):
            try:
                raw = write_inline(cand)
                parsed = parse_inline(raw)
                self._check_block(b.kind, raw)
            except (ValueError, InlineError, ArticleError) as e:
                if attempt:
                    raise
                self.art.review("write-fallback", f"{e}: {plain}", b)
                continue
            b.raw, b.segments = raw, parsed
            return

    @staticmethod
    def _check_block(kind: str, raw: str) -> None:
        """The block must read back as one block of the same kind with the same text."""
        text = ("- " if kind == "item" else "") + raw + " ^b1"
        a = parse_article("## T {#scope}\n\n" + text + "\n")
        blocks = list(a.blocks())
        if len(blocks) != 1 or blocks[0].kind != kind or blocks[0].raw != raw:
            raise ValueError("block does not read back as one block")

    # ------------------------------------------------------------ inline

    def _segs(self, p: _Para, in_variant: bool) -> list[Segment]:
        s, k = p.s, list(p.k)
        art = self.art
        # ofwel-char runs other than markers, MeetChar in body text
        markers = list(_MARKER_RE.finditer(s))
        in_marker = [False] * len(s)
        for m in markers:
            for x in range(m.start(), m.end()):
                in_marker[x] = True
        misused = False
        for x, kind in enumerate(k):
            if kind == "o" and not in_marker[x]:
                if s[x].isspace():
                    k[x] = ""
                else:
                    k[x] = "k"
                    misused = True
            elif kind == "m":
                k[x] = ""
            elif kind == "b":
                if x == 0 or p.k[x - 1] != "b":
                    art.review("keuze-by-colour", s)
                k[x] = "k"
        if misused:
            art.review("ofwel-style-misused", s)
        if markers:
            return self._inline_ofwel(s, k, p.fmts, markers)
        return self._inline(s, k, p.fmts, in_variant)

    def _inline_ofwel(self, s: str, k: list[str], f: list[int], markers) -> list[Segment]:
        """Several "(ofwel)" markers inside one paragraph -> one choice."""
        art = self.art
        art.review("ofwel-inline", s)
        head = self._inline(s[: markers[0].start()], k[: markers[0].start()], f[: markers[0].start()], False)
        labels = []
        for j, m in enumerate(markers):
            end = markers[j + 1].start() if j + 1 < len(markers) else len(s)
            lab = _clean(s[m.end():end])
            if lab:
                labels.append(lab)
        if not labels:
            return head
        for lab in labels:
            if _ELLIPSIS_RE.search(lab):
                art.review("fill-in-option", lab)
        art.c += 1
        choice = Choice(f"c{art.c}", [Option(f"o{i}", escape_spans(lab)) for i, lab in enumerate(labels, 1)])
        if head and isinstance(head[-1], Text) and not head[-1].text.endswith((" ", "\t")):
            head.append(Text(" "))
        return head + [choice]

    def _inline(self, s: str, k: list[str], f: list[int], in_variant: bool) -> list[Segment]:
        # spans of equal kind: [text, kind, formats]
        spans: list[list] = []
        for ch, kind, fmt in zip(s, k, f):
            kind = "k" if kind == "k" else ""
            if spans and spans[-1][1] == kind:
                spans[-1][0] += ch
                spans[-1][2].append(fmt)
            else:
                spans.append([ch, kind, [fmt]])
        # glue: blanks or a bare slash between two keuze spans join them
        j = 1
        while j < len(spans) - 1:
            if spans[j][1] == "" and spans[j - 1][1] == "k" and spans[j + 1][1] == "k" and \
                    re.fullmatch(r"\s*/?\s*", spans[j][0]):
                spans[j - 1][0] += spans[j][0] + spans[j + 1][0]
                spans[j - 1][2] += spans[j][2] + spans[j + 1][2]
                del spans[j:j + 2]
                continue
            j += 1
        # "A /" + short plain text + "B" (or "A" + text + "/ B"): the plain text is part of an option
        j = 1
        while j < len(spans) - 1:
            if spans[j][1] == "" and spans[j - 1][1] == "k" and spans[j + 1][1] == "k" and \
                    len(spans[j][0]) <= 40 and not re.search(r"[.;:!?]\s", spans[j][0]) and \
                    (spans[j - 1][0].rstrip().endswith("/") or spans[j + 1][0].lstrip().startswith("/")):
                self.art.review("choice-mixed-style", "".join(x[0] for x in spans[j - 1:j + 2]))
                spans[j - 1][0] += spans[j][0] + spans[j + 1][0]
                spans[j - 1][2] += spans[j][2] + spans[j + 1][2]
                del spans[j:j + 2]
                continue
            j += 1
        # an uncoloured "/ …" right after a keuze span belongs to it
        for j in range(len(spans) - 1):
            if spans[j][1] == "k" and spans[j + 1][1] == "":
                m = re.match(r"\s*/\s*(?:…|\.{3,})", spans[j + 1][0])
                if m:
                    self.art.review("choice-mixed-style", spans[j][0] + spans[j + 1][0])
                    spans[j][0] += m.group(0)
                    spans[j][2] += spans[j + 1][2][:m.end()]
                    spans[j + 1][0] = spans[j + 1][0][m.end():]
                    spans[j + 1][2] = spans[j + 1][2][m.end():]
        out: list[Segment] = []
        pos = 0
        for text, kind, fmts in spans:
            if kind == "k":
                out += self._keuze(text, in_variant)
            else:
                out += self._fills(text, fmts, before=s[:pos])
            pos += len(text)
        return merge_texts(out)

    def _fills(self, text: str, fmts: list[int] | None = None, before: str | None = None) -> list[Segment]:
        """Text with each "…"/"..." as a fill. With ``before`` (the paragraph text
        ahead of ``text``), an ellipsis that reads as "etc." stays text."""
        fmts = fmts if fmts is not None else [0] * len(text)
        out: list[Segment] = []
        pos = 0
        for m in _ELLIPSIS_RE.finditer(text):
            if before is not None and _is_etc(before + text[:m.start()], text[m.end():]):
                continue
            out.append(Text(md_emphasis(text[pos:m.start()], fmts[pos:m.start()])))
            out.append(self.art.fill())
            pos = m.end()
        out.append(Text(md_emphasis(text[pos:], fmts[pos:])))
        return out

    def _keuze(self, text: str, in_variant: bool) -> list[Segment]:
        art = self.art
        lead = text[: len(text) - len(text.lstrip())]
        trail = text[len(text.rstrip()):]
        core = text.strip()
        if not core:
            return [Text(text)]
        if not _SLASH_RE.search(core):
            if _ELLIPSIS_ONLY.match(core):
                return [Text(lead), art.fill(), Text(trail)]
            if not in_variant and not _ELLIPSIS_RE.search(core):
                art.review("option-single", core)
            return [Text(lead)] + self._fills(core) + [Text(trail)]
        parts = [p.strip() for p in _SLASH_RE.split(core)]
        labels: list[str] = []
        for x, part in enumerate(parts):
            if not part:
                art.review("choice-dangling-slash", core)
                continue
            if _ELLIPSIS_ONLY.match(part):
                continue                    # "…" option: manual input, always allowed
            if x == len(parts) - 1 and _TRAILING_ELLIPSIS.search(part):
                art.review("choice-trailing-ellipsis", core)
                part = _TRAILING_ELLIPSIS.sub("", part).strip()
            labels.append(_clean(part))
        if not labels:
            return [Text(lead), art.fill(), Text(trail)]
        m = re.search(r"\s*[.,;:]+$", labels[-1])
        if m and len(labels[-1]) > len(m.group(0)):
            trail = m.group(0) + trail
            labels[-1] = labels[-1][: m.start()]
        for lab in labels:
            if _ELLIPSIS_RE.search(lab):
                art.review("fill-in-option", lab)
        art.c += 1
        choice = Choice(f"c{art.c}", [Option(f"o{i}", escape_spans(lab)) for i, lab in enumerate(labels, 1)])
        return [Text(lead), choice, Text(trail)]


# ---------------------------------------------------------------- the import


def _parse_heading(p: _Para) -> tuple[str, str, str] | None:
    """(code, title, meetchar text) of a heading 1-5, or None without a code."""
    s = p.s.replace("⎜", "|")      # Symbol-font bar used as the MeetChar separator
    m = _HEAD_CODE_RE.match(s)
    if not m:
        return None
    code = m[1].rstrip(".")
    tail, kinds = s[m.end():], p.k[m.end():]
    first = kinds.index("m") if "m" in kinds else len(tail)
    title, meet = tail[:first], tail[first:]
    pipe = re.search(r"\|\s*$", title)
    if pipe and meet:
        title, meet = title[: pipe.start()], title[pipe.start():] + meet
    title = _clean(title.replace("\t", " "))
    tm = re.search(r"\s*(\|[^|]*\|[^|]*)$", title)
    if tm and not meet.strip():
        meet = tm.group(1)
        title = title[: tm.start()].strip()
    return code, title, _clean(meet)


def _part_of(name: str) -> str | None:
    m = _PART_RE.search(PurePosixPath(name).name)
    return m[1] if m else None


def import_bbw(zip_path: Path, xlsx: Path, out_root: Path, edition: str,
               parts: list[str] | None = None) -> ImportReport:
    """Import the BBW zip (one DOCX per part) and its XLSX article list into
    ``out_root``. ``parts`` limits the import to some parts (``["3"]``)."""
    from ..scheme import office_scheme

    zip_path, xlsx, out_root = Path(zip_path), Path(xlsx), Path(out_root)
    wanted = {str(p).strip() for p in parts} if parts else None
    report = ImportReport()

    def global_review(reason: str, excerpt: str, path: str = "") -> None:
        report.review.append({"path": path, "block": "", "reason": reason, "excerpt": _excerpt(excerpt)})

    # read everything before touching the output folder
    nodes: dict[str, _Node] = {}
    node_order: list[str] = []
    found_parts: list[str] = []
    with zipfile.ZipFile(zip_path) as outer:
        require_members(outer, ".docx", zip_path)
        names = sorted((n for n in outer.namelist() if n.lower().endswith(".docx")),
                       key=lambda n: (_part_of(n) or "", n))
        for name in names:
            part = _part_of(name)
            if part is None:
                global_review("part-unknown", f"{name}: no 'Deel N' in the file name, skipped")
                continue
            if wanted is not None and part not in wanted:
                continue
            found_parts.append(part)
            docx = _Docx(read_member(outer, name), name)
            cur: _Node | None = None
            outside: list[str] = []
            for p in docx.paragraphs():
                if 1 <= p.heading <= 5:
                    h = _parse_heading(p)
                    if h is None:
                        if p.plain:
                            global_review("heading-without-code", f"{PurePosixPath(name).name}: {p.plain}")
                            if cur is not None:
                                cur.paras.append(p)
                        continue
                    code, title, meet = h
                    if code in nodes:
                        global_review("duplicate-code", f"{code} appears twice in the DOCX; text appended",
                                      _stem_path(code).as_posix())
                        cur = nodes[code]
                        continue
                    if code[0] != part:
                        global_review("code-outside-part", f"{code} in Deel {part}")
                    cur = _Node(code, p.heading, title, meet, part)
                    nodes[code] = cur
                    node_order.append(code)
                elif cur is None:
                    if p.plain or p.is_block:
                        outside.append(p.plain or ("table" if p.table is not None else "figure"))
                else:
                    cur.paras.append(p)
            if outside:
                global_review("text-outside-article",
                              f"{PurePosixPath(name).name}: {len(outside)} paragraphs before the first "
                              f"article heading, not imported; first: {outside[0]}")
    if wanted is not None:
        missing = wanted - set(found_parts)
        if missing:
            raise ValueError(f"parts not found in {zip_path.name}: {sorted(missing)}")

    def list_review(reason: str, excerpt: str, code: str | None = None) -> None:
        if code is None:
            global_review(reason, excerpt)
        elif wanted is None or code[0] in wanted:
            global_review(reason, excerpt, _stem_path(code).as_posix())

    rows = [r for r in _read_list(xlsx, list_review) if wanted is None or r.code[0] in wanted]
    by_code = {r.code: r for r in rows}

    prepare_out(out_root)
    scheme = office_scheme()
    titles = {k: v.get("nl", k) for k, v in scheme.rubrics.items()}

    # all codes, in list order then DOCX-only codes in document order
    codes = [r.code for r in rows] + [c for c in node_order if c not in by_code]
    level = {c: (by_code[c].level if c in by_code else nodes[c].level) for c in codes}
    position = {c: i for i, c in enumerate(codes)}
    by_chapter: dict[str, list[str]] = {}
    for c in codes:
        by_chapter.setdefault(c[:2], []).append(c)
    parent: dict[str, str | None] = {}
    for c in codes:
        best = None
        for cand in by_chapter[c[:2]]:
            if cand == c or level[cand] >= level[c] or not c.startswith(_prefix(cand)):
                continue
            key = (len(_prefix(cand)), level[cand], -abs(position[c] - position[cand]))
            if best is None or key > best[0]:
                best = (key, cand)
        parent[c] = best[1] if best else None

    writer = ArticleWriter(out_root, report)
    media_written: set[str] = set()

    def save_media(name: str, data: bytes) -> str:
        if name not in media_written:
            (out_root / "media").mkdir(exist_ok=True)
            (out_root / "media" / name).write_bytes(data)
            media_written.add(name)
        return f"media/{name}"

    def write_one(code: str) -> None:
            rel = _stem_path(code)
            art = _Art(rel.as_posix())
            row = by_code.get(code)
            node = nodes.get(code)
            if row is None:
                art.review("not-in-list", f"{code} {node.title} {node.meetchar}")
            if node is None:
                art.review("text-missing", f"{code} {row.title}: in the article list, no heading in the DOCX")
            if parent[code] is None and level[code] > 1:
                art.review("parent-missing", code)
            title = row.title if row is not None else node.title
            if row is not None and node is not None:
                if _norm_title(row.title) != _norm_title(node.title):
                    art.review("title-mismatch", f"list: {row.title} | docx: {node.title}")
                if row.level != node.level:
                    art.review("level-mismatch", f"list Kop {row.level} | docx heading {node.level}")
                ln = set(_natures(row.meetchar)[0])
                lu = {_UNITS.get(t.strip().lower(), t.strip())
                      for t in re.split(r"/|\bof\b", row.meetcode or "") if t.strip()}
                dn, du = _heading_measure(node.meetchar)
                if ln != dn or lu != du:
                    art.review("meetchar-mismatch", f"list: {row.meetchar or ''}|{row.meetcode or ''} | "
                                                    f"docx: {node.meetchar}")

            # measure
            if row is not None:
                entries, reasons = measure_entries(row.meetchar, row.meetcode)
                src = f"{row.meetchar or ''}|{row.meetcode or ''}"
            else:
                n_, u_ = _heading_measure(node.meetchar)
                nat = "/".join(sorted(n_)) if n_ else None
                unit_txt = "/".join(sorted(u_)) if u_ else None
                entries, reasons = measure_entries(nat, unit_txt)
                src = node.meetchar
            for reason in reasons:
                art.review(reason, f"{code}: {src}")

            conv = _Converter(art, titles, save_media)
            rubrics = conv.rubrics(node.paras) if node is not None else []
            ids: dict[int, str] = {}
            nb = 0
            for r in rubrics:
                for it in r.items:
                    for b in (it.blocks if isinstance(it, Div) else [it]):
                        nb += 1
                        b.id = f"b{nb}"
                        ids[id(b)] = b.id

            has_measure = bool((row and (row.meetchar or row.meetcode)) or (node and node.meetchar))
            lv = level[code]
            if lv == 1 or _norm_title(title).endswith(" - algemeen"):
                kind = "general"
            elif lv >= 4 or has_measure:
                kind = "article"
            else:
                kind = "general"
            meta: dict = {"id": f"bbw:{code}", "scheme": "BBW", "edition": edition, "code": code}
            if parent[code]:
                meta["parent"] = parent[code]
            meta.update({"title": title or code, "kind": kind, "lang": "nl", "main_lang": "nl"})
            source: dict = {"part": code[0]}
            if row is not None:
                source["list_row"] = row.row
            if node is not None:
                source["docx_heading"] = node.level
            meta["source"] = source
            if entries:
                meta["measure"] = entries

            writer.write(rel, Article(meta, rubrics), art.pending, ids)

    for code in codes:
        try:
            write_one(code)
        except Exception as e:  # noqa: BLE001  (one bad article never stops the import)
            report.review.append({"path": _stem_path(code).as_posix(), "block": "",
                                  "reason": "article-write-failed",
                                  "excerpt": _excerpt(f"{type(e).__name__}: {e}")})

    report.tomes = [f"Deel {p}" for p in found_parts]
    dump_yaml({"scheme": "BBW", "edition": edition, "main_lang": "nl",
               "source": {"format": "DOCX+XLSX", "file": zip_path.name, "list": xlsx.name,
                          "parts": report.tomes}},
              out_root / "_scheme.yaml")
    writer.finish()
    write_review(report.review, out_root / "_review.csv")
    build_index(out_root)
    return report
