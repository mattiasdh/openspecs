# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

from openspecs_import.importers.common import md_emphasis


def test_url_not_escaped():
    url = "https://eur-lex.europa.eu/legal-content/NL/TXT/?uri=uriserv:OJ.L_.2023.191.01.0001.01.NLD"
    text = f"{url} and SKG**"
    out = md_emphasis(text, [0] * len(text))
    assert out == f"{url} and SKG\\*\\*"


def test_url_not_escaped_www_and_neighbours():
    text = "a_ www.x.be/a_.b *y"
    out = md_emphasis(text, [0] * len(text))
    assert "www.x.be/a_.b" in out and out.endswith("\\*y")


def test_font_text_symbol_and_private_use():
    from openspecs_import.importers.common import font_text
    assert font_text("symbol", "l ≤") == ("λ ≤", [])
    assert font_text("arial", "abc") == ("abc", [])
    text, unknown = font_text("arial", "ab")
    assert unknown == ["E019"] and "" not in text and "E019" in text


def test_font_text_ascii_only_keeps_latin1():
    from openspecs_import.importers.common import font_text
    assert font_text("symbol", "l\xa0\xa0≤ ±\xa01", ascii_only=True) == ("λ\xa0\xa0≤ ±\xa01", [])
