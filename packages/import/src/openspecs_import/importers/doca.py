# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""CCTB importer: DOCA (Author-e export of the SPW) -> OpenSpecs 1.0 articles.

The SPW publishes the CCTB as one zip holding one ``.doca`` per tome; each
``.doca`` is itself a zip of XML files (Structure, Content, Relations,
Databases, Styling, Numbering, MetaData, Media). Everything is read in memory
with :mod:`zipfile` and :mod:`xml.etree.ElementTree`; nothing from the input is
extracted next to code or executed. Documents carrying a DOCTYPE or ENTITY
declaration are refused.

Mapping:

* **Codes** are not stored in DOCA: they come from the node's position in
  ``Structure.xml`` and the level rules of ``Numbering.xml`` (start, format,
  before/after, prefix with previous levels). The codes of every tome of the
  zip are computed, so links into other tomes resolve. ``-`` placeholder nodes
  are numbered but not written (``ImportReport.placeholders``).
* **Files**: one file per node, ``<folder>/<code with dots as hyphens>.fr.md``;
  the folder is the level-3 division (``71-1/``); levels 1-2 sit at the root.
  ``id: cctb:<node id>``; ``kind: article`` for template 123126, ``general``
  otherwise.
* **Rubrics**: template heading sections are matched by title (accents, case,
  apostrophes and a leading ``-`` ignored) to the rubric keys of the profile. A heading that
  matches nothing becomes an ``x-`` rubric and a review row. ``A CLASSER``
  content goes to ``help`` with a review row. Empty rubrics are omitted.
* **Blocks** carry no id in the files written; ``_import.csv`` maps the number
  of every block to its DOCA section id (stable from one edition to the next).
* **Inline**: runs in style ``optioncar`` (or an inline red colour) holding
  `` / `` become ``{choice#cN}``; "(par défaut)" marks the default; a bare
  ``***`` option is dropped (manual input is always allowed); ``***`` elsewhere
  becomes ``{fill#fN: }``. A second pass turns *uncoloured* `` / `` lists next
  to "(par défaut)" into choices, each with a review row. ``recordView`` ->
  ``{ref#KEY}``; ``linkRel`` to a node -> ``[[CCTB code]]`` (title text kept
  after it); hyperlinks -> ``label (url)``; bold/italic -> ``**``/``*``
  (underline, sub/superscript dropped).
* **Blocks and divs**: paragraphs, list items (nested lists flattened with a
  review row; numbered lists keep "1. "), pipe tables (cell text only), figures
  (copied to ``media/``). Paragraphs whose substantive text is all in style
  ``facult`` form ``:::optional`` divs. "(Soit par défaut)"/"(Soit)" markers
  open ``:::variant`` divs, one per variant, consecutive in one group; the
  last variant runs while paragraphs stay indented or in style ``soit``.
* **Measure**: the three MESURAGE fields are kept as text in the ``measure``
  rubric and parsed into measurements (unit and nature keys of the scheme
  tables), which ``convert`` puts in that rubric as ``{measure#m1: …}``. Several units are tied to the unit (or code) variants with
  ``when``; several natures give one entry each and a review row.

Never silently: anything not matched or guessed goes to ``_review.csv``
(``path,block,reason,excerpt``). If the inline writer refuses a constructed
block, the block falls back to its plain text, with a review row.
"""
from __future__ import annotations

import html
import io
import re
import unicodedata
import zipfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from xml.etree import ElementTree as ET

from ..intermediate.article import Article, Block, Div, Rubric
from ..index import build_index
from ..intermediate.inline import (
    Choice,
    Fill,
    InlineError,
    Link,
    Option,
    Ref,
    Segment,
    Text,
    parse_inline,
    write_inline,
)
from ..published import LUMP_SUM
from ..scheme import office_scheme, references
from ..intermediate.subsup import escape_spans, plain_value
from .common import (  # noqa: F401  (re-exported)
    ArticleWriter,
    MAX_MEMBER,
    MEDIA_EXT,
    REVIEW_HEADER,
    ImportReport,
    md_emphasis,
    write_review,
)
from .common import dump_yaml as _dump
from .common import font_text
from .common import merge_texts as _merge_texts
from .common import parse_xml as _xml
from .common import prepare_out as _prepare_out
from .common import read_member as _read
from .common import require_members
from .common import script as _script

__all__ = [
    "ImportReport", "import_doca",
    "reference_keys", "slugify_ref",
]

_U = "{http://TurpinVision.nl/DocA/Structure}"
_C = "{http://TurpinVision.nl/DocA/Content}"
_S = "{http://TurpinVision.nl/DocA/Styling}"
_R = "{http://TurpinVision.nl/DocA/Relations}"
_D = "{http://TurpinVision.nl/DocA/Metadata}"
_T = "{http://TurpinVision.nl/DocA/CommonTypes}"
_N = "{http://TurpinVision.nl/DocA/Numbering}"
_B = "{http://TurpinVision.nl/DocA/Databases}"
_M = "{http://TurpinVision.nl/DocA/Media}"

TEMPLATE_ARTICLE = "123126"

_DEFAULT_RE = re.compile(r"\(\s*par\s+d\s*[ée]\s*faut\s*\)", re.I)
_PARTIAL_DEFAULT_RE = re.compile(r"\(?\s*\bpar\b(\s+d\s*[ée]\s*faut)?\s*\)?|\bd[ée]faut\s*\)?", re.I)
_SLASH_RE = re.compile(r"\s*/\s+|\s+/\s*")
_FILL_RE = re.compile(r"\*{3,}")
_MARKER_RE = re.compile(r"\(\s*soit(\s+par\s+d\s*[ée]\s*faut)?\s*\)", re.I)
_BARE_MARKER_RE = re.compile(r"\s*soit(\s+par\s+d\s*[ée]\s*faut)?\s*:?\s*", re.I)
_LINE_START_ESC = re.compile(r"(#|\||:::|!\[|\^b\d)")
_ATOM = "\x00"
_PUNCT = set(".,;:!?()[]«»\"'’-–—/*<>=+%°")

_STYLE_KIND = {"optioncar": "o", "soit": "s", "facult": "f"}
_STYLE_BOLD = {"heading", "pheading"}
_COLOR_KIND = {
    "red": "o", "#ff0000": "o", "#c00000": "o",
    "#33cccc": "s", "#00ffff": "s",
    "#3366ff": "f", "#0000ff": "f", "#3333ff": "f", "blue": "f",
    "black": "p", "#000000": "p",
}

_UNITS = {
    "m²": "m2", "m2": "m2", "m³": "m3", "m3": "m3", "m": "m", "mc": "lm", "ml": "lm",
    "pc": "st", "pce": "st", "p": "st", "pièce": "st", "pièces": "st", "kg": "kg",
    "t": "t", "h": "u", "heure": "u", "j": "d", "jour": "d", "l": "l", "mois": "ma",
    "semaine": "w", "km": "km", "cm": "cm", "ha": "ha", "fft": LUMP_SUM,
}

# heading titles (normalised) -> rubric key; sub-headings by parent key
_TOP = {
    "description": "scope",
    "materiaux": "materials",
    "execution / mise en oeuvre": "execution",
    "controles particuliers": "controls",
    "controles": "controls",
    "documents de reference complementaires": "references",
    "documents de reference": "references",
    "prescriptions speciales": "special",
    "mesurage": "measure",
    "aide": "help",
    "a classer": "help",
}
_SUB = {
    ("scope", "definition / comprend"): "scope",
    ("scope", "localisation"): "location",
    ("scope", "remarques importantes"): "scope.remarks",
    ("materials", "caracteristiques generales"): "materials.general",
    ("materials", "finitions"): "materials.finish",
    ("materials", "prescriptions complementaires"): "materials.extra",
    ("execution", "prescriptions generales"): "execution.general",
    ("execution", "notes d'execution complementaires"): "execution.extra",
    ("execution", "echantillons"): "execution.samples",
    ("references", "materiau"): "references.materials",
    ("references", "execution"): "references.execution",
    ("special", "divers"): "special.misc",
    ("measure", "unite de mesure"): "measure#unit",
    ("measure", "code de mesurage"): "measure#code",
    ("measure", "nature du marche"): "measure#nature",
}
_MEASURE_LABEL = {
    "unit": "Unité de mesure :", "code": "Code de mesurage :", "nature": "Nature du marché :",
}


# ---------------------------------------------------------------- public helpers


def slugify_ref(code: str) -> str:
    """Reference key from a norm code: ``NBN EN 13163`` -> ``NBN-EN-13163``.

    Accents are dropped; every character outside ``A-Za-z0-9.+_-`` becomes a
    hyphen; hyphen runs collapse. The result fits the ``{ref#KEY}`` grammar.
    """
    s = unicodedata.normalize("NFKD", code).encode("ascii", "ignore").decode("ascii")
    s = re.sub(r"[^A-Za-z0-9.+_-]+", "-", s)
    return re.sub(r"-{2,}", "-", s).strip("-.")


def reference_keys(codes: dict[str, str]) -> dict[str, str]:
    """Record id -> unique key. Collisions get ``-2``, ``-3`` in record-id order."""
    out: dict[str, str] = {}
    used: set[str] = set()
    for rid in sorted(codes, key=lambda r: (int(r) if r.isdigit() else 0, r)):
        base = slugify_ref(codes[rid]) or f"ref-{rid}"
        key, n = base, 1
        while key in used:
            n += 1
            key = f"{base}-{n}"
        used.add(key)
        out[rid] = key
    return out


# ---------------------------------------------------------------- XML helpers


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _norm_title(t: str) -> str:
    t = t.replace("’", "'").replace(" ", " ").replace("œ", "oe").replace("Œ", "OE")
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode("ascii")
    t = re.sub(r"\s+", " ", t).strip().lower()
    return t.lstrip("- ").rstrip(" :").strip()


def _fmt_num(n: int, fmt: str) -> str:
    if fmt in ("UpperLatin", "LowerLatin"):
        s = ""
        while n > 0:
            n, r = divmod(n - 1, 26)
            s = chr(65 + r) + s
        return s if fmt == "UpperLatin" else s.lower()
    return str(n)


@dataclass
class _Node:
    id: str
    code: str
    level: int
    label: str
    based_on: str
    parent: "_Node | None"
    el: ET.Element

    @property
    def placeholder(self) -> bool:
        return self.label.strip() == "-"


def _number(structure: ET.Element, numbering: ET.Element, review) -> list[_Node]:
    levels = {}
    for lv in numbering.iter(_N + "level"):
        levels[int(lv.get("lvl", "0"))] = lv
    nodes: list[_Node] = []

    def walk(el, parent: _Node | None, lvl: int):
        i = 0
        for ch in el:
            if ch.tag != _U + "node":
                continue
            i += 1
            rule = levels.get(lvl)
            prefix = parent.code if parent is not None else ""
            if rule is None:
                code = f"{prefix}.{i}" if prefix else str(i)
                review("numbering-level-undefined", f"level {lvl} of node {ch.get('id')}")
            else:
                num = _fmt_num(int(rule.get("start", "1")) + i - 1, rule.get("format", "Numeral"))
                keep = rule.get("prepPrevLvls", "true") == "true"
                code = (prefix if keep else "") + rule.get("before", "") + num + rule.get("after", "")
            node = _Node(ch.get("id", ""), code, lvl, ch.get("label", "") or "", ch.get("basedOn", "") or "",
                         parent, ch)
            nodes.append(node)
            walk(ch, node, lvl + 1)

    walk(structure, None, 1)
    return nodes


# ---------------------------------------------------------------- lines and units


@dataclass
class _Line:
    """One line of text: chars with a style kind each, atoms at ``\\x00`` positions.

    kind: ``p`` plain, ``o`` option, ``s`` soit, ``f`` facult, ``a`` atom.
    fmt: bit 1 bold, bit 2 italic. run: index of the source run.
    """
    s: str
    k: list[str]
    f: list[int]
    r: list[int]
    atoms: dict[int, list[Segment]]

    def sub(self, a: int, b: int) -> "_Line":
        return _Line(self.s[a:b], self.k[a:b], self.f[a:b], self.r[a:b],
                     {p - a: v for p, v in self.atoms.items() if a <= p < b})

    def strip(self) -> "_Line":
        a, b = 0, len(self.s)
        while a < b and self.s[a].isspace():
            a += 1
        while b > a and self.s[b - 1].isspace():
            b -= 1
        return self.sub(a, b)

    def plain(self) -> str:
        out = []
        for i, ch in enumerate(self.s):
            out.append(_plain_segs(self.atoms[i]) if ch == _ATOM else ch)
        return "".join(out)


def _plain_segs(segs: list[Segment]) -> str:
    out = []
    for s in segs:
        if isinstance(s, Text):
            out.append(s.text)
        elif isinstance(s, Ref):
            out.append(s.key)
        elif isinstance(s, Link):
            out.append(s.target)
        elif isinstance(s, Choice):
            out.append(" / ".join(plain_value(o.label) for o in s.options))
        elif isinstance(s, Fill):
            out.append("***")
    return "".join(out)


class _LineBuilder:
    def __init__(self) -> None:
        self.s: list[str] = []
        self.k: list[str] = []
        self.f: list[int] = []
        self.r: list[int] = []
        self.atoms: dict[int, list[Segment]] = {}
        self.run = 0
        self.runs: list[tuple[int, int, bool, bool]] = []    # (start, end, own style, sub/sup)

    def text(self, t: str, kind: str, fmt: int, own: bool = True, script: bool = False) -> None:
        self.run += 1
        t = t.replace("﻿", "").replace("​", "")
        self.runs.append((len(self.s), len(self.s) + len(t), own, script))
        for ch in t:
            self.s.append(" " if ch in "\t\r\n" else ch)
            self.k.append(kind)
            self.f.append(fmt)
            self.r.append(self.run)

    def atom(self, segs: list[Segment]) -> None:
        self.run += 1
        self.atoms[len(self.s)] = segs
        self.s.append(_ATOM)
        self.k.append("a")
        self.f.append(0)
        self.r.append(self.run)

    def glue_options(self) -> list[str]:
        """A run with no style of its own that is glued (no blank at the
        junction) to an option run belongs to the option: a sub/superscript
        run glued on either side (``B``+``300``+`` 30``); any other run between
        two option runs when glued on both sides, or when it is a single token
        glued on one side or standing next to a list slash (``(`` + ``Sedum ``
        + ``lydium``, ``(Sedum acre)`` + `` (I)`` + `` / Orpin``). Consecutive
        unstyled runs (sub/superscript or not) count as one. Returns the text
        around the unstyled runs left between option runs, glued on one side
        or next to a list slash, which still split an option (for a
        ``choice-split-run`` row); any other run between two option runs is
        ordinary text between two choices."""
        s, k, n = self.s, self.k, len(self.s)
        split: list[str] = []
        spans: list[list] = []          # consecutive runs without a style of their own
        for a, b, own, script in self.runs:
            if own or a >= b or k[a] in ("o", "a"):
                continue
            if spans and spans[-1][1] == a and spans[-1][2] == script and k[spans[-1][0]] == k[a]:
                spans[-1][1] = b
            else:
                spans.append([a, b, script])
        for a, b, script in spans:
            t = "".join(s[a:b])
            prev_o = a > 0 and k[a - 1] == "o"
            next_o = b < n and k[b] == "o"
            # sentence punctuation opening the run (". La …") or "(" closing it is not glue
            glued_l = (prev_o and not s[a - 1].isspace() and not s[a].isspace()
                       and not re.match(r"[.,;:!?)](\s|$)", t))
            glued_r = next_o and not s[b - 1].isspace() and not s[b].isspace() and not t.endswith("(")
            # inside a slash list: the option text next to it ends or starts with "/"
            in_list = prev_o and next_o and (re.search(r"/\s*$", "".join(s[max(0, a - 3):a])) is not None
                                             or re.match(r"\s*/", "".join(s[b:b + 3])) is not None)
            token = not any(c.isspace() for c in t.strip())
            if script:
                # a sub/superscript token follows its base: "D" + " FL" (sub)
                join = glued_l or glued_r or (token and (in_list or prev_o))
            else:
                # between two option runs: glued on both sides, or a single token glued on one
                join = prev_o and next_o and ((glued_l and glued_r)
                                              or ((glued_l or glued_r or in_list) and token))
            if join:
                for x in range(a, b):
                    k[x] = "o"
                continue
            if prev_o and next_o and (glued_l or glued_r or in_list):
                rest = _FILL_RE.sub("", _PARTIAL_DEFAULT_RE.sub("", t))
                if any(ch.isalnum() for ch in rest):
                    ctx = "".join(s[max(0, a - 20):a]) + "[" + t + "]" + "".join(s[b:b + 20])
                    split.append(ctx.replace(_ATOM, "…"))
        return split

    def build(self) -> _Line:
        return _Line("".join(self.s), self.k, self.f, self.r, self.atoms)


@dataclass
class _Unit:
    kind: str                       # p | item | marker | table | figure
    sec: str
    lines: list[_Line] = field(default_factory=list)
    indent: int = 0
    default: bool = False
    raw: str = ""
    para: int = 0                   # serial of the source <p>: one optional div per paragraph

    def plain(self) -> str:
        return re.sub(r"\s+", " ", " ".join(ln.plain() for ln in self.lines)).strip()

    def _chars(self, kind: str) -> int:
        n = 0
        for ln in self.lines:
            skip = set()
            for m in list(_DEFAULT_RE.finditer(ln.s)) + list(_FILL_RE.finditer(ln.s)):
                skip.update(range(*m.span()))
            for i, ch in enumerate(ln.s):
                if ln.k[i] == kind and i not in skip and not ch.isspace() and ch not in _PUNCT:
                    n += 1
        return n

    @property
    def has_soit(self) -> bool:
        return self._chars("s") > 0

    def facult(self) -> str:
        """'whole', 'partial' or ''."""
        f = self._chars("f")
        if not f:
            return ""
        return "partial" if self._chars("p") + self._chars("s") else "whole"


# ---------------------------------------------------------------- segments helpers


def _md(text: str, fmts: list[int]) -> str:
    """Text with bold/italic runs wrapped in ** and *, spaces kept outside."""
    return re.sub(r"\s{2,}", " ", md_emphasis(text, fmts))


def _font_name(val: str | None) -> str:
    """First family of a CSS-like font value, lower case: ``'Arial','sans-serif'`` -> ``arial``."""
    first = (val or "").split(",")[0]
    return first.strip().strip("'\"").strip().lower()


def _clean(label: str) -> str:
    return re.sub(r"\s+", " ", label).strip()


# ---------------------------------------------------------------- the tome importer


class _Article:
    """Per-article state: id counters, rubrics, pending review rows."""

    def __init__(self, node: _Node, path: str):
        self.node = node
        self.path = path
        self.c = self.f = self.v = self.x = 0
        self.rubrics: dict[str, Rubric] = {}
        self.block_sec: dict[int, str] = {}
        self.pending: list[tuple[object, str, str]] = []

    def review(self, reason: str, excerpt: str, block: object = None) -> None:
        self.pending.append((block, reason, re.sub(r"\s+", " ", excerpt).strip()[:160]))


class _Importer:
    def __init__(self, tome_name: str, zf: zipfile.ZipFile, nodes: list[_Node], codes: dict[str, str],
                 ref_key: dict[str, str], writer: ArticleWriter, edition: str, report: ImportReport):
        self.tome = tome_name
        self.short = tome_name.split()[0]
        self.zf = zf
        self.nodes = nodes
        self.codes = codes
        self.ref_key = ref_key
        self.writer = writer
        self.out = writer.out
        self.edition = edition
        self.report = report
        self.scheme = office_scheme()
        styling = _xml(zf, "Styling.xml")
        self.styles = {s.get("id"): s.get("name") for s in styling.iter(_S + "style")}
        self.content = {s.get("id"): s for s in _xml(zf, "Content.xml").iter(_C + "section")}
        self.rels = {r.get("id"): (r.get("targetType"), r.get("target"))
                     for r in _xml(zf, "Relations.xml").iter(_R + "rel")}
        self.media = {}
        if "Media.xml" in zf.namelist():
            for m in _xml(zf, "Media.xml").iter(_M + "embeddedMedia"):
                self.media[m.get("id")] = (m.get("name") or "", (m.get("ext") or "").lower())
        self.print_publish = self._metadata()
        self.art: _Article | None = None
        self.para = 0

    # ------------------------------------------------------------ metadata

    def _metadata(self) -> dict[str, tuple[str | None, str | None]]:
        out: dict[str, tuple[str | None, str | None]] = {}
        if "MetaData.xml" not in self.zf.namelist():
            return out
        for n in _xml(self.zf, "MetaData.xml").iter(_D + "metadataNode"):
            for c in n.findall(_D + "metadataNode"):
                if c.get("name") != "Print and publish":
                    continue
                vals = {}
                for p in c.findall(_D + "property"):
                    v = p.find(_D + "value")
                    vals[p.get("name")] = v.get("val") if v is not None else None
                out[n.get("id")] = (vals.get("Publishable"), vals.get("Printable"))
        return out

    # ------------------------------------------------------------ run

    def run(self) -> None:
        for node in self.nodes:
            if node.placeholder:
                self.report.placeholders += 1
                if any(self._sec_text(s.get("id")) for s in node.el.iter(_U + "sec")):
                    self.report.review.append(self._row("", "", "placeholder-with-content",
                                                        f"node {node.id} '-' has text"))
                continue
            self._article(node)

    def _row(self, path, block, reason, excerpt) -> dict:
        return {"path": path, "block": block, "reason": reason, "excerpt": excerpt}

    def _sec_text(self, sid: str | None) -> str:
        el = self.content.get(sid or "")
        if el is None:
            return ""
        return re.sub(r"\s+", " ", " ".join(t.text or "" for t in el.iter(_C + "tVal"))).strip()

    # ------------------------------------------------------------ paths

    def _path(self, node: _Node) -> PurePosixPath:
        stem = node.code.replace(".", "-")
        anc = node
        while anc is not None and anc.level > 3:
            anc = anc.parent
        if anc is not None and anc.level == 3:
            return PurePosixPath(anc.code.replace(".", "-")) / f"{stem}.fr.md"
        return PurePosixPath(f"{stem}.fr.md")

    # ------------------------------------------------------------ article

    def _article(self, node: _Node) -> None:
        rel = self._path(node)
        art = _Article(node, rel.as_posix())
        self.art = art
        self._walk_secs(node.el, None, 0)

        rubrics = self._final_rubrics(art)
        n = 0
        sections: dict[str, str] = {}
        ids: dict[int, str] = {}
        for r in rubrics:
            for it in r.items:
                for b in (it.blocks if isinstance(it, Div) else [it]):
                    n += 1
                    b.id = f"b{n}"
                    ids[id(b)] = b.id
                    sections[b.id] = art.block_sec.get(id(b), "")
        meta: dict = {
            "id": f"cctb:{node.id}",
            "scheme": "CCTB",
            "edition": self.edition,
            "code": node.code,
        }
        if node.parent is not None:
            meta["parent"] = node.parent.code
        meta.update({
            "title": _clean(node.label) or node.code,
            "kind": "article" if node.based_on == TEMPLATE_ARTICLE else "general",
            "lang": "fr",
            "main_lang": "fr",
        })
        source: dict = {"doca_node": node.id, "tome": self.short}
        if sections:
            source["sections"] = sections
        meta["source"] = source

        self.writer.write(rel, Article(meta, rubrics), art.pending, ids)

    def _final_rubrics(self, art: _Article) -> list[Rubric]:
        keep = []
        rubs = list(art.rubrics.values())
        for r in rubs:
            if r.items or any(o.key.startswith(r.key + ".") and o.items for o in rubs):
                keep.append(r)
        return keep

    def _rubric(self, key: str, title: str | None = None) -> Rubric:
        art = self.art
        if key in art.rubrics:
            return art.rubrics[key]
        if "." in key and not key.startswith("x-"):
            self._rubric(key.split(".")[0])
        if title is None:
            title = self.scheme.rubrics.get(key, {}).get("fr") or key
        r = Rubric(key, title, 3 if "." in key and not key.startswith("x-") else 2,
                   ["noprint"] if key == "help" else [], [])
        art.rubrics[key] = r
        return r

    def _heading_key(self, title: str, parent: str | None) -> str:
        t = _norm_title(title)
        if parent is None:
            key = _TOP.get(t)
            if key is None and t.startswith("execution"):
                key = "execution"
        else:
            key = _SUB.get((parent.split("#")[0], t))
        if key is None:
            key = "x-" + (slugify_ref(t).lower() or "heading")
            self.art.review("heading-unknown", title)
        return key

    def _walk_secs(self, el: ET.Element, key: str | None, depth: int) -> None:
        for sec in el.findall(_U + "sec"):
            sid = sec.get("id", "")
            pub, prt = self.print_publish.get(sec.get("metadataRef", ""), (None, None))
            if pub == "False":
                if self._sec_text(sid):
                    self.art.review("unpublished-section", f"section {sid}: {self._sec_text(sid)}")
                continue
            kids = sec.findall(_U + "sec")
            if kids:
                title = self._sec_text(sid)
                if sec.get("editable"):
                    self.art.review("editable-section-with-children", title)
                sub = self._heading_key(title, key)
                if _norm_title(title) == "a classer":
                    sub = "help#aclasser"
                self._walk_secs(sec, sub, depth + 1)
                continue
            if key is None:
                text = self._sec_text(sid)
                if text and _norm_title(text) not in _TOP:
                    self.art.review("content-outside-rubric", text)
                    self._add(self._rubric("x-unclassified", "Non classé"), self._section_items(sid, sec))
                continue
            items = self._section_items(sid, sec)
            if not items:
                continue
            base, _, special = key.partition("#")
            if special == "aclasser":
                self.art.review("a-classer", " ".join(_plain_item(i) for i in items))
            if prt == "False" and base not in ("help", "measure"):
                self.art.review("noprint-section", " ".join(_plain_item(i) for i in items))
            if base == "measure" and special:
                self._prefix(items, _MEASURE_LABEL[special])
            self._add(self._rubric(base), items)

    def _add(self, rubric: Rubric, items: list) -> None:
        if (items and rubric.items and isinstance(rubric.items[-1], Div) and rubric.items[-1].kind == "variant"
                and isinstance(items[0], Div) and items[0].kind == "variant"):
            self.art.review("variant-groups-adjacent", _plain_item(items[0]))
        rubric.items.extend(items)

    def _prefix(self, items: list, label: str) -> None:
        if items and isinstance(items[0], Block) and items[0].kind == "para":
            self._set_segs(items[0], [Text(label + " ")] + items[0].segments)
        else:
            b = Block(None, "para", "", [])
            self._set_segs(b, [Text(label)])
            self.art.block_sec[id(b)] = ""
            items.insert(0, b)

    # ------------------------------------------------------------ section content

    def _section_items(self, sid: str, sec: ET.Element) -> list:
        el = self.content.get(sid)
        if el is None:
            return []
        units: list[_Unit] = []
        for child in el:
            tag = _local(child.tag)
            if tag == "p":
                units += self._p_units(child, "p", sid)
            elif tag == "lst":
                units += self._list_units(child, sid, 0)
            elif tag == "tbl":
                u = self._table_unit(child, sid)
                if u is not None:
                    units.append(u)
            else:
                self.art.review("content-element-unknown", f"<{tag}> in section {sid}")
        units = self._split_dash_lines(units)
        return self._structure(units)

    def _p_style_kind(self, p: ET.Element) -> tuple[str, int, int]:
        ps = p.find(_S + "pStyle")
        kind, fmt, indent = "p", 0, 0
        if ps is not None:
            name = self.styles.get(ps.get("id") or "")
            kind = _STYLE_KIND.get(name or "", "p")
            if name in _STYLE_BOLD:
                fmt = 1
            left = ps.find(f"{_S}margin/{_T}left")
            if left is not None:
                try:
                    indent = int(float(left.get("val", "0")))
                except ValueError:
                    indent = 0
            ind = ps.find(_S + "indent")
            if ind is not None and not indent:
                try:
                    indent = int(float(ind.get("val", "0")))
                except ValueError:
                    pass
        return kind, fmt, indent

    def _run_style(self, t: ET.Element, pkind: str, pfmt: int) -> tuple[str, int, bool, str, str]:
        """(kind, fmt, own, vert, font): ``own`` is False when the kind is only
        inherited from the paragraph; ``vert`` is ``sub``, ``sup`` or ``""``;
        ``font`` is the run's own font family (normalised, "" when none)."""
        ts = t.find(_S + "tStyle")
        kind, fmt, own = pkind, pfmt, False
        if ts is None:
            return kind, fmt, own, "", ""
        name = self.styles.get(ts.get("id") or "")
        if name:
            kind = _STYLE_KIND.get(name, "p")
            fmt = 1 if name in _STYLE_BOLD else 0
            own = True
        color = ts.find(_S + "color")
        if color is not None:
            ck = _COLOR_KIND.get((color.get("val") or "").lower())
            if ck is not None:
                kind, own = ck, True
        if ts.find(_S + "b") is not None:
            fmt |= 1
        if ts.find(_S + "i") is not None:
            fmt |= 2
        vert = "sub" if ts.find(_S + "sub") is not None else "sup" if ts.find(_S + "sup") is not None else ""
        font_el = ts.find(_S + "font")
        return kind, fmt, own, vert, _font_name(font_el.get("val") if font_el is not None else None)

    def _link_atom(self, rel_id: str, label: str) -> list[Segment]:
        typ, target = self.rels.get(rel_id, (None, None))
        label = _clean(label)
        if typ == "Hyperlink" and target:
            url = re.sub(r"\s+", "", target)
            return [Text(label if url in label else f"{label} ({url})" if label else url)]
        code = self.codes.get(target or "") if typ == "StructureSection" else None
        if code is None:
            self.art.review("link-unresolved", f"{typ} {target}: {label}")
            return [Text(label)]
        if label.startswith(code + " ") or label == code:
            rest = label[len(code):]
            return [Link(f"CCTB {code}"), Text(rest)] if rest else [Link(f"CCTB {code}")]
        return ([Text(label + " ("), Link(f"CCTB {code}"), Text(")")] if label
                else [Link(f"CCTB {code}")])

    def _ref_atom(self, el: ET.Element) -> list[Segment]:
        typ, target = self.rels.get(el.get("recordRel") or "", (None, None))
        key = self.ref_key.get(target or "") if typ == "Record" else None
        if key is None:
            self.art.review("ref-unresolved", f"recordRel {el.get('recordRel')} -> {typ} {target}")
            return [Text("")]
        return [Ref(key)]

    def _figure(self, img: ET.Element, sid: str) -> _Unit | None:
        src = img.find(f"{_C}prop/{_C}srcRel")
        typ, target = self.rels.get(src.get("val") if src is not None else "", (None, None))
        name, ext = self.media.get(target or "", ("", ""))
        want = f"media/{target}{ext}"
        member = next((x for x in self.zf.namelist() if x.lower() == want), None)
        if typ != "Media" or not (target or "").isdigit() or ext not in MEDIA_EXT or member is None:
            self.art.review("media-unresolved", f"{typ} {target}{ext}")
            return None
        media_dir = self.out / "media"
        media_dir.mkdir(parents=True, exist_ok=True)
        (media_dir / f"{target}{ext}").write_bytes(_read(self.zf, member))
        depth = len(PurePosixPath(self.art.path).parts) - 1
        rel = "../" * depth + f"media/{target}{ext}"
        alt = re.sub(r"[\[\]()\s]+", " ", name).strip()
        return _Unit("figure", sid, raw=f"![{alt}]({rel})")

    def _p_units(self, p: ET.Element, kind: str, sid: str) -> list[_Unit]:
        pkind, pfmt, indent = self._p_style_kind(p)
        self.para += 1
        units: list[_Unit] = []
        lines: list[_Line] = []
        lb = _LineBuilder()

        def flush_line():
            nonlocal lb
            for t in lb.glue_options():
                self.art.review("choice-split-run", t)
            lines.append(lb.build())
            lb = _LineBuilder()

        def flush_unit():
            nonlocal lines
            flush_line()
            units.extend(self._units_from_lines(lines, kind, sid, indent))
            lines = []

        for ch in p:
            tag = _local(ch.tag)
            if tag == "t":
                link = ch.find(f"{_C}prop/{_C}linkRel")
                text = html.unescape(ch.findtext(_C + "tVal") or "")
                if link is not None:
                    lb.atom(self._link_atom(link.get("val") or "", text))
                else:
                    k, f, own, vert, font = self._run_style(ch, pkind, pfmt)
                    text, unknown = font_text(font, text, ascii_only=True)
                    for code in unknown:
                        self.art.review("symbol-unknown", f"{font or '?'} {code}: {text}")
                    lb.text(_script(text, vert), k, f, own=own, script=bool(vert))
            elif tag == "brk":
                flush_line()
            elif tag == "recordView":
                lb.atom(self._ref_atom(ch))
            elif tag == "img":
                flush_unit()
                fig = self._figure(ch, sid)
                if fig is not None:
                    units.append(fig)
            elif tag in ("prop", "pStyle"):
                continue
            else:
                self.art.review("content-element-unknown", f"<{tag}> in paragraph of section {sid}")
        flush_unit()
        return units

    def _units_from_lines(self, lines: list[_Line], kind: str, sid: str, indent: int) -> list[_Unit]:
        out: list[_Unit] = []
        cur: _Unit | None = None
        for ln in lines:
            parts: list[tuple[str, object]] = []
            if _BARE_MARKER_RE.fullmatch(ln.s):
                parts.append(("marker", "faut" in ln.s.lower().replace(" ", "")))
            else:
                pos = 0
                for m in _MARKER_RE.finditer(ln.s):
                    parts.append(("line", ln.sub(pos, m.start())))
                    parts.append(("marker", m.group(1) is not None))
                    pos = m.end()
                parts.append(("line", ln.sub(pos, len(ln.s))))
            after_marker = False
            for typ, val in parts:
                if typ == "marker":
                    cur = None
                    out.append(_Unit("marker", sid, indent=indent, default=bool(val)))
                    after_marker = True
                    continue
                part = val.strip()
                if after_marker:
                    x = 0
                    while x < len(part.s) and (part.s[x] in ":-–" or part.s[x].isspace()):
                        x += 1
                    part = part.sub(x, len(part.s))
                after_marker = False
                if not part.s:
                    continue
                if cur is None:
                    cur = _Unit(kind, sid, indent=indent, para=self.para)
                    out.append(cur)
                cur.lines.append(part)
        return out

    def _list_units(self, lst: ET.Element, sid: str, depth: int) -> list[_Unit]:
        numbered = lst.find(f"{_S}listStyle/{_S}lstStyle/{_S}prepNumChar") is not None
        out: list[_Unit] = []
        n = 0
        for li in lst.findall(_C + "li"):
            n += 1
            item: _Unit | None = None
            for ch in li:
                tag = _local(ch.tag)
                if tag == "p":
                    us = self._p_units(ch, "item", sid)
                    for u in us:
                        if u.kind == "item" and item is not None and out and out[-1] is item:
                            item.lines.extend(u.lines)
                            continue
                        out.append(u)
                        if u.kind == "item":
                            if item is None and numbered and u.lines:
                                pre = _LineBuilder()
                                pre.text(f"{n}. ", "p", 0)
                                u.lines[0] = _concat(pre.build(), u.lines[0])
                            item = u
                elif tag == "lst":
                    self.art.review("nested-list-flattened", " ".join(
                        t.text or "" for t in ch.iter(_C + "tVal")))
                    out += self._list_units(ch, sid, depth + 1)
                    item = None
                else:
                    self.art.review("content-element-unknown", f"<{tag}> in list item of section {sid}")
        return out

    def _table_unit(self, tbl: ET.Element, sid: str) -> _Unit | None:
        cells: dict[tuple[int, int], str] = {}
        for cell in tbl.iter(_C + "cell"):
            try:
                r, c = int(cell.get("row", "0")), int(cell.get("col", "0"))
            except ValueError:
                continue
            texts = []
            for p in cell.iter(_C + "p"):
                for u in self._p_units(p, "p", sid):
                    texts.append(u.plain() if u.kind != "figure" else "")
            cells[(r, c)] = " ".join(t for t in texts if t)
        if tbl.find(f".//{_C}span") is not None:
            self.art.review("table-span", "merged cells flattened")
        if not cells:
            return None
        rows = sorted({r for r, _ in cells})
        cols = sorted({c for _, c in cells})

        def cell(r, c):
            t = re.sub(r"\s+", " ", cells.get((r, c), "")).strip()
            return t.replace("\\", "\\\\").replace("|", "\\|") or " "

        def row(r):
            return "| " + " | ".join(cell(r, c) for c in cols) + " |"

        lines = [row(rows[0]), "|" + "---|" * len(cols)] + [row(r) for r in rows[1:]]
        return _Unit("table", sid, raw="\n".join(lines))

    def _split_dash_lines(self, units: list[_Unit]) -> list[_Unit]:
        """A line starting with '- ' inside a paragraph starts a list item block."""
        out: list[_Unit] = []
        for u in units:
            if u.kind not in ("p", "item") or len(u.lines) < 2:
                out.append(u)
                continue
            cur = _Unit(u.kind, u.sec, [u.lines[0]], u.indent, para=u.para)
            out.append(cur)
            for ln in u.lines[1:]:
                if re.match(r"-\s", ln.s):
                    cur = _Unit("item", u.sec, [ln], u.indent, para=u.para)
                    out.append(cur)
                else:
                    cur.lines.append(ln)
        return out

    # ------------------------------------------------------------ structure: variants, optional

    def _structure(self, units: list[_Unit]) -> list:
        art = self.art
        out: list = []
        opt: Div | None = None
        opt_para = -1
        i, n = 0, len(units)
        while i < n:
            u = units[i]
            if u.kind == "marker":
                opt = None
                group: list[tuple[_Unit, list[_Unit]]] = []
                seen_default = False
                while i < n and units[i].kind == "marker":
                    m = units[i]
                    if m.default and seen_default:
                        break               # a second "(Soit par défaut)" opens a new group
                    seen_default = seen_default or m.default
                    i += 1
                    content: list[_Unit] = []
                    while i < n and units[i].kind != "marker":
                        content.append(units[i])
                        i += 1
                    group.append((m, content))
                m, content = group[-1]
                if content:
                    first = content[0]
                    keep = 1
                    if first.indent > 0 or first.has_soit:
                        while keep < len(content) and (content[keep].indent > 0 or content[keep].has_soit):
                            keep += 1
                    elif len(content) > 1:
                        art.review("variant-end-uncertain", content[1].plain())
                    i -= len(content) - keep
                    group[-1] = (m, content[:keep])
                defaults = 0
                for m, content in group:
                    blocks = []
                    for cu in content:
                        b = self._block(cu)
                        if b is not None:
                            blocks.append(b)
                            if cu.kind in ("p", "item") and cu.facult():
                                art.review("facult-in-variant", cu.plain(), b)
                    if not blocks:
                        art.review("variant-empty", "(Soit par défaut)" if m.default else "(Soit)")
                        continue
                    art.v += 1
                    attrs: dict = {"label": self._variant_label(content)}
                    if m.default:
                        attrs["default"] = True
                        defaults += 1
                    out.append(Div("variant", f"v{art.v}", attrs, blocks))
                if defaults > 1:
                    art.review("variant-multiple-defaults", self._variant_label(group[0][1]))
                continue
            i += 1
            fac = u.facult() if u.kind in ("p", "item") else ""
            b = self._block(u)
            if b is None:
                continue
            if u.kind in ("p", "item") and u.has_soit:
                art.review("soit-outside-variant", u.plain(), b)
            if fac == "partial":
                art.review("facult-partial", u.plain(), b)
            if fac == "whole":
                if opt is None or opt_para != u.para:
                    opt_para = u.para
                    art.x += 1
                    opt = Div("optional", f"x{art.x}", {}, [])
                    out.append(opt)
                opt.blocks.append(b)
            else:
                opt = None
                out.append(b)
        return out

    def _variant_label(self, content: list[_Unit]) -> str:
        for cu in content:
            if cu.lines:
                t = re.sub(r"\s+", " ", cu.lines[0].plain().replace(_ATOM, "")).strip()
                t = _DEFAULT_RE.sub("", t).strip().rstrip(":").strip()
                if t:
                    return t if len(t) <= 60 else t[:59].rstrip() + "…"
            if cu.kind == "table":
                return "Tableau"
            if cu.kind == "figure":
                return "Figure"
        return "Variante"

    # ------------------------------------------------------------ blocks

    def _block(self, u: _Unit) -> Block | None:
        start = len(self.art.pending)
        b = self._make_block(u)
        if b is not None:
            pend = self.art.pending
            for x in range(start, len(pend)):
                if pend[x][0] is None:
                    pend[x] = (b, pend[x][1], pend[x][2])
        return b

    def _make_block(self, u: _Unit) -> Block | None:
        if u.kind == "table":
            b = Block(None, "table", u.raw, [])
        elif u.kind == "figure":
            b = Block(None, "figure", u.raw, [])
        else:
            segs: list[Segment] = []
            for j, ln in enumerate(u.lines):
                if j:
                    segs.append(Text("\n"))
                line_segs = self._line_segs(ln)
                if line_segs and isinstance(line_segs[0], Text) and _LINE_START_ESC.match(line_segs[0].text):
                    line_segs[0] = Text("\\" + line_segs[0].text)
                segs += line_segs
            segs = _merge_texts(segs)
            # safety net: a continuation line must not open another block
            segs = [Text(re.sub(r"\n(?=- )", " ", x.text)) if isinstance(x, Text) else x for x in segs]
            if segs and isinstance(segs[0], Text):
                segs[0] = Text(segs[0].text.lstrip())
            if segs and isinstance(segs[-1], Text):
                segs[-1] = Text(segs[-1].text.rstrip())
            segs = _merge_texts(segs)
            if not segs:
                return None
            kind = "item" if u.kind == "item" else "para"
            if isinstance(segs[0], Text) and segs[0].text.startswith("- "):
                kind = "item"
                segs[0] = Text(segs[0].text[2:].lstrip())
                segs = _merge_texts(segs)
                if not segs:
                    return None
            b = Block(None, kind, "", [])
            self._set_segs(b, segs)
        self.art.block_sec[id(b)] = u.sec
        return b

    def _set_segs(self, b: Block, segs: list[Segment]) -> None:
        segs = _merge_texts(segs)
        try:
            raw = write_inline(segs)
            parsed = parse_inline(raw)
        except (ValueError, InlineError) as e:
            plain = _plain_segs(segs)
            self.art.review("write-fallback", f"{e}: {plain}", b)
            raw = write_inline([Text(plain)])
            parsed = parse_inline(raw)
        b.raw = raw
        b.segments = parsed

    # ------------------------------------------------------------ inline: choices, fills

    def _line_segs(self, ln: _Line) -> list[Segment]:
        art = self.art
        s, n = ln.s, len(ln.s)
        k = list(ln.k)
        consumed = [False] * n
        items: list[tuple[int, int, Segment]] = []

        # 1. "(par défaut)" next to an option run, and blanks between option runs, join the run
        for m in _DEFAULT_RE.finditer(s):
            a, b = m.span()
            if any(k[j] == "o" for j in range(a, b)):
                for j in range(a, b):
                    k[j] = "o"
                continue
            j = a - 1
            while j >= 0 and s[j].isspace() and k[j] != "a":
                j -= 1
            e = b
            while e < n and s[e].isspace():
                e += 1
            if (j >= 0 and k[j] == "o") or (e < n and k[e] == "o"):
                for x in range(j + 1, e):
                    k[x] = "o"
        i = 0
        while i < n:
            if k[i] == "o":
                j = i
                while j < n and k[j] == "o":
                    j += 1
                e = j
                while e < n and s[e].isspace() and k[e] != "a":
                    e += 1
                if e < n and e > j and k[e] == "o":
                    for x in range(j, e):
                        k[x] = "o"
                    continue
                gap = re.compile(r"\s*/\s*").match(s, j)
                if gap and gap.end() < n and k[gap.end()] == "o" and "/" in s[j:gap.end()]:
                    for x in range(j, gap.end()):
                        k[x] = "o"
                    continue
                # uncoloured "/ b / c" right after an option run continues it
                if re.match(r"\s*/", s[j:j + 40]):
                    more, end = _scan_right(_Line(s, k, ln.f, ln.r, ln.atoms), j, consumed)
                    if more:
                        for x in range(j, end):
                            k[x] = "o"
                        art.review("choice-mixed-style", s[i:end])
                        continue
                i = j
            i += 1

        # 2. option runs -> choices
        i = 0
        while i < n:
            if k[i] != "o":
                i += 1
                continue
            j = i
            while j < n and k[j] == "o":
                j += 1
            a, b = i, j
            while a < b and (s[a].isspace() or s[a] in ":;,"):
                a += 1
            while b > a and s[b - 1].isspace():
                b -= 1
            m = re.search(r"[.;,:]+$", s[a:b])
            if m and m.start() > 0:
                b = a + m.start()
            seg = self._choice_from(s[a:b])
            if seg is not None:
                items.append((a, b, seg))
                for x in range(a, b):
                    consumed[x] = True
            i = j

        # 3. second pass: plain "a / b (par défaut) / c"
        for m in _DEFAULT_RE.finditer(s):
            if consumed[m.start()] or k[m.start()] == "o":
                continue
            self._plain_choice(ln, consumed, items, m)

        # 4. fills
        for m in _FILL_RE.finditer(s):
            if not any(consumed[m.start():m.end()]):
                art.f += 1
                items.append((m.start(), m.end(), Fill(f"f{art.f}", "")))
                for x in range(*m.span()):
                    consumed[x] = True

        # 5. assemble
        items.sort(key=lambda t: t[0])
        segs: list[Segment] = []
        pos = 0
        for a, b, seg in items:
            segs += self._text_segs(ln, pos, a)
            segs.append(seg)
            pos = b
        segs += self._text_segs(ln, pos, n)
        return _merge_texts(segs)

    def _text_segs(self, ln: _Line, a: int, b: int) -> list[Segment]:
        out: list[Segment] = []
        start = a
        for x in range(a, b + 1):
            if x == b or ln.s[x] == _ATOM:
                if x > start:
                    out.append(Text(_md(ln.s[start:x], ln.f[start:x])))
                if x < b:
                    out += ln.atoms[x]
                start = x + 1
        return out

    def _options(self, parts: list[str], default_index: int | None = None) -> tuple[list[Option], int]:
        opts: list[Option] = []
        defaults = 0
        for idx, part in enumerate(parts):
            dflt = bool(_DEFAULT_RE.search(part)) or idx == default_index
            label = _clean(_DEFAULT_RE.sub(" ", part))
            if not label or _FILL_RE.fullmatch(label):
                continue
            if _FILL_RE.search(label):
                self.art.review("fill-in-option", label)
            if dflt:
                defaults += 1
            opts.append(Option(f"o{len(opts) + 1}", escape_spans(label), default=dflt and defaults == 1))
        return opts, defaults

    def _choice_from(self, text: str) -> Segment | None:
        art = self.art
        parts = _SLASH_RE.split(text)
        if len(parts) == 1:
            label = _clean(_DEFAULT_RE.sub(" ", text))
            if _FILL_RE.fullmatch(label) or not label:
                return None                       # left to the fill pass
            if not _DEFAULT_RE.search(text):
                if any(ch.isalnum() for ch in label):
                    art.review("option-single", text)
                return None
        opts, defaults = self._options(parts)
        if not opts:
            art.f += 1
            return Fill(f"f{art.f}", "")
        if defaults > 1:
            art.review("choice-multiple-defaults", text)
        art.c += 1
        return Choice(f"c{art.c}", opts)

    def _plain_choice(self, ln: _Line, consumed: list[bool], items: list, m: re.Match) -> None:
        art = self.art
        s = ln.s
        j = m.start()
        before = s[:j].rstrip()
        cands = [0]
        for ch in (":", _ATOM):
            idx = before.rfind(ch)
            if idx >= 0:
                cands.append(idx + 1)
        for dm in re.finditer(r"\s{2,}", before):
            cands.append(dm.end())
        for x in range(len(before) - 1, -1, -1):
            if consumed[x]:
                cands.append(x + 1)
                break
        for sm in re.finditer(r"[.;,!?](?=\s)", before):
            cands.append(sm.end())
        start = _left_run_edge(ln, max(cands), len(before))
        while start < len(before) and before[start].isspace():
            start += 1
        left = before[start:]
        if not left:
            art.review("default-without-options", s[max(0, j - 40):m.end() + 20])
            return
        left_parts = _SLASH_RE.split(left)
        uncertain = False
        head = left_parts[0]
        if len(head) > 40 or len(head.split()) > 5:
            words = head.split()
            cut = len(head) - len(words[-1])
            start += cut
            left_parts[0] = words[-1]
            uncertain = True
        right, pos = _scan_right(ln, m.end(), consumed)
        if len(left_parts) == 1 and not right:
            art.review("default-without-options", s[max(0, start - 20):m.end() + 20])
            return
        if any(consumed[start:pos]):
            art.review("choice-plain-text-overlap", s[start:pos])
            return
        parts = left_parts + right
        opts, defaults = self._options(parts, default_index=len(left_parts) - 1)
        if not opts:
            art.f += 1
            seg: Segment = Fill(f"f{art.f}", "")
        else:
            art.c += 1
            seg = Choice(f"c{art.c}", opts)
            if defaults > 1:
                art.review("choice-multiple-defaults", s[start:pos])
        art.review("choice-plain-text-uncertain" if uncertain else "choice-plain-text",
                   s[max(0, start - 30):pos + 10].replace(_ATOM, "…"))
        items.append((start, pos, seg))
        for x in range(start, pos):
            consumed[x] = True


def _left_run_edge(ln: _Line, lo: int, end: int) -> int:
    """Left edge of a plain-text choice whose last option ends at ``end``: the
    start of the source run that holds it, never left of ``lo``. A run boundary
    is crossed only when it sits on a spaced slash (``a / `` + ``b``), when the
    two runs are glued (no blank at the junction: ``800`` + ``kg/m³``) or when
    the right run opens a parenthesis (``kg/m³`` + `` (D0.9)``)."""
    s, r = ln.s, ln.r
    pos = end
    while pos > lo:
        run = r[pos - 1]
        y = pos - 1
        while y > lo and r[y - 1] == run:
            y -= 1
        if y <= lo:
            return lo
        left, right = s[lo:y], s[y:end]
        glued = not s[y - 1].isspace() and not s[y].isspace()
        if (re.search(r"(^|\s)/\s*$", left) or re.match(r"\s*/(\s|$)", right)
                or glued or right.lstrip().startswith("(")):
            pos = y
            continue
        return y
    return lo


def _scan_right(ln: _Line, pos: int, consumed: list[bool]) -> tuple[list[str], int]:
    """Options written after a default as "/ a / b": each ends at the next spaced
    slash, a run boundary, an atom, sentence punctuation or a double space;
    ``***`` is an option on its own. Returns (options, end position)."""
    s, n = ln.s, len(ln.s)
    right: list[str] = []
    slash = re.compile(r"\s*/\s*")
    while True:
        sm = slash.match(s, pos)
        if not sm or "/" not in s[pos:sm.end()]:
            break
        p2 = sm.end()
        if p2 < n and (consumed[p2] or ln.k[p2] == "o"):
            break
        fm = _FILL_RE.match(s, p2)
        if fm:
            end = fm.end()
        else:
            end = p2
            run = ln.r[p2] if p2 < n else -1
            while end < n:
                c = s[end]
                if c == _ATOM or consumed[end] or ln.r[end] != run:
                    break
                if c == "/" and ((end > 0 and s[end - 1].isspace()) or (end + 1 < n and s[end + 1].isspace())):
                    break
                if c in ".;:" and (end + 1 == n or s[end + 1].isspace()):
                    break
                if s.startswith("  ", end):
                    break
                end += 1
            while end > p2 and s[end - 1].isspace():
                end -= 1
        if end <= p2:
            break
        right.append(s[p2:end])
        pos = end
    return right, pos


def _concat(a: _Line, b: _Line) -> _Line:
    off = len(a.s)
    atoms = dict(a.atoms)
    atoms.update({p + off: v for p, v in b.atoms.items()})
    return _Line(a.s + b.s, a.k + b.k, a.f + b.f, a.r + [r + 10_000 for r in b.r], atoms)


def _plain_block(b: Block) -> str:
    if b.kind in ("para", "item"):
        return re.sub(r"\s+", " ", _plain_segs(b.segments).replace("**", "").replace("\\", "")).strip()
    return b.raw


def _plain_item(it) -> str:
    if isinstance(it, Div):
        return " ".join(_plain_block(b) for b in it.blocks)
    return _plain_block(it)


# ---------------------------------------------------------------- entry point


def _short(name: str) -> str:
    return PurePosixPath(name).stem.split()[0].upper()


def _references(zfs: dict[str, zipfile.ZipFile]) -> tuple[dict[str, dict], dict[str, str]]:
    records: dict[str, dict[str, str]] = {}
    for name in sorted(zfs):
        zf = zfs[name]
        if "Databases.xml" not in zf.namelist():
            continue
        db = _xml(zf, "Databases.xml")
        for table in db.iter(_B + "table"):
            cols = {c.get("id"): (c.get("name") or "") for c in table.iter(_B + "column")}
            for rec in table.iter(_B + "record"):
                rid = rec.get("id") or ""
                if not rid or rid in records:
                    continue
                vals = {}
                for v in rec.findall(_B + "value"):
                    cname = cols.get(v.get("column"), "")
                    if "non publi" in cname.lower():
                        continue          # unpublished editorial notes (initials, dates)
                    vals[cname] = re.sub(r"\s+", " ", v.text or "").strip()
                records[rid] = vals
    keys = reference_keys({rid: v.get("Short Code", "") for rid, v in records.items()})
    table: dict[str, dict] = {}
    for rid in sorted(records, key=lambda r: keys[r]):
        v = records[rid]
        remark = v.get("Remark", "")
        is_url = bool(re.match(r"(https?://|www\.)", remark, re.I))
        entry = {
            "code": v.get("Short Code", ""),
            "title": v.get("Full name", "") or v.get("Short Name", ""),
            "date": v.get("Date", ""),
            "publisher": v.get("Publisher/editor", ""),
            "link": remark if is_url else "",
        }
        if remark and not is_url:
            entry["remark"] = remark
        if v.get("Short Name"):
            entry["short_name"] = v["Short Name"]
        entry["doca_record"] = rid
        table[keys[rid]] = entry
    return table, keys


def import_doca(src: Path, out_root: Path, edition: str, tomes: list[str] | None = None) -> ImportReport:
    """Import the CCTB DOCA zip ``src`` (all tomes, or those named in ``tomes``,
    e.g. ``["T7"]``) into ``out_root``. Returns counts and the review rows."""
    src, out_root = Path(src), Path(out_root)
    with zipfile.ZipFile(src) as outer:
        require_members(outer, ".doca", src)
    _prepare_out(out_root)
    report = ImportReport()
    wanted = {t.upper() for t in tomes} if tomes else None
    with zipfile.ZipFile(src) as outer:
        names = sorted(n for n in outer.namelist() if n.lower().endswith(".doca"))
        zfs: dict[str, zipfile.ZipFile] = {}
        for name in names:
            zfs[name] = zipfile.ZipFile(io.BytesIO(_read(outer, name)))
        selected = [n for n in names if wanted is None or _short(n) in wanted
                    or PurePosixPath(n).stem.upper() in wanted]
        if wanted and len({_short(n) for n in selected}) < len(wanted):
            missing = wanted - {_short(n) for n in selected} - {PurePosixPath(n).stem.upper() for n in selected}
            if missing:
                raise ValueError(f"tomes not found in {src.name}: {sorted(missing)}")

        def global_review(reason, excerpt):
            report.review.append({"path": "", "block": "", "reason": reason, "excerpt": excerpt})

        codes: dict[str, str] = {}
        tome_nodes: dict[str, list[_Node]] = {}
        for name in names:
            zf = zfs[name]
            nodes = _number(_xml(zf, "Structure.xml"), _xml(zf, "Numbering.xml"),
                            global_review if name in selected else (lambda *a: None))
            tome_nodes[name] = nodes
            for nd in nodes:
                codes.setdefault(nd.id, nd.code)
        refs, ref_key = _references({n: zfs[n] for n in selected})
        writer = ArticleWriter(out_root, report, references(refs))
        for name in selected:
            tome = PurePosixPath(name).stem
            report.tomes.append(tome)
            _Importer(tome, zfs[name], tome_nodes[name], codes, ref_key, writer, edition, report).run()

    # the CCTB prints the tome A (TA) before T0; a tome's code is its short name without the T
    codes_of_tomes = sorted({_short(n).removeprefix("T") for n in selected}, key=lambda c: (c != "A", c))
    order = {"order": codes_of_tomes} if len(codes_of_tomes) > 1 else {}
    _dump({"scheme": "CCTB", "edition": edition, "main_lang": "fr", **order,
           "source": {"publisher": "SPW", "format": "DOCA", "file": src.name, "tomes": report.tomes}},
          out_root / "_scheme.yaml")
    _dump(refs, out_root / "_references.yaml")
    writer.finish()
    write_review(report.review, out_root / "_review.csv")
    build_index(out_root)
    return report
