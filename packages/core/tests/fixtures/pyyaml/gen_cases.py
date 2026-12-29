# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Writes cases.json: what PyYAML emits for the strings that may be written, in the two styles that
the library must match byte for byte:
  - `project`: yaml.safe_dump(sort_keys=False, allow_unicode=True, width=10**6), for a
    project file (_project.yaml);
  - `meta`: article front matter as openspecs-import writes it (_MetaDumper, width=10**9), which also quotes number-like strings.
Run from this folder: python3 -I gen_cases.py <folder that holds openspecs_import>
(the argument is the source folder of openspecs-import, for openspecs_import.article._MetaDumper)."""
import json
import sys

import yaml

sys.path.insert(0, sys.argv[1])
from openspecs_import.article import _MetaDumper  # noqa: E402

STRINGS = [
    "plain", "", " lead", "trail ", "*star", "&amp", "!bang", "|pipe", ">gt", "'q", '"dq', "%pc", "@at",
    "`bt", "#hash", "a #b", "a#b", "a: b", "a:b", "key:", "- dash", "-dash", "-", "? q", "?q", ":colon",
    "yes", "No", "on", "OFF", "true", "null", "~", "1", "1.0", "1.10", "1.9", "1.1.3", "12", "0777", "0x1F",
    "1_000", "1:30", ".5", "1e3", "1.5e+3", ".inf", "2026-12-14", "2026-12-14T10:00:00Z", "2026-12-14 10:00:00",
    "=", "<<", "y", "n", "N", "é", "Formes de pente liées au ciment", "ç", "l’isolant", "« guillemets »",
    "Façade, étanchéité: « ok »", "tab\there", "line\nbreak", "two\n\nbreaks", "sp \nx", "\nlead", "x\n",
    "a\n b", "nbsp\u00a0x", "bom\ufeffx", "ctl\x07", "del\x7f", "emoji 😀", "astral \U00010348",
    "---", "...", "--- x", "a, b", "[x]", "{x}", "a [b]", "a {b}", "it's", "x\x85y", "u\u2028x",
    "back\\slash", 'q"in', "soft\u00adhy", "cr\rx", "a  b", "a\tb", "%", "*", "&", "!", "?", ":",
    "a: ", "a :b", "http://x.be/a#b", "C:\\dir", "lot-01", "cctb:147353", "bbw:30.13.100",
]

KEYS = ["x-note", "a b", "1", "yes", "", "é-clé", "a: b", "*k", "a\nb", "L" * 122, "L" * 123]


def proj(d):
    return yaml.safe_dump(d, sort_keys=False, allow_unicode=True, width=10**6)


def meta(d):
    return yaml.dump(d, Dumper=_MetaDumper, sort_keys=False, allow_unicode=True, width=10**9)


cases = []
for s in STRINGS:
    nested = {"lots": [{"key": "lot-01", "title": {"fr": s}, "headings": [{"title": {"fr": s}, "articles": [s, "z"]}]}]}
    cases.append({"style": "project", "data": {"k": s}, "text": proj({"k": s})})
    cases.append({"style": "project", "data": nested, "text": proj(nested)})
    cases.append({"style": "project", "data": [[s, s], {"a": [s]}], "text": proj([[s, s], {"a": [s]}])})
    cases.append({"style": "meta", "data": {"title": s, "project": {"number": s}}, "text": meta({"title": s, "project": {"number": s}})})
for k in KEYS:
    cases.append({"style": "project", "data": {k: "v"}, "text": proj({k: "v"})})
complex = {"a": {"": {"x": 1, "y": 2}, "k": 1, "a\nb": [1, 2], "L" * 130: "v"}}
cases.append({"style": "project", "data": complex, "text": proj(complex)})
other = {"n": None, "t": True, "f": False, "i": 5, "neg": -3, "fl": 1.5, "e": [], "m": {}, "deep": [{"a": [], "b": {}}, []]}
cases.append({"style": "project", "data": other, "text": proj(other)})

with open("cases.json", "w", encoding="utf-8", newline="\n") as f:
    json.dump(cases, f, ensure_ascii=False, indent=1)
    f.write("\n")
print(len(cases), "cases")

# Whole _project.yaml files as PyYAML writes them, for the round trip tests.
accents = {
    "code": "P001",
    "languages": ["fr", "nl"],
    "lots": [
        {"key": "lot-01", "title": {"fr": "Gros œuvre « é »", "nl": "Ruwbouw"}, "headings": [
            {"title": {"fr": "Façades: maçonnerie", "nl": "Gevels"}, "articles": ["cctb:147353"]},
            {"title": {"fr": "*Toitures l’été", "nl": ""}, "articles": []},
        ]},
        {"key": "lot-02", "title": {"fr": "Menuiseries ç", "nl": "yes"}, "headings": []},
    ],
}
full = {
    "code": "DEMO",
    "languages": ["fr"],
    "status": "review",
    "status_log": [{"status": "review", "user": "ann", "date": "2026-12-14T10:00:00Z"}],
    "sources": [{"id": "s1", "path": "../P002/spec", "title": "P002 « réf »"}, {"id": "s2", "path": "/Volumes/x"}],
    "lots": [{"key": "lot-01", "title": {"fr": "Lot"}, "headings": [{"title": {"fr": "H"}, "articles": ["a:1", "a:2"]}]}],
    "x-note": "a",
    "x-count": 3,
    "x-flags": {"on": True, "list": [1, "deux"]},
    "x-text": ["1e3", "y", "n", "2026-12-14", "0777"],
    "x-num": [0.5, -3, None, False],
}
for name, d in (("project-accents.yaml", accents), ("project-full.yaml", full)):
    with open(name, "w", encoding="utf-8", newline="\n") as f:
        f.write(proj(d))
