# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

import pytest

from openspecs_import.scheme import (Reference, Scheme, load_references, load_scheme,
                            nature_key, office_scheme)


def test_office_has_all_rubrics():
    s = office_scheme()
    assert len(s.rubrics) == 22
    for k in ("scope", "scope.remarks", "environment", "help", "special.misc",
              "maintenance", "measure"):
        assert k in s.rubrics
    assert s.rubrics["help"]["print"] is False
    assert s.rubrics["environment"]["fr"] == "Environnement et circularité"
    assert s.rubrics["special.misc"] == {"fr": "Divers", "nl": "Varia"}
    assert s.rubrics["materials.finish"]["nl"] == "Afwerking"
    assert set(s.classification_systems) == {
        "SfB", "NL-SfB", "Uniclass", "bSDD-CCTB", "bSDD-VMSW", "ETIM"}


def test_units_eprocurement():
    u = office_scheme().units
    assert len(u) == 30
    assert "fft" not in u and "forfait" not in office_scheme().unit_aliases  # a lump sum is no unit
    assert u["lm"]["fr"] == "mc" and u["lm"]["nl"] == "lm"
    assert u["st"]["fr"] == "p"
    assert u["u"]["fr"] == "h"
    assert u["m2"]["nl"] == "m²" and u["m2"]["fr"] == "m²"
    assert u["m2/cm"]["fr"] == "m²/cm"
    assert u["m3"]["nl_label"] == "Kubieke meter"
    assert u["st/maand"]["fr"] == "p/mois"
    assert u["Wa"]["fr_label"] == "Watt"


def test_nature_aliases():
    assert nature_key("SOG") == "PG"
    assert nature_key("VH") == "QP"
    assert nature_key("TVS") == "SAJ"
    assert nature_key("fh") == "QF"
    for c in ("QF", "FH", "PG", "GP", "PM", "QP", "SAJ"):
        assert nature_key(c) in {"QF", "PG", "PM", "QP", "SAJ"}
    with pytest.raises(KeyError):
        nature_key("XX")
    n = office_scheme().natures
    assert set(n) == {"QF", "PG", "PM", "QP", "SAJ"}
    assert n["QP"]["nl"] == "VH" and n["QP"]["fr_label"] == "Quantité présumée"


def test_scheme_override(tmp_path):
    (tmp_path / "_scheme.yaml").write_text(
        "scheme: aa\nedition: '2026'\nmain_lang: nl\n"
        "rubrics:\n  x-demo: {fr: Démo, nl: Demo}\n  scope: {fr: Objet, nl: Omschrijving}\n"
        "classification_systems: [Custom, ETIM]\n", encoding="utf-8")
    s = load_scheme(tmp_path)
    assert isinstance(s, Scheme)
    assert s.scheme == "aa" and s.edition == "2026" and s.main_lang == "nl"
    assert s.rubrics["x-demo"]["nl"] == "Demo"
    assert s.rubrics["scope"]["fr"] == "Objet"
    assert "help" in s.rubrics and len(s.rubrics) == 23
    assert s.classification_systems[-1] == "Custom"
    assert s.classification_systems.count("ETIM") == 1
    assert len(s.units) == 30


def test_load_references(tmp_path):
    (tmp_path / "_references.yaml").write_text(
        "NBN-B15-001:\n  code: NBN B 15-001\n  title: Béton\n  date: '2018'\n"
        "  publisher: NBN\n  link: https://example.org\n", encoding="utf-8")
    r = load_references(tmp_path)
    assert r["NBN-B15-001"] == Reference(
        "NBN-B15-001", "NBN B 15-001", "Béton", "2018", "NBN", "https://example.org")
    assert load_references(tmp_path / "none") == {}
