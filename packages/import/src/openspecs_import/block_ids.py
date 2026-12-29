# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Block ids are optional: take them off the files of a folder, and name the blocks of ``_import.csv`` and
``_review.csv`` by their number instead.

The number of a block is its place in ``Article.blocks()``, counted from 1. An id stays where a link in the folder
points to it. Constructs, variants, parts and measurements keep their ids."""
from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from functools import partial
from multiprocessing import Pool
from pathlib import Path

from .article import Article, has_nested_front_matter, parse_article, split_article, write_article

__all__ = ["Stripped", "numbered", "numbers", "strip_ids", "strip_library"]

_LINK = re.compile(r"\[\[([^\[\]|#^]*)#?\^([A-Za-z0-9-]+)")
# of each list: file name, delimiter, encoding
_LISTS = (("_import.csv", ";", "utf-8-sig"), ("_review.csv", ",", "utf-8"))


def numbers(a: Article) -> dict[str, str]:
    """The number of each block that has an id."""
    out: dict[str, str] = {}
    for n, b in enumerate(a.blocks(), 1):
        if b.id is not None:
            out.setdefault(b.id, str(n))
    return out


def numbered(block: str, known: dict[str, str]) -> str:
    """The number of a block named by id; a number stays, a block that is gone gives nothing."""
    return known.get(block) or (block if block.isdigit() else "")


def strip_ids(text: str, keep: frozenset[str] | set[str] = frozenset()) -> str:
    """The file without the ids of its blocks, quotes and rubrics, those in ``keep`` excepted. Nothing else changes."""
    plain = text.removeprefix("\ufeff")
    a = parse_article(plain)
    for x in [*a.rubrics, *a.blocks(), *(q for b in a.blocks() for q in b.quote)]:
        if x.id not in keep:
            x.id = None
    new = write_article(a)
    if "\r\n" in plain:
        new = new.replace("\n", "\r\n")
    return text[: len(text) - len(plain)] + new


@dataclass
class Stripped:
    files: int = 0  # articles looked at
    changed: int = 0
    kept: int = 0  # ids that a link points to
    numbers: dict[str, dict[str, str]] = field(default_factory=dict)  # by path, what the ids were
    refused: list[tuple[str, str]] = field(default_factory=list)  # path, why


def _strip_file(root: Path, job: tuple[str, set[str]]) -> tuple[str, dict[str, str] | None, bool, str]:
    rel, keep = job
    path = root / rel
    try:
        text = path.read_bytes().decode("utf-8")
        meta = split_article(text.removeprefix("\ufeff").replace("\r\n", "\n"))[0]
        if meta is not None and has_nested_front_matter(meta):
            return rel, None, False, "front matter that is not of format 1.0"
        known = numbers(parse_article(text.removeprefix("\ufeff")))
        new = strip_ids(text, keep) if known or "^" in text else text
        if new != text:
            path.write_bytes(new.encode("utf-8"))
    except (ValueError, OSError) as e:
        return rel, None, False, " ".join(str(e).split())
    return rel, known, new != text, ""


def _linked(root: Path, paths: list[str]) -> dict[str, set[str]]:
    """By path, the ids that a link in the folder points to: ``[[SCHEME code#^id]]``, ``[[file#^id]]`` or ``[[#^id]]``."""
    links: list[tuple[str, str, str]] = []  # from, target, id
    names: dict[str, list[str]] = {}
    for rel in paths:
        text = (root / rel).read_bytes().decode("utf-8", "replace")
        links += [(rel, m[1].strip(), m[2]) for m in _LINK.finditer(text)]
    if not links:
        return {}
    for rel in paths:
        text = (root / rel).read_bytes().decode("utf-8", "replace").removeprefix("\ufeff").replace("\r\n", "\n")
        try:
            meta = split_article(text)[0] or {}
        except ValueError:
            meta = {}
        stem = rel.removesuffix(".md")
        for name in {f"{meta.get('scheme', '')} {meta.get('code', '')}", stem, stem.rsplit("/", 1)[-1]}:
            names.setdefault(name, []).append(rel)
    out: dict[str, set[str]] = {}
    for source, target, bid in links:
        for rel in names.get(target.removesuffix(".md"), []) if target else [source]:
            out.setdefault(rel, set()).add(bid)
    return out


def _renumber_list(path: Path, delimiter: str, encoding: str, known: dict[str, dict[str, str]]) -> None:
    if not path.is_file():
        return
    with open(path, encoding=encoding, newline="") as fh:
        rows = list(csv.reader(fh, delimiter=delimiter))
    if not rows or rows[0][:2] != ["path", "block"]:
        raise ValueError(f"{path.name}: the first two columns must be path and block")
    out = io.StringIO()
    csv.writer(out, delimiter=delimiter, lineterminator="\n").writerows(
        [rows[0], *([p, numbered(block, known[p]) if p in known else block, *rest] for p, block, *rest in rows[1:])])
    data = out.getvalue().encode(encoding)
    if data != path.read_bytes():
        path.write_bytes(data)


def strip_library(root: Path, only: set[str] | None = None, processes: int = 1) -> Stripped:
    """Take the block ids off the articles of a folder and renumber ``_import.csv`` and ``_review.csv``. ``only``:
    the paths to change, as those that an import has just written; links are looked for in all."""
    from .validate import article_files

    paths = [p.relative_to(root).as_posix() for p in article_files(root)]
    linked = _linked(root, paths)
    jobs = [(rel, linked.get(rel, set())) for rel in paths if only is None or rel in only]
    out = Stripped(files=len(jobs))
    if processes > 1:
        with Pool(processes) as pool:
            done = pool.map(partial(_strip_file, root), jobs, chunksize=100)
    else:
        done = [_strip_file(root, j) for j in jobs]
    for (rel, known, changed, why), (_, keep) in zip(done, jobs):
        if known is None:
            out.refused.append((rel, why))
            continue
        out.numbers[rel] = known
        out.changed += changed
        out.kept += len(keep & known.keys())
    for name, delimiter, encoding in _LISTS:
        _renumber_list(root / name, delimiter, encoding, out.numbers)
    return out
