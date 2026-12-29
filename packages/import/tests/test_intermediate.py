# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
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
    "article.py": "743194e1be8bea2fc486827dd124f988184f19d3788b7f042a91e69d30c9fe75",
    "inline.py": "b8218c3f87457111e16222ac4c0a2a0eee52631406d17b1a887bc0309b8838b3",
    "subsup.py": "3b13926a64d759b6f0d367f8581a975f058c6f330bc8f3e63ba72c149f071a9a",
    "critic.py": "f1273ec02d4a7f595acb07344d6ede31a6dd4f879f43f26b0aaa5412b6cbd886",
    "callouts.py": "5d7512a1b5c7569f914cb12902be85bc11d1f9d38d7ae05c10bf9a5d3c11c061",
    "render.py": "46400b5da6bf6ef78fc201d6584d7adf4f0f419a0f128c6fb7fbd49e050dc58e",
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
