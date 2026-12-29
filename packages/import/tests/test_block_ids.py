# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Block ids are optional: stripping them, the numbers that take their place, and ``openspecs_import ids``."""
from __future__ import annotations


from openspecs_import.article import parse_article
from openspecs_import.block_ids import numbers, strip_ids, strip_library

HEAD = "---\nspec_format: '1.0'\nid: a\nscheme: CCTB\nedition: '1'\ncode: '1'\ntitle: T\nlang: fr\nmain_lang: fr\n---\n\n"
BODY = """## D {#scope}

Un {fill#f1: a}. ^b1

- item ^b2

| a |
|---|
| b |

^b3

```
code ^b4
```

^b5

> [!note] N
> Voir [[#^b9]] et ^b6 au milieu. ^b7

:::variant#v1 label="V"

Dedans. ^b8

:::

{measure#m1: | unit=m2 | nature=QF} ^m1
"""
BARE = """## D {#scope}

Un {fill#f1: a}.

- item

| a |
|---|
| b |

```
code ^b4
```

> [!note] N
> Voir [[#^b9]] et ^b6 au milieu.

:::variant#v1 label="V"

Dedans.

:::

{measure#m1: | unit=m2 | nature=QF}
"""


def test_only_the_ids_go():
    assert strip_ids(HEAD + BODY) == HEAD + BARE
    assert strip_ids(HEAD + BARE) == HEAD + BARE
    assert strip_ids("\ufeff" + (HEAD + BODY).replace("\n", "\r\n")) == "\ufeff" + (HEAD + BARE).replace("\n", "\r\n")
    assert [b.id for b in parse_article(strip_ids(HEAD + BODY)).blocks() if b.id] == []


def test_a_kept_id_stays():
    assert strip_ids(HEAD + BODY, {"b3"}) == HEAD + BARE.replace("| b |\n", "| b |\n\n^b3\n")


def test_numbers_count_from_the_top():
    assert numbers(parse_article(HEAD + BODY)) == {
        "b1": "1", "b2": "2", "b3": "3", "b5": "4", "b7": "5", "b8": "6", "m1": "7"}


def test_a_folder(tmp_path):
    (tmp_path / "1.fr.md").write_text(HEAD + "A. ^b1\n\nB. ^b2\n", encoding="utf-8")
    (tmp_path / "2.fr.md").write_text(HEAD.replace("code: '1'", "code: '2'") + "[[CCTB 1#^b2|B]] ^b1\n", encoding="utf-8")
    (tmp_path / "_import.csv").write_text("path;block;section\n1.fr.md;b2;t\n1.fr.md;b9;u\n3.fr.md;4;v\n", encoding="utf-8-sig")
    (tmp_path / "_review.csv").write_text('path,block,reason,excerpt\n2.fr.md,b1,why,"a, b"\n,,all,x\n', encoding="utf-8")
    r = strip_library(tmp_path)
    assert (r.files, r.changed, r.kept, r.refused) == (2, 2, 1, [])
    assert (tmp_path / "1.fr.md").read_text(encoding="utf-8") == HEAD + "A.\n\nB. ^b2\n"
    assert (tmp_path / "2.fr.md").read_text(encoding="utf-8").endswith("\n\n[[CCTB 1#^b2|B]]\n")
    assert (tmp_path / "_import.csv").read_text(encoding="utf-8-sig") == "path;block;section\n1.fr.md;2;t\n1.fr.md;;u\n3.fr.md;4;v\n"
    assert (tmp_path / "_review.csv").read_text(encoding="utf-8") == 'path,block,reason,excerpt\n2.fr.md,1,why,"a, b"\n,,all,x\n'
    assert strip_library(tmp_path).changed == 0
