# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Profiles, and that *ready* takes every rule and name from the profile."""
import ast
import re
from pathlib import Path

import pytest

import openspecs_import
from openspecs_import.article import parse_article
from openspecs_import.issues import CODES, FIXED, LEVELS, Issue
from openspecs_import.profiles import BUILT_IN, load_profile, merge
from openspecs_import.render import render_article
from openspecs_import.scheme import load_scheme, office_scheme
from openspecs_import.validate import validate_tree

GERMAN = """name: stlb
main_lang: de
rubrics:
  leistung: {de: Leistung}
  abrechnung: {de: Abrechnung}
units: {qm: {de: m²}}
natures: {EP: {de: EP, de_label: Einheitspreis}}
classification_systems: [DIN 276]
required_front_matter: [spec_format, nummer]
block_id: "z[0-9]+"
callouts: {hinweis: {de: Hinweis}}
"""
CLAUSE = """---
spec_format: '1.0'
nummer: '010'
lang: de
classifications:
- 'DIN 276: 331'
---

## Leistung {#leistung}

Mauerwerk nach Plan. ^z1

> [!hinweis]
> Auf Verlangen. ^z2
"""


def _codes(path, **kw):
    return sorted(i.code for i in validate_tree(path, **kw))


@pytest.fixture
def german(tmp_path):
    (tmp_path / "stlb.yaml").write_text(GERMAN, encoding="utf-8")
    lib = tmp_path / "lib"
    lib.mkdir()
    (lib / "010.de.md").write_text(CLAUSE, encoding="utf-8")
    return tmp_path


def test_a_foreign_profile_with_other_rubrics_and_language(german):
    lib = german / "lib"
    assert _codes(lib, profile=german / "stlb.yaml") == []
    assert _codes(lib) == ["E-CLASS", *["E-FRONT"] * 6, "E-RUBRIC", "W-BLOCKID-FORM", "W-BLOCKID-FORM", "W-CALLOUT-KIND"]
    # and the other way: what is good for the office is not for the other
    (lib / "010.de.md").write_text(CLAUSE.replace("{#leistung}", "{#scope}").replace("^z1", "^b1"), encoding="utf-8")
    assert _codes(lib, profile=german / "stlb.yaml") == ["E-RUBRIC", "W-BLOCKID-FORM"]


def test_the_scheme_of_a_library_names_a_profile_beside_it(german):
    lib = german / "lib"
    (lib / "_scheme.yaml").write_text("profile: ../stlb.yaml\nscheme: STLB\nrubrics: {pflege: {de: Pflege}}\n", encoding="utf-8")
    s = load_scheme(lib)
    assert (s.name, s.scheme, s.main_lang, set(s.rubrics)) == ("stlb", "STLB", "de", {"leistung", "abrechnung", "pflege"})
    assert s.nature_key("ep") == "EP" and not set(s.units) - {"qm"}
    assert _codes(lib) == []
    assert render_article(parse_article(CLAUSE), s, {}, "base")[-2:] == [("callout", "Hinweis"), ("callout-para", "Auf Verlangen.")]


def test_a_profile_without_anything_asks_nothing(tmp_path):
    (tmp_path / "free.yaml").write_text("name: free\nallow_unkeyed_rubrics: true\n",
                                        encoding="utf-8")
    (tmp_path / "note.md").write_text("# Note\n\nTexte ==marqué==.\n\n- [ ] à faire\n", encoding="utf-8")
    assert _codes(tmp_path, profile=tmp_path / "free.yaml") == []


def test_built_in_profiles():
    be, aa = map(load_profile, ("be", "aa"))
    assert BUILT_IN == ("aa", "be") and (be.name, aa.name) == ("be", "aa")
    assert set(be.rubrics) < set(aa.rubrics) and set(aa.rubrics) - set(be.rubrics) == {"environment"}
    assert be.units == aa.units and be.natures == aa.natures and set(be.callouts) == {"note", "important", "warning"}
    assert be.block_id == "" and aa.block_id == "b[0-9]+|m[0-9]+|pm?[0-9]+"
    assert set(aa.required_front_matter) == {
        "spec_format", "id", "scheme", "edition", "code", "title", "lang", "main_lang"}
    s = office_scheme()
    assert all(getattr(s, k) == getattr(aa, k) for k in aa.__dataclass_fields__)


def test_merge_goes_down_and_joins_lists():
    under = {"rubrics": {"scope": {"fr": "Objet", "nl": "Voorwerp"}}, "l": ["a", "b"], "name": "x"}
    over = {"rubrics": {"scope": {"fr": "Description"}, "x": {}}, "l": ["b", "c"], "name": "y"}
    assert merge(under, over) == {
        "rubrics": {"scope": {"fr": "Description", "nl": "Voorwerp"}, "x": {}}, "l": ["a", "b", "c"], "name": "y"}
    assert merge(under, {"rubrics": "", "l": ""}) == under


@pytest.mark.parametrize("text, message", [
    ("extends: nothing\n", "neither built in"),
    ("extends: p.yaml\n", "extends itself"),
    ("rubrics: [a]\n", "'rubrics' must be a mapping"),
    ("block_id: '('\n", "no regular expression"),
    ("levels: {E-NONE: error}\n", "a known code"),
    ("levels: {E-REF: loud}\n", "a known code"),
    ("levels: {E-PARSE: warning}\n", "cannot be changed"),
])
def test_a_bad_profile_is_refused(tmp_path, text, message):
    (tmp_path / "p.yaml").write_text(text, encoding="utf-8")
    with pytest.raises(ValueError, match=message):
        load_profile(tmp_path / "p.yaml")
    (tmp_path / "a.fr.md").write_text("Texte.\n", encoding="utf-8")
    (tmp_path / "_scheme.yaml").write_text("profile: p.yaml\n", encoding="utf-8")
    assert _codes(tmp_path) == ["E-PARSE"]


def test_levels(tmp_path):
    (tmp_path / "a.md").write_text("Voir {ref#X}, en m^2^.\n", encoding="utf-8")
    (tmp_path / "p.yaml").write_text(
        "allow_unkeyed_rubrics: true\nlevels: {E-REF: info, W-SCRIPT-OLD: error}\n", encoding="utf-8")
    assert [(i.code, i.level) for i in validate_tree(tmp_path, profile=tmp_path / "p.yaml")] == [
        ("W-SCRIPT-OLD", "error"), ("E-REF", "info")]
    (tmp_path / "p.yaml").write_text("levels: {E-REF: off, E-RUBRIC: off, W-SCRIPT-OLD: off}\n", encoding="utf-8")
    assert _codes(tmp_path, profile=tmp_path / "p.yaml") == []


# --- the codes --------------------------------------------------------------------------


@pytest.mark.parametrize("text, said", [
    ("required_frontmatter: [zzz]", "'required_front_matter'"), ("rubric: {}", "'rubrics'"), ("level: {}", "'levels'"),
    ("extends: be", "'profile'"), ("profile: bee", "'be'"), ("zzzz: 1", "known: ")])
def test_an_unknown_key_or_profile_is_an_error(german, text, said):
    lib = german / "lib"
    (lib / "_scheme.yaml").write_text(text + "\n", encoding="utf-8")
    (issue,) = validate_tree(lib)
    assert issue.code == "E-PARSE" and said in issue.message


def test_the_keys_of_a_library_and_free_ones_are_known(tmp_path):
    (tmp_path / "_scheme.yaml").write_text("scheme: X\nedition: '1'\ntitle: T\nsource: {file: f}\nx-own: 1\nmain_lang: nl\n", encoding="utf-8")
    assert load_scheme(tmp_path).main_lang == "nl"
    (tmp_path / "p.yaml").write_text("unit: {}\n", encoding="utf-8")
    with pytest.raises(ValueError, match="'units'"):
        load_profile(tmp_path / "p.yaml")


def test_the_codes_are_those_of_the_table():
    text = (Path(__file__).parent / "fixtures" / "codes.txt").read_text(encoding="utf-8")
    rows = re.findall(r"^\| `([EWI]-[A-Z0-9-]+)` \| (readable|ready) \| (error|warning|info) \|$", text, re.M)
    assert len({r[0] for r in rows}) == len(rows)
    assert {code: (check, level) for code, check, level in rows} == CODES


def test_every_code_in_the_sources_is_known():
    folder = Path(openspecs_import.__file__).parent
    found = set()
    for f in [p for p in folder.rglob("*.py") if not {"intermediate", "importers"} & set(p.relative_to(folder).parts)]:
        for node in ast.walk(ast.parse(f.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                found |= set(re.findall(r"^[EWI]-[A-Z][A-Z0-9-]+$", node.value))
    assert found == set(CODES)


def test_an_issue_knows_its_check_and_level():
    i = Issue(Path("a"), "W-DIV", "x")
    assert (i.level, i.check, i.line) == ("warning", "readable", None)
    assert Issue(Path("a"), "E-REF", "x").check == "ready"
    assert all(CODES[c] == ("readable", "error") for c in FIXED) and set(LEVELS) == {"error", "warning", "info", "off"}
