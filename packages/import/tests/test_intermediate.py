# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The intermediate model of the importers: it reads and prints its drafts, and is held fixed by hash."""
import ast
import hashlib
from pathlib import Path

import pytest

from openspecs_import import intermediate
from openspecs_import.intermediate.article import ArticleError, parse_article, write_article
from openspecs_import.intermediate.render import render_article_runs
from openspecs_import.scheme import load_scheme

FIX = Path(__file__).parent / "fixtures" / "intermediate"
CASES = sorted(p.name.removesuffix(".md") for p in FIX.glob("*.md"))
FIXED = {
    "article.py": "7514a27dac7547d05e3b4307e10642474cc84015f98a64b060efa6f95f840098",
    "inline.py": "123fab3df934d1e1aeade3c7f7cb868f21b655c38bba39f2bef5002ca84bcc95",
    "subsup.py": "48f909afbdddf8988889a9fb4ab0c097a9068b79a9daa1728eebd6802261a664",
    "critic.py": "aa130d72552aec5e839b1572f6cd2af0c012650f043d09eb0420880f394e8ec8",
    "callouts.py": "e827a515a7cb6aa81971e7fae67080713eaf0518f81d05da041eef5aafb69a8d",
    "render.py": "6c3a2e76d3b139ef7ebaa4df82cf060110d4809a0e2df32ed27986662b9f5f12",
}


def printed(a, tmp_path) -> str:
    """The article as the intermediate printer gives it, in both modes, runs included."""
    out = []
    for mode in ("base", "project"):
        out.append(f"== {mode}")
        out += [f"{style}: {content!r}" for style, content in render_article_runs(a, load_scheme(tmp_path), {}, mode)]
    return "\n".join(out) + "\n"


def test_there_are_three_fixtures():
    assert len(CASES) == 3


@pytest.mark.parametrize("name", CASES)
def test_reads_and_prints_its_drafts(name, tmp_path):
    text = (FIX / f"{name}.md").read_text(encoding="utf-8")
    a = parse_article(text)
    assert write_article(a) == text
    assert printed(a, tmp_path) == (FIX / f"{name}.txt").read_text(encoding="utf-8")


def test_the_rules_of_the_drafts():
    a = parse_article("## D {#scope}\n\n1. Texte B~fl~. ^b1\n")
    assert next(a.blocks()).kind == "para"
    for bad in ("## D\n", "Texte.\n", "## D {#scope}\n\n{b}\n"):
        with pytest.raises(ArticleError):
            parse_article(bad)


def test_nothing_is_imported_from_outside_the_package():
    """A change of the other modules must not reach these."""
    for path in Path(intermediate.__file__).parent.glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.ImportFrom):
                assert node.level < 2 and not (node.module or "").startswith("openspecs_import"), path.name


@pytest.mark.parametrize("name", FIXED)
def test_the_modules_are_fixed(name):
    data = (Path(intermediate.__file__).parent / name).read_bytes()
    assert hashlib.sha256(data).hexdigest() == FIXED[name]
