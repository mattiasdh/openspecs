# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""BBW 2025 importer. Real-data tests use the published zip and
article list, skipped if absent; every output goes to a tmp folder."""
from __future__ import annotations

import csv
import io
import os
import zipfile
from pathlib import Path

import openpyxl
import pytest

from openspecs_import.__main__ import main
from openspecs_import.article import Div, load_article
from openspecs_import.importers.bbw import import_bbw, measure_entries
from openspecs_import.importers.common import ImportReport
from openspecs_import.inline import Choice, Fill
from openspecs_import.measures import measures
from openspecs_import.validate import validate_tree

ZIP = Path(os.environ.get("OPENSPECS_BBW_ZIP", ""))
XLSX = Path(os.environ.get("OPENSPECS_BBW_XLSX", ""))
HAVE = ZIP.is_file() and XLSX.is_file()
NO_DATA = "set OPENSPECS_BBW_ZIP and OPENSPECS_BBW_XLSX to the published BBW files"
needs_data = pytest.mark.skipif(not HAVE, reason=NO_DATA)


# ---------------------------------------------------------------- pure helpers


def test_measure_entries_maps_natures_and_units():
    assert measure_entries("FH", "m3") == ([{"unit": "m3", "nature": "QF"}], [])
    assert measure_entries("SOG", "m2") == ([{"unit": "m2", "nature": "PG"}], [])
    assert measure_entries("VH", "ton") == ([{"unit": "t", "nature": "QP"}], [])
    assert measure_entries("PM", None) == ([], [])          # nothing to measure, no row
    entries, rows = measure_entries("FH/VH", "m2")
    assert entries == [{"unit": "m2", "nature": "QF"}, {"unit": "m2", "nature": "QP"}]
    assert rows == ["measure-multiple-natures"]
    assert measure_entries("FH", "kW")[1] == ["measure-unit-unknown"]
    assert measure_entries("TP", None)[1] == ["measure-nature-unknown"]
    assert measure_entries("SOG", None)[1] == ["measure-unit-missing"]


def _fake_zip(tmp_path: Path, document: bytes) -> Path:
    inner = io.BytesIO()
    with zipfile.ZipFile(inner, "w") as z:
        z.writestr("word/document.xml", document)
        z.writestr("word/styles.xml", b'<w:styles xmlns:w="http://schemas.openxmlformats.org/'
                                      b'wordprocessingml/2006/main"/>')
    path = tmp_path / "bbw.zip"
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("BBW_2025.0_Deel_3_Dakwerken.docx", inner.getvalue())
    return path


def _fake_xlsx(tmp_path: Path) -> Path:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Kop", "Hfdstk", "Rubriek", "Artikel", "kop 1", "kop 2", "kop 3", "kop 4", "kop 5",
               "meetchar", "meetcode"])
    ws.append([1, "30.", "30.", "30.", "DAKOPBOUW", None, None, None, None, None, None])
    path = tmp_path / "list.xlsx"
    wb.save(path)
    return path


def test_doctype_is_refused(tmp_path):
    doc = (b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "boom">]>'
           b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>')
    with pytest.raises(ValueError, match="DOCTYPE"):
        import_bbw(_fake_zip(tmp_path, doc), _fake_xlsx(tmp_path), tmp_path / "out", "2025.0")


def test_xlsx_only_article_written_with_text_missing(tmp_path):
    doc = (b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
           b'<w:body/></w:document>')
    out = tmp_path / "out"
    report = import_bbw(_fake_zip(tmp_path, doc), _fake_xlsx(tmp_path), out, "2025.0")
    a = load_article(out / "30.nl.md")
    assert a.meta["id"] == "bbw:30" and a.meta["title"] == "DAKOPBOUW" and a.meta["spec_format"] == "1.0"
    assert a.meta["source_part"] == "3" and not (out / "_import.csv").exists()  # the DOCX has no ids of sections
    assert [r["reason"] for r in report.review] == ["text-missing"]


# ---------------------------------------------------------------- real data


def test_the_lines_of_the_bbw_are_its_measurement(tmp_path):
    p = lambda style, text: f'<w:p><w:pPr><w:pStyle w:val="{style}"/></w:pPr><w:r><w:t xml:space="preserve">{text}</w:t></w:r></w:p>'  # noqa: E731
    lines = ["meeteenheid: per m2", "aard van de overeenkomst: Forfaitaire Hoeveelheid (FH)"]
    doc = ('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + p("Heading1", "30.\tDAKOPBOUW")
           + p("Heading6", "Meting") + "".join(p("Normal", x) for x in lines) + "</w:body></w:document>").encode()
    path, out = _fake_xlsx(tmp_path), tmp_path / "out"
    wb = openpyxl.load_workbook(path)
    wb.active["J2"], wb.active["K2"] = "FH", "m2"
    wb.save(path)
    import_bbw(_fake_zip(tmp_path, doc), path, out, "2025.0")
    assert [b.raw for b in load_article(out / "30.nl.md").blocks()] == ["{measure#m1: | unit=m2 | nature=QF}"]
    assert [i for i in validate_tree(out) if i.level == "error"] == []


def _xlsx_codes(part: str) -> list[str]:
    wb = openpyxl.load_workbook(XLSX, read_only=True)
    rows = list(wb.worksheets[0].iter_rows(min_row=2, values_only=True))
    wb.close()
    return [str(r[3]).strip().rstrip(".") for r in rows if r[3] and str(r[3]).startswith(part)]


@pytest.fixture(scope="module")
def part3(tmp_path_factory):
    if not HAVE:
        pytest.skip(NO_DATA)
    out = tmp_path_factory.mktemp("bbw-3")
    return out, import_bbw(ZIP, XLSX, out, "2025.0", parts=["3"])


def _arts(root: Path):
    return {p: load_article(p) for p in sorted(root.rglob("*.md"))}


def _by_code(root: Path, code: str):
    stem = code.replace(".", "-")
    hits = list(root.rglob(f"{stem}.nl.md"))
    assert len(hits) == 1, f"{code}: {hits}"
    return load_article(hits[0])


@needs_data
def test_article_count_matches_xlsx_part3(part3):
    out, report = part3
    assert isinstance(report, ImportReport)
    codes = _xlsx_codes("3")
    assert len(codes) == 745
    arts = _arts(out)
    got = {a.meta["code"] for a in arts.values()}
    assert set(codes) <= got
    extra = got - set(codes)
    not_in_list = {r["path"] for r in report.review if r["reason"] == "not-in-list"}
    assert len(extra) == len(not_in_list)
    assert report.articles == len(arts) == len(codes) + len(extra)
    for p, a in arts.items():
        assert a.meta["id"] == f"bbw:{a.meta['code']}"
        assert a.meta["scheme"] == "BBW" and a.meta["lang"] == "nl" == a.meta["main_lang"]
    assert (out / "30-1" / "30-13-130.nl.md").is_file()
    assert (out / "30.nl.md").is_file()


@needs_data
def test_meetchar_to_measure(part3):
    out, _ = part3
    a = _by_code(out, "30.13.130")
    assert a.meta["kind"] == "article"
    assert [(m.unit, m.nature) for m in measures(a)] == [("m3", "QF")] and "measure" not in a.meta
    assert [(m.unit, m.nature, m.method) for m in measures(_by_code(out, "30.13.110"))] == [
        (None, "PM", "Inbegrepen in art. 30.10.")]                              # PM: listed, not measured, no unit
    assert [r.key for r in a.rubrics] == ["measure"]


@needs_data
def test_keuze_to_choice(part3):
    out, _ = part3
    a = _by_code(out, "30.13.100")
    labels = [[o.label for o in c.options] for c in a.choices()]
    assert ["C18", "C20", "C22", "C24"] in labels
    assert not any(o.default for c in a.choices() for o in c.options)
    # "A2.1 / ..." keeps A2.1; the bare "..." is the manual-input marker
    assert ["A2.1"] in labels


@needs_data
def test_ofwel_variants(part3):
    out, _ = part3
    a = _by_code(out, "30.13.100")
    rub = next(r for r in a.rubrics if r.key == "materials.general")
    divs = [it for it in rub.items if isinstance(it, Div) and it.kind == "variant"]
    assert [d.attrs["label"][:20] for d in divs[:3]] == [
        "Oregon Pine kwalitei", "(Noord-) Europees gr", "Europees of inlands "]
    # the three are consecutive items: one group
    i = rub.items.index(divs[0])
    assert rub.items[i:i + 3] == divs[:3]
    assert not any("default" in d.attrs for d in divs)
    assert len({d.id for d in a.divs()}) == len(list(a.divs()))


@needs_data
def test_optional_extra_and_rubrics(part3):
    out, report = part3
    a = _by_code(out, "30.12")
    keys = [r.key for r in a.rubrics]
    assert keys[:3] == ["materials", "materials.general", "materials.extra"]
    extra = next(r for r in a.rubrics if r.key == "materials.extra")
    assert extra.items and all(isinstance(it, Div) and it.kind == "optional" for it in extra.items)
    ex = next(r for r in a.rubrics if r.key == "execution.extra")
    assert all(isinstance(it, Div) and it.kind == "optional" for it in ex.items)
    # "… zij zijn geschaafd" -> a fill with an empty hint
    assert any(isinstance(s, Fill) and s.hint == "" for b in extra.items[0].blocks for s in b.segments)


@needs_data
def test_review_csv(part3):
    out, report = part3
    with open(out / "_review.csv", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
    assert rows and list(rows[0]) == ["path", "block", "reason", "excerpt"]
    assert len(rows) == len(report.review)
    assert all(r["reason"] for r in rows)


@needs_data
def test_output_validates(part3):
    out, _ = part3
    errors = [i for i in validate_tree(out) if i.level == "error"]
    assert errors == [], errors[:5]


@needs_data
def test_cli_and_stable_ids(part3, tmp_path, capsys):
    out, _ = part3
    again = tmp_path / "again"
    assert main(["bbw", str(ZIP), str(XLSX), str(again), "--edition", "2025.0", "--part", "3"]) == 0
    assert "articles written" in capsys.readouterr().out
    first = {p.relative_to(out): p.read_bytes() for p in out.rglob("*") if p.is_file()}
    second = {p.relative_to(again): p.read_bytes() for p in again.rglob("*") if p.is_file()}
    assert first == second
    # choices survive a parse round trip
    assert any(isinstance(s, Choice) for a in _arts(again).values() for s in a.choices())


# ---------------------------------------------------------------- review fixes (round 1)


def _sym_doc(body: bytes) -> bytes:
    return (b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
            b'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">30.\tDAKOPBOUW'
            b'</w:t></w:r></w:p>'
            b'<w:p><w:pPr><w:pStyle w:val="Heading6"/></w:pPr><w:r><w:t>Omschrijving</w:t></w:r></w:p>'
            + body + b'</w:body></w:document>')


def test_sym_unknown_row(tmp_path):
    doc = _sym_doc(b'<w:p><w:r><w:t xml:space="preserve">dikte </w:t><w:sym w:font="Symbol" w:char="F0A3"/>'
                   b'<w:t xml:space="preserve"> 5 mm, teken </w:t><w:sym w:font="Webdings" w:char="F061"/>'
                   b'<w:t xml:space="preserve"> hier, </w:t></w:r>'
                   b'<w:r><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/></w:rPr><w:t>\xc2\xa3</w:t></w:r>'
                   b'<w:r><w:t xml:space="preserve"> 3 mm</w:t></w:r></w:p>')
    out = tmp_path / "out"
    report = import_bbw(_fake_zip(tmp_path, doc), _fake_xlsx(tmp_path), out, "2025.0")
    text = (out / "30.nl.md").read_text(encoding="utf-8")
    assert "dikte ≤ 5 mm" in text
    rows = [r for r in report.review if r["reason"] == "symbol-unknown"]
    assert len(rows) == 1 and "Webdings" in rows[0]["excerpt"] and rows[0]["block"]
    assert "teken [symbool Webdings F061] hier, ≤ 3 mm" in text     # Symbol-font text: £ is ≤


def test_sym_char_table():
    from openspecs_import.importers.common import sym_char
    assert sym_char("Symbol", "F0B3") == "≥"
    assert sym_char("Symbol", "F072") == "ρ"
    assert sym_char("Symbol", "F0D6") == "√"
    assert sym_char("MT Symbol", "F044") == "Δ"
    assert sym_char("Wingdings", "F0FC") == "✓"
    assert sym_char("Webdings", "F061") is None


@pytest.fixture(scope="module")
def part012(tmp_path_factory):
    if not HAVE:
        pytest.skip(NO_DATA)
    out = tmp_path_factory.mktemp("bbw-012")
    return out, import_bbw(ZIP, XLSX, out, "2025.0", parts=["0", "1", "2"])


def _text(root: Path, code: str) -> str:
    hits = list(root.rglob(code.replace(".", "-") + ".nl.md"))
    assert len(hits) == 1, f"{code}: {hits}"
    return hits[0].read_text(encoding="utf-8")


@needs_data
def test_sym_le_ge(part012):
    out, _ = part012
    assert "onderdompeling ≤ 5%" in _text(out, "20.38")


@needs_data
def test_ellipsis_etc_stays_text(part012):
    out, report = part012
    text = _text(out, "01.02")
    assert "(graafmachines, kranen, …)" in text
    assert "kranen, {fill" not in text
    assert not any(r["reason"] == "fill-after-comma" for r in report.review)


@needs_data
def test_figure_placeholder_row(part012):
    out, report = part012
    assert "[figuur niet overgenomen]" in _text(out, "04.20")
    rows = [r for r in report.review if r["reason"] == "figure-dropped" and r["path"].endswith("04-20.nl.md")]
    assert len(rows) == 1 and rows[0]["block"]
    # a PNG drawing is copied to media/ and written as a figure
    fig = [b for b in _by_code(out, "12.10").blocks() if b.kind == "figure"]
    assert fig and fig[0].raw.startswith("![")
    target = fig[0].raw[fig[0].raw.index("(") + 1:-1]
    assert (out / "12-1" / target).resolve().is_file()
    assert target.startswith("../media/")


@needs_data
def test_variant_extends_over_table(part012):
    out, _ = part012
    a = _by_code(out, "15.21")
    rub = next(r for r in a.rubrics if r.key == "materials.general")
    divs = [it for it in rub.items if isinstance(it, Div) and it.kind == "variant"]
    assert len(divs) == 2
    assert rub.items.index(divs[1]) == rub.items.index(divs[0]) + 1
    assert any(b.kind == "table" for b in divs[0].blocks)
    assert divs[1].attrs["label"].startswith("Stortklaar staalvezelbeton")


@needs_data
def test_subrubric_has_parent(part012):
    out, _ = part012
    text = _text(out, "20.13.319")
    assert "{#materials}" in text
    assert text.index("{#materials}") < text.index("### Specificaties {#materials.general}")


@needs_data
def test_bold_kept(part012):
    out, _ = part012
    assert "**hoofdstukken 04, 05, 07 en 08**" in _text(out, "03.06.500")


# ---------------------------------------------------------------- fix round 2


@pytest.fixture(scope="module")
def part45(tmp_path_factory):
    if not HAVE:
        pytest.skip(NO_DATA)
    out = tmp_path_factory.mktemp("bbw-45")
    return out, import_bbw(ZIP, XLSX, out, "2025.0", parts=["4", "5"])


@needs_data
def test_ellipsis_after_slash_is_fill(part012):
    out, _ = part012
    text = _text(out, "23.30")
    assert "tegen de spouw isolatie / {fill#" in text
    assert "isolatie / ..." not in text


@needs_data
def test_ellipsis_after_artikel_is_fill(part3):
    out, _ = part3
    text = _text(out, "34.25")
    assert "volgens artikel {fill#" in text
    assert "volgens artikel ..." not in text


@needs_data
def test_ellipsis_after_comma_is_text(part012):
    out, _ = part012
    text = _text(out, "01.02")
    assert "(graafmachines, kranen, …)" in text
    assert "kranen, {fill" not in text


@needs_data
def test_variant_no_merge_same_depth_56_10_100(part45):
    out, report = part45
    a = _by_code(out, "56.10.100")
    rub = next(r for r in a.rubrics if any(isinstance(it, Div) and it.kind == "variant" for it in r.items))
    items = rub.items
    first = next(x for x, it in enumerate(items) if isinstance(it, Div) and it.kind == "variant")
    group = []
    for it in items[first:]:
        if not (isinstance(it, Div) and it.kind == "variant"):
            break
        group.append(it)
    assert len(group) == 4
    assert not any("Plaatbekleding" in b.raw for d in group for b in d.blocks)
    assert any(r["reason"] == "variant-split" and r["path"].endswith("56-10-100.nl.md") for r in report.review)


@needs_data
def test_te_schrappen_heading_own_div_01_26_200(part012):
    out, _ = part012
    a = _by_code(out, "01.26.200")
    divs = [it for r in a.rubrics for it in r.items if isinstance(it, Div) and it.kind == "optional"]
    head = next(d for d in divs if any("Deel architectuur" in b.raw for b in d.blocks))
    assert len(head.blocks) == 1
    after = divs[divs.index(head) + 1:]
    assert len(after) >= 10 and all(len(d.blocks) >= 1 for d in after)


@needs_data
def test_literal_asterisk_escaped(part45):
    out, _ = part45
    text = _text(out, "40.21")
    assert "(SKG\\*\\* of gelijkwaardig)" in text
    assert "(SKG** of" not in text
