# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Library index (_index.csv): the lookup file a reader uses without the whole folder."""
from __future__ import annotations

import csv
import os
from pathlib import Path

import pytest

from openspecs_import.importers.bbw import import_bbw
from openspecs_import.importers.doca import import_doca
from openspecs_import.index import HEADER, build_index
from openspecs_import.validate import article_files

ZIP = Path(os.environ.get("OPENSPECS_CCTB_ZIP", ""))
needs_zip = pytest.mark.skipif(not ZIP.is_file(), reason="set OPENSPECS_CCTB_ZIP to the published CCTB zip")

ART = """---
id: {id}
scheme: CCTB
edition: '01.13'
code: '{code}'
title: {title}
kind: {kind}
lang: {lang}
main_lang: fr
---

## Description {{#scope}}

Texte. ^b1
"""


def write(root: Path, rel: str, **kw) -> None:
    kw = {"id": "cctb:1", "code": "1", "title": "T", "kind": "article", "lang": "fr", **kw}
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(ART.format(**kw), encoding="utf-8", newline="\n")


def rows_of(path: Path) -> list[list[str]]:
    with open(path, encoding="utf-8-sig", newline="") as fh:
        return list(csv.reader(fh, delimiter=";"))


def make_lib(tmp_path: Path) -> Path:
    lib = tmp_path / "lib"
    write(lib, "31-1/b.fr.md", id="cctb:2", code="31.12.1b", title="B")
    write(lib, "31-1/a.nl.md", id="cctb:1", code="31.12.1a", title="A nl", lang="nl")
    write(lib, "31-1/a.fr.md", id="cctb:1", code="31.12.1a", title="A fr")
    write(lib, "media/skip.fr.md", id="cctb:9", code="99")
    (lib / "README.md").write_text("# lib\n", encoding="utf-8")
    return lib


def test_header_is_pinned():
    assert HEADER == ["code", "id", "kind", "lang", "title", "path"]


def test_index_synthetic_columns_sort_and_bom(tmp_path):
    lib = make_lib(tmp_path)
    out = build_index(lib)
    assert out == lib / "_index.csv"
    assert out.read_bytes().startswith(b"\xef\xbb\xbf")
    rows = rows_of(out)
    assert rows[0] == HEADER
    assert rows[1:] == [
        ["31.12.1a", "cctb:1", "article", "fr", "A fr", "31-1/a.fr.md"],
        ["31.12.1a", "cctb:1", "article", "nl", "A nl", "31-1/a.nl.md"],
        ["31.12.1b", "cctb:2", "article", "fr", "B", "31-1/b.fr.md"],
    ]


def test_index_title_with_delimiter_and_newline(tmp_path):
    lib = tmp_path / "lib"
    write(lib, "x.fr.md", code="1", title='"Murs; cloisons: a"')
    row = rows_of(build_index(lib))[1]
    assert row[4] == "Murs; cloisons: a"


def test_index_is_not_indexed_and_rebuild_is_stable(tmp_path):
    lib = make_lib(tmp_path)
    first = build_index(lib).read_bytes()
    assert build_index(lib).read_bytes() == first


def test_index_missing_front_matter_key_names_the_file(tmp_path):
    lib = tmp_path / "lib"
    lib.mkdir()
    (lib / "bad.fr.md").write_text("---\nid: x\n---\n\nT\n", encoding="utf-8")
    with pytest.raises(ValueError, match="bad.fr.md"):
        build_index(lib)


def test_index_does_not_read_a_nested_value(tmp_path):
    lib = tmp_path / "lib"
    lib.mkdir()
    head = "---\nid: x\ncode: '1'\ntitle: T\n"
    (lib / "a.fr.md").write_text(head + "lang: {a: b}\nkind: [{a: b}]\n---\n\nT\n", encoding="utf-8")
    assert rows_of(build_index(lib))[1] == ["1", "x", "", "fr", "T", "a.fr.md"]
    (lib / "a.fr.md").write_text("---\nid: x\ncode: '1'\ntitle: {a: b}\n---\n", encoding="utf-8")
    with pytest.raises(ValueError, match="a.fr.md: front matter lacks title"):
        build_index(lib)


@needs_zip
def test_index_columns_and_paths(tmp_path):
    out = tmp_path / "t7"
    import_doca(ZIP, out, "01.13", tomes=["T7"])
    rows = rows_of(out / "_index.csv")
    assert rows[0] == HEADER
    body = rows[1:]
    assert len(body) == len(article_files(out)) > 0
    for code, aid, kind, lang, title, path in body:
        assert code and aid and kind and lang and title
        assert "\\" not in path and (out / path).is_file()
    assert [(r[0], r[3]) for r in body] == sorted((r[0], r[3]) for r in body)


@needs_zip
def test_import_writes_index(tmp_path):
    out = tmp_path / "t3"
    report = import_doca(ZIP, out, "01.13", tomes=["T3"])
    assert len(rows_of(out / "_index.csv")) - 1 == report.articles


def test_import_bbw_writes_index(tmp_path):
    bbw_zip = Path(os.environ.get("OPENSPECS_BBW_ZIP", ""))
    bbw_xlsx = Path(os.environ.get("OPENSPECS_BBW_XLSX", ""))
    if not (bbw_zip.is_file() and bbw_xlsx.is_file()):
        pytest.skip("set OPENSPECS_BBW_ZIP and OPENSPECS_BBW_XLSX to the published BBW files")
    out = tmp_path / "bbw"
    report = import_bbw(bbw_zip, bbw_xlsx, out, "2025.0", parts=["3"])
    assert len(rows_of(out / "_index.csv")) - 1 == report.articles


@needs_zip
def test_index_excel_opens(tmp_path):
    out = tmp_path / "t7"
    import_doca(ZIP, out, "01.13", tomes=["T7"])
    raw = (out / "_index.csv").read_bytes()
    assert raw.startswith(b"\xef\xbb\xbf")
    text = raw.decode("utf-8-sig")
    assert text.splitlines()[0] == ";".join(HEADER)
    assert not text.startswith("﻿")
