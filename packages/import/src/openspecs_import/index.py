# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Library index: ``_index.csv``, one row per article file, for lookups without the whole folder.

A reader finds an article in this one file by its code or title, then reads the file at
``path``. UTF-8 with a BOM so Excel opens it, ``;`` delimiter, ``/`` in paths.
"""
from __future__ import annotations

import csv
from pathlib import Path

from .article import ArticleError, is_nested, read_front_matter
from .validate import article_files

HEADER = ["code", "id", "kind", "lang", "title", "path"]
INDEX_NAME = "_index.csv"


def _front_matter(path: Path) -> dict:
    """The front matter of an article file, whatever its format, without what is not read: nested values.
    ``spec_format`` stays, so that a value of it that is no version is told."""
    try:
        meta = read_front_matter(path)
    except ArticleError as e:
        raise ValueError(f"{path.name}: {e}") from None
    if meta is None:
        raise ValueError(f"{path.name}: no front matter (a mapping between two lines '---')")
    return {k: v for k, v in meta.items() if k == "spec_format" or not is_nested(v)}


def _cell(value) -> str:
    return " ".join(str(value).split())


def build_index(lib: Path) -> Path:
    """Write ``lib/_index.csv`` and return its path; rows sorted by code, then lang, then path."""
    lib = Path(lib)
    rows = []
    for f in article_files(lib):
        meta = _front_matter(f)
        missing = [k for k in ("id", "code", "title") if meta.get(k) in (None, "")]
        if missing:
            raise ValueError(f"{f.name}: front matter lacks {', '.join(missing)}")
        lang = meta.get("lang") or f.name.rsplit(".", 2)[-2]
        rows.append([_cell(meta["code"]), _cell(meta["id"]), _cell(meta.get("kind", "")),
                     _cell(lang), _cell(meta["title"]), f.relative_to(lib).as_posix()])
    rows.sort(key=lambda r: (r[0], r[3], r[5]))
    out = lib / INDEX_NAME
    with open(out, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh, delimiter=";", lineterminator="\n")
        w.writerow(HEADER)
        w.writerows(rows)
    return out
