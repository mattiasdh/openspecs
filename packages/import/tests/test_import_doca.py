# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""CCTB DOCA importer. Real-data tests use the SPW zip, skipped if absent."""
from __future__ import annotations

import csv
import io
import os
import re
import time
import zipfile
from pathlib import Path, PurePosixPath
from xml.sax.saxutils import escape

import pytest
import yaml

from openspecs_import.__main__ import main
from openspecs_import.article import load_article
from openspecs_import.block_ids import Stripped, strip_library
from openspecs_import.importers import common
from openspecs_import.importers.doca import (
    ImportReport,
    import_doca,
    reference_keys,
    slugify_ref,
)
from openspecs_import.inline import _ID, Choice, Link, Ref
from openspecs_import.intermediate.article import Article, Block, Rubric
from openspecs_import.intermediate.article import write_article as write_draft
from openspecs_import.measures import measures
from openspecs_import.scheme import office_scheme
from conversion import convert_folder
from openspecs_import.validate import validate_tree

ZIP = Path(os.environ.get("OPENSPECS_CCTB_ZIP", ""))
NO_ZIP = "set OPENSPECS_CCTB_ZIP to the published CCTB zip"
needs_zip = pytest.mark.skipif(not ZIP.is_file(), reason=NO_ZIP)


# ---------------------------------------------------------------- pure helpers


def test_slugify_ref_matches_ref_id_grammar():
    assert slugify_ref("NBN EN 13163") == "NBN-EN-13163"
    assert slugify_ref("NBN EN 13384-2:2015+A1") == "NBN-EN-13384-2-2015+A1"
    assert slugify_ref("Buildwise Article Dossier (2022/01.08)") == "Buildwise-Article-Dossier-2022-01.08"
    assert slugify_ref("Arrêté royal") == "Arrete-royal"
    for code in ("NBN EN 13163", "a{b}c|d#e=f:g\\h", "  ", "Loi 2022-11-06"):
        assert _ID.fullmatch(slugify_ref(code) or "x")


def test_reference_keys_collisions_are_numbered_by_record_id():
    keys = reference_keys({"30": "NBN EN 1", "10": "NBN EN 1", "20": "NBN-EN-1", "5": ""})
    assert keys == {"10": "NBN-EN-1", "20": "NBN-EN-1-2", "30": "NBN-EN-1-3", "5": "ref-5"}


# ---------------------------------------------------------------- a small tome


_NS = "http://TurpinVision.nl/DocA/"
# section id -> its text, a paragraph on each line
_SECTIONS = {
    "h1": "DESCRIPTION", "t1": "1. Une note a~2~ et <b>\nDeux", "h2": "MESURAGE",
    "u": "unité de mesure", "c": "code de mesurage", "n": "nature du marché",
}


def _fake_doca(tmp_path: Path, unit: str, code: str, nature: str, level: str = "") -> Path:
    """A zip with one tome of one article, with these three texts for its measurement."""
    def content(sid: str, text: str) -> str:
        ps = "".join(f"<c:p><c:t><c:tVal>{escape(p)}</c:tVal></c:t></c:p>" for p in text.split("\n"))
        return f'<c:section id="{sid}">{ps}</c:section>'

    texts = {**_SECTIONS, "u1": unit, "c1": code, "n1": nature}
    parts = {
        "Structure.xml": f"""<s:structure xmlns:s="{_NS}Structure"><s:node id="900" label="Fondations" basedOn="123126">
            <s:sec id="h1"><s:sec id="t1"/></s:sec>
            <s:sec id="h2"><s:sec id="u"><s:sec id="u1"/></s:sec><s:sec id="c"><s:sec id="c1"/></s:sec>
            <s:sec id="n"><s:sec id="n1"/></s:sec></s:sec></s:node></s:structure>""",
        "Numbering.xml": f'<n:numbering xmlns:n="{_NS}Numbering"><n:level lvl="1" {level}/></n:numbering>',
        "Content.xml": f'<c:content xmlns:c="{_NS}Content">{"".join(content(*x) for x in texts.items())}</c:content>',
        "Relations.xml": f'<r:relations xmlns:r="{_NS}Relations"/>', "Styling.xml": f'<y:styling xmlns:y="{_NS}Styling"/>',
    }
    tome = io.BytesIO()
    with zipfile.ZipFile(tome, "w") as z:
        for name, xml in parts.items():
            z.writestr(name, xml)
    path = tmp_path / "cctb.zip"
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("T1 Gros oeuvre.doca", tome.getvalue())
    return path


def _import_rows(root: Path) -> list[list[str]]:
    text = (root / "_import.csv").read_text(encoding="utf-8-sig")
    rows = list(csv.reader(text.splitlines(), delimiter=";"))
    assert rows[0] == ["path", "block", "section"]
    return rows[1:]


def test_a_measurement_in_the_words_it_prints_takes_the_place_of_its_lines(tmp_path):
    out = tmp_path / "out"
    report = import_doca(_fake_doca(tmp_path, "m²", "", "QF"), out, "01.13")
    a = load_article(out / "1.fr.md")
    assert list(a.meta)[:2] == ["spec_format", "id"] and a.meta["source_doca_node"] == "900"
    assert [b.raw for b in a.blocks()][-1] == "{measure#m1: | unit=m2 | nature=QF}"
    assert _import_rows(out) == [["1.fr.md", "1", "t1"], ["1.fr.md", "2", "t1"], ["1.fr.md", "3", "u1"],
                                 ["1.fr.md", "3", "n1"]]
    assert [b.id for b in a.blocks() if b.id] == [] and len(list(a.blocks())) == 3
    assert report.articles == 1 and [i for i in validate_tree(out) if i.level == "error"] == []


def _tomes(tmp_path: Path, title: str = " Titre") -> Path:
    """A zip with the tomes T1, T0 and TA, each with one article numbered by the letter of its tome."""
    path = tmp_path / "tomes.zip"
    with zipfile.ZipFile(path, "w") as outer:
        for node, (tome, level) in enumerate([("T1", ""), ("T0", 'start="0"'), ("TA", 'format="UpperLatin"')], 901):
            (tmp_path / tome).mkdir()
            one = _fake_doca(tmp_path / tome, "m", "", "QF", level)
            with zipfile.ZipFile(one) as z:
                inner = zipfile.ZipFile(io.BytesIO(z.read("T1 Gros oeuvre.doca")))
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as z:
                for name in inner.namelist():
                    z.writestr(name, inner.read(name).replace(b'id="900"', f'id="{node}"'.encode()))
            outer.writestr(f"{tome}{title}.doca", buf.getvalue())
    return path


@pytest.mark.parametrize("tomes, order", [(None, ["A", "0", "1"]), (["T1", "TA"], ["A", "1"]), (["T0"], None)])
def test_the_scheme_holds_the_order_of_the_imported_tomes(tmp_path, tomes, order):
    out = tmp_path / "out"
    import_doca(_tomes(tmp_path), out, "01.13", tomes=tomes)
    scheme = yaml.safe_load((out / "_scheme.yaml").read_text(encoding="utf-8"))
    assert scheme.get("order") == order and ("order" in scheme) == (order is not None)


def test_a_tome_named_by_its_code_alone(tmp_path):
    out = tmp_path / "out"
    import_doca(_tomes(tmp_path, title=""), out, "01.13", tomes=["T0", "TA"])
    scheme = yaml.safe_load((out / "_scheme.yaml").read_text(encoding="utf-8"))
    assert scheme["order"] == ["A", "0"]


def test_a_review_row_names_the_block_of_the_measurement(tmp_path):
    out = tmp_path / "out"
    writer = common.ArticleWriter(out, ImportReport())
    lines = [Block(f"b{n}", "para", t) for n, t in enumerate(("Unité de mesure : m²", "Nature du marché : QF"), 1)]
    meta = {"id": "cctb:1", "code": "1", "title": "T", "lang": "fr", "measure": [{"unit": "m2", "nature": "QF"}]}
    writer.write(PurePosixPath("1.fr.md"), Article(meta, [Rubric("measure", "MESURAGE", 2, [], lines)]),
                 [(lines[1], "why", "text")], {id(b): b.id for b in lines})
    writer.finish()
    assert [r["block"] for r in writer.report.review] == ["1"]


def test_an_article_without_a_form_in_1_0_is_told(tmp_path):
    writer = common.ArticleWriter(tmp_path, ImportReport())
    writer.write(PurePosixPath("1.fr.md"), Article({"id": "x", "code": "1", "title": "T", "measure": "m2"}), [], {})
    assert [(r["path"], r["reason"]) for r in writer.report.review] == [("1.fr.md", "article-write-failed")]
    assert not (tmp_path / "1.fr.md").exists() and writer.report.articles == 0


@pytest.mark.parametrize("rel", ["/1.fr.md", "../1.fr.md", "a/../../1.fr.md", "a\\1.fr.md", "C:1.fr.md", "a/C:/1.fr.md"])
def test_a_path_that_leaves_the_output_folder_is_not_written(tmp_path, rel):
    out = tmp_path / "out" / "lib"
    out.mkdir(parents=True)
    rel = PurePosixPath(str(tmp_path / "abs.fr.md") if rel == "/1.fr.md" else rel)
    writer = common.ArticleWriter(out, ImportReport())
    writer.write(rel, Article({"id": "cctb:1", "code": "1", "title": "T", "lang": "fr"}), [], {})
    assert [(r["path"], r["reason"]) for r in writer.report.review] == [(rel.as_posix(), "article-write-failed")]
    assert writer.report.articles == 0 and [p for p in tmp_path.rglob("*") if p.is_file()] == []


def test_a_numbering_that_starts_with_a_slash_writes_nothing_outside(tmp_path):
    src = _fake_doca(tmp_path, "m²", "", "QF", level=f'before="{tmp_path.as_posix()}/esc"')
    report = import_doca(src, tmp_path / "out", "01.13")
    assert report.articles == 0 and "article-write-failed" in [r["reason"] for r in report.review]
    assert list(tmp_path.glob("esc*")) == []


@pytest.mark.parametrize("measure", [
    ("m²", "Surface nette", "QF"), ("pc", "Par pièce", "QF (par défaut) / QP"), ("m² (par défaut) / m³", "Net", "QF"), ("-", "Inclus", "PM"),
    ("fft", "", "PG"), ("- (par défaut) / fft", "Inclus (par défaut)", "PM (par défaut) / PG"), ("m² / pc / fft", "Net", "QF / PG"),
])
def test_an_import_equals_the_conversion_of_its_drafts(tmp_path, monkeypatch, measure):
    """What the importer builds, written as drafts and converted file by file, is what it writes."""
    source, new, old = _fake_doca(tmp_path, *measure), tmp_path / "new", tmp_path / "old"
    import_doca(source, new, "01.13")
    monkeypatch.setattr(common, "convert_import", lambda a, scheme, refs: (write_draft(a), [], {}, ""))
    monkeypatch.setattr(common, "strip_library", lambda *args, **kwargs: Stripped())  # drafts keep their block ids
    import_doca(source, old, "01.13")
    assert "spec_format" not in (old / "1.fr.md").read_text(encoding="utf-8")
    convert_folder(old)
    strip_library(old)
    files = lambda root: {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}  # noqa: E731
    now, was = files(new), files(old)
    # the second _review.csv names the blocks that a measurement took the place of by their ids
    assert {k: v for k, v in now.items() if k != "_review.csv"} == {k: v for k, v in was.items() if k != "_review.csv"}


# ---------------------------------------------------------------- real data


@pytest.fixture(scope="module")
def t7(tmp_path_factory):
    if not ZIP.is_file():
        pytest.skip(NO_ZIP)
    out = tmp_path_factory.mktemp("cctb-t7")
    t0 = time.perf_counter()
    report = import_doca(ZIP, out, "01.13", tomes=["T7"])
    elapsed = time.perf_counter() - t0
    return out, report, elapsed


@pytest.fixture(scope="module")
def t3(tmp_path_factory):
    if not ZIP.is_file():
        pytest.skip(NO_ZIP)
    out = tmp_path_factory.mktemp("cctb-t3")
    return out, import_doca(ZIP, out, "01.13", tomes=["T3"])


def _articles(root: Path):
    return {p: load_article(p) for p in sorted(root.rglob("*.md"))}


def _by_code(root: Path, code: str):
    for p, a in _articles(root).items():
        if a.meta.get("code") == code:
            return p, a
    raise AssertionError(f"no article with code {code}")


@needs_zip
def test_t7_report_and_files(t7):
    out, report, elapsed = t7
    assert isinstance(report, ImportReport)
    assert elapsed < 60, f"T7 import took {elapsed:.1f}s"
    # 583 nodes in T7, 23 of them '-' placeholders (counted for numbering, not written)
    assert report.placeholders == 23
    assert report.articles == 583 - 23
    assert len(list(out.rglob("*.md"))) == report.articles
    scheme = yaml.safe_load((out / "_scheme.yaml").read_text(encoding="utf-8"))
    assert scheme["scheme"] == "CCTB" and scheme["edition"] == "01.13" and scheme["main_lang"] == "fr"
    with open(out / "_review.csv", encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    assert list(rows[0].keys()) == ["path", "block", "reason", "excerpt"] if rows else True
    assert len(rows) == len(report.review)


@needs_zip
def test_codes_t7(t7):
    out, _, _ = t7
    p, a = _by_code(out, "71.11.1a")
    assert a.meta["id"] == "cctb:140829"
    assert a.meta["kind"] == "article"
    assert a.meta["parent"] == "71.11.1"
    assert p.relative_to(out).as_posix() == "71-1/71-11-1a.fr.md"
    tome = load_article(out / "7.fr.md")
    assert tome.meta["code"] == "7" and tome.meta["kind"] == "general" and "parent" not in tome.meta
    # the cross-tome link to the T3 article resolves to its code
    links = [s.target for a in _articles(out).values() for b in a.blocks() for s in b.segments
             if isinstance(s, Link)]
    assert "CCTB 37.12.1" in links


@needs_zip
def test_rubric_keys_known(t7):
    out, _, _ = t7
    known = set(office_scheme().rubrics)
    keys = {r.key for a in _articles(out).values() for r in a.rubrics}
    assert keys and keys <= known, keys - known
    helps = [r for a in _articles(out).values() for r in a.rubrics if r.key == "help"]
    assert helps and all("noprint" in r.classes for r in helps)


@needs_zip
def test_choice_default_extracted(t3):
    out, _ = t3
    # "Formes de pente liées au ciment en béton léger" (node 147355)
    _, a = _by_code(out, "31.12.1c")
    assert a.meta["id"] == "cctb:147355"
    assert a.meta["title"] == "Formes de pente liées au ciment en béton léger"
    general = next(r for r in a.rubrics if r.key == "materials.general")
    first = next(s for b in general.items if hasattr(b, "segments") for s in b.segments
                 if isinstance(s, Choice))
    assert first.id == "c1"
    assert [o.label for o in first.options if o.default] == ["argile expansée"]
    assert "chanvre" in [o.label for o in first.options]
    variants = [d for d in a.divs() if d.kind == "variant"]
    assert any(d.attrs.get("default") is True for d in variants)
    assert [(m.id, m.unit, m.nature, m.noprint) for m in measures(a)] == [("m1", "m2", "QF", True), ("m2", "m3", "QF", True)]
    ids = {d.id for d in variants}
    assert all(m.when and set(m.when) <= ids for m in measures(a))


@needs_zip
def test_refs_resolved_not_empty(t7):
    out, _, _ = t7
    refs = yaml.safe_load((out / "_references.yaml").read_text(encoding="utf-8"))
    assert len(refs) > 3000
    for key, rec in list(refs.items())[:200]:
        assert _ID.fullmatch(key)
        assert set(rec) >= {"code", "title", "date", "publisher", "link"}
        assert not any("Observations" in str(k) for k in rec)
    text = "\n".join(p.read_text(encoding="utf-8") for p in out.rglob("*.md"))
    assert not re.search(r"selon\s*\(\s*\)", text)
    assert not re.search(r"selon (la |le |l')?\s*\)", text)
    used = {s.key for a in _articles(out).values() for b in a.blocks() for s in b.segments
            if isinstance(s, Ref)}
    assert len(used) > 50 and used <= set(refs)


@needs_zip
def test_ids_stable_between_runs(t7, tmp_path):
    out, _, _ = t7
    again = tmp_path / "again"
    assert main(["cctb", str(ZIP), str(again), "--edition", "01.13", "--tome", "T7"]) == 0
    first = {p.relative_to(out).as_posix(): p.read_bytes() for p in out.rglob("*") if p.is_file()}
    second = {p.relative_to(again).as_posix(): p.read_bytes() for p in again.rglob("*") if p.is_file()}
    assert first.keys() == second.keys()
    assert [k for k in first if first[k] != second[k]] == []
    _, a = _by_code(out, "71.11.1a")
    assert a.meta["source_doca_node"] == "140829" and "measure" not in a.meta
    # the blocks that hold only a measurement added to the text came from nowhere
    came = {str(n) for n, b in enumerate(a.blocks(), 1) if not (b.raw.startswith("{measure#") and "| noprint}" in b.raw)}
    assert {r[1] for r in _import_rows(out) if r[0] == "71-1/71-11-1a.fr.md"} == came


@needs_zip
def test_output_validates(t7):
    out, _, _ = t7
    errors = [i for i in validate_tree(out) if i.level == "error"]
    assert errors == [], errors[:10]


@needs_zip
def test_t3_media_and_validates(t3):
    out, _ = t3
    media = sorted(p.name for p in (out / "media").iterdir())
    assert len(media) == 9 and all(re.fullmatch(r"\d+\.(jpg|jpeg|png|gif)", m) for m in media)
    errors = [i for i in validate_tree(out) if i.level == "error"]
    assert errors == [], errors[:10]


# ---------------------------------------------------------------- symbols, sub- and superscripts


def _block(a, bid: str):
    return next(b for b in a.blocks() if b.id == bid)


def _choices(b):
    return [s for s in b.segments if isinstance(s, Choice)]


@needs_zip
def test_sub_in_option_36_61_1a_b42(t3):
    out, _ = t3
    # source: B<sub>300</sub> 30 (par défaut) / B<sub>600</sub> 30 / ***, the sub runs unstyled
    _, a = _by_code(out, "36.61.1a")
    b = _block(a, "b42")
    cs = _choices(b)
    assert len(cs) == 1, b.raw
    assert [(o.label, o.default) for o in cs[0].options] == [("B₃₀₀ 30", True), ("B₆₀₀ 30", False)]
    assert "}600" not in b.raw and "}300" not in b.raw


@needs_zip
def test_sub_in_option_34_22_2b_b21(t3):
    out, _ = t3
    # source: B<sub>roof</sub> (t1) (par défaut) / F<sub>roof</sub> / ***
    _, a = _by_code(out, "34.22.2b")
    b = _block(a, "b21")
    cs = _choices(b)
    assert len(cs) == 1, b.raw
    labels = [o.label for o in cs[0].options]
    assert labels[0] == "Broof (t1)" and cs[0].options[0].default
    assert labels[1] == "Froof"
    assert "}roof" not in b.raw


@needs_zip
def test_left_edge_31_12_1c(t3):
    out, _ = t3
    _, a = _by_code(out, "31.12.1c")
    hits = [b for b in a.blocks() if "est inférieure à" in b.raw and "0.25" in b.raw]
    assert hits
    for b in hits:
        for c in _choices(b):
            assert not any("inférieure" in o.label for o in c.options), b.raw
    b = next(b for b in hits if "0.2 " in _plain(b) or "o1=0.2 " in b.raw)
    c = next(c for c in _choices(b) if any(o.label == "0.25" for o in c.options))
    assert c.options[0].label == "0.2"


def _plain(b):
    return "".join(getattr(s, "text", "") for s in b.segments)


@needs_zip
def test_left_edge_stops_at_sentence(t3):
    out, _ = t3
    _, a = _by_code(out, "36.61.1a")
    labels = [o.label for c in a.choices() for o in c.options]
    assert "Bs2d0" in labels
    bad = [(p.name, o.label) for p, x in _articles(out).items() for c in x.choices() for o in c.options
           if re.search(r"[.;!?] +[A-ZÀ-Ý]", o.label)]       # a sentence end ("min. 300" is not)
    assert bad == []


@needs_zip
def test_optional_one_div_per_paragraph(t3):
    out, _ = t3
    _, a = _by_code(out, "31.12.1c")
    extra = next(r for r in a.rubrics if r.key == "materials.extra")
    opts = [it for it in extra.items if getattr(it, "kind", None) == "optional"]
    assert len(opts) == 14
    assert all(len(d.blocks) == 1 for d in opts)


@needs_zip
def test_fill_in_option_review_row(t3):
    out, report = t3
    rows = [r for r in report.review if r["reason"] == "fill-in-option"]
    assert rows
    flagged = {r["path"] for r in rows}
    for p, a in _articles(out).items():
        for c in a.choices():
            for o in c.options:
                if "***" in o.label.replace("\\*", "*") and o.label.replace("\\*", "*").strip() != "***":
                    assert p.relative_to(out).as_posix() in flagged, (p, o.label)


@needs_zip
def test_symbol_font_runs_mapped(t3):
    out, report = t3
    p, a = _by_code(out, "32.41.1a")
    text = p.read_text(encoding="utf-8")
    assert re.search(r"valeur λ\s≤", text) and not re.search(r"valeur l\s≤", text)
    # a no-break space in a Symbol run stays a space (Symbol 0xA0 is the euro slot)
    assert not [q for q in out.rglob("*.md") if "λ€" in q.read_text(encoding="utf-8")]


def test_doca_font_name_normalised():
    from openspecs_import.importers.doca import _font_name
    assert _font_name("'Symbol'") == "symbol"
    assert _font_name("'Arial','sans-serif'") == "arial"
    assert _font_name("Symbol, serif") == "symbol"
    assert _font_name(None) == ""
