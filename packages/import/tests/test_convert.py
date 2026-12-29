# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The conversion of the intermediate model into format 1.0."""
import os
import re
from pathlib import Path

import pytest
import yaml

from conversion import convert_article, convert_text, import_rows, review
from openspecs_import.article import SPEC_FORMAT, parse_article
from openspecs_import.convert import IMPORT_HEADER, ConvertError, same_print, write_import
from openspecs_import.convert_check import ACCEPTED
from openspecs_import.intermediate.article import ArticleError, parse_article as parse_draft
from openspecs_import.scheme import load_scheme

DEMO = Path(__file__).parent / "fixtures" / "demo_project"
HEAD = {"id": "cctb:1", "scheme": "CCTB", "edition": "01.13", "code": "31.12.2", "title": "Isolation", "kind": "article",
        "lang": "fr", "main_lang": "fr"}


def article(body: str, **meta) -> str:
    head = yaml.safe_dump({**HEAD, **meta}, sort_keys=False, allow_unicode=True)
    return f"---\n{head}---\n\n{body.strip()}\n" if body else f"---\n{head}---\n"


def described(text: str) -> str:
    """An article of which only the description matters."""
    return article(f"## DESCRIPTION {{#description}}\n\n{text}\n")


def body(text: str) -> str:
    return text.split("\n---\n", 1)[1].strip()


def block(text: str) -> str:
    """The description after the conversion, without its heading."""
    return body(convert_text(described(text))[0]).split("\n\n", 1)[1]


def kinds(old: str, new: str) -> set[str]:
    found = same_print(old, new)
    assert all(d.accepted for d in found), found
    return {d.kind for d in found}


# --- front matter


def test_front_matter_gets_one_level():
    old = article("", classifications=[{"system": "BB/SfB", "code": "(27.1)"}, {"system": "NL/SfB", "code": "27"}],
                  source={"doca_node": 146498, "tome": "T0", "sections": {"b1": "3061048"}},
                  base={"commit": "abc", "path": "31/x.md"}, project={"code": "P1", "spec": "lot-01"},
                  translates={"path": "a.fr.md", "version": "012345678901"}, optional=True, revision=None)
    new, notes = convert_text(old)
    meta = yaml.safe_load(new.split("---\n")[1])
    assert notes == []
    assert not any(isinstance(v, dict) for v in meta.values())
    assert next(iter(meta)) == "spec_format" and meta["spec_format"] == SPEC_FORMAT
    assert meta["classifications"] == ["BB/SfB: (27.1)", "NL/SfB: 27"]
    assert (meta["source_doca_node"], meta["source_tome"]) == ("146498", "T0")
    assert (meta["base_commit"], meta["base_path"]) == ("abc", "31/x.md")
    assert (meta["project"], meta["project_lot"]) == ("P1", "lot-01")
    assert (meta["translates_path"], meta["translates_version"]) == ("a.fr.md", "012345678901")
    assert "sections" not in new


@pytest.mark.parametrize("meta", [
    {"source": {"tome": "T0"}, "source_tome": "T1"},
    {"classifications": [{"system": "SfB", "code": "27", "table": "1"}]},
    {"classifications": [{"system": "a: b", "code": "27"}]},
    {"measure": "m2"},
])
def test_front_matter_without_a_form_is_refused(meta):
    with pytest.raises(ConvertError):
        convert_text(article("", **meta))


def test_the_trace_of_the_import_is_rows():
    old = article("## A {#description}\n\nUn ^b1\n\nDeux ^b2", source={"tome": "T0", "sections": {"b10": 3, "b2": 2, "b1": 1}})
    assert import_rows(parse_draft(old)) == [("b1", "1"), ("b2", "2"), ("b10", "3")]
    assert import_rows(parse_draft(article(""))) == []


def test_the_trace_of_other_articles_stays(tmp_path):
    path = tmp_path / "_import.csv"
    path.write_text("path;block;section\n30/x.fr.md;b1;7\n31/31-1.fr.md;b9;8\n", encoding="utf-8-sig")
    write_import(path, {"31/31-1.fr.md": [("b1", "11")], "31/31-2.fr.md": [("b1", "11")]})
    assert [line.split(";") for line in path.read_text(encoding="utf-8-sig").splitlines()] == [
        IMPORT_HEADER, ["30/x.fr.md", "b1", "7"], ["31/31-1.fr.md", "b1", "11"], ["31/31-2.fr.md", "b1", "11"]]


def test_an_interrupted_write_leaves_the_old_file(tmp_path, monkeypatch):
    path = tmp_path / "_import.csv"
    write_import(path, {"31/31-1.fr.md": [("b1", "11")]})
    before = path.read_bytes()

    def stop(src, dst):
        raise KeyboardInterrupt

    monkeypatch.setattr(os, "replace", stop)
    with pytest.raises(KeyboardInterrupt):
        write_import(path, {"31/31-1.fr.md": [("b2", "12")]})
    assert path.read_bytes() == before and list(tmp_path.iterdir()) == [path]  # and no temporary file


# --- text


def test_scripts_in_text_values_and_title():
    new, notes = convert_text(article("## A {#description}\n\nR~w~ de 5 m^2^, {choice#c1: o1=CO~2~ | o2=m^3^} ^b1",
                                      title="Teneur en CO~2~"))
    assert "R<sub>w</sub> de 5 m<sup>2</sup>, {choice#c1: o1=CO<sub>2</sub> | o2=m<sup>3</sup>} ^b1" in new
    assert "title: Teneur en CO<sub>2</sub>" in new
    assert {n.kind for n in notes} == {"script"}


def test_pipes_of_constructs_in_tables():
    old = "| Type | Classe |\n|---|---|\n| A | {choice#c1: o1=EI 30 | o2=EI 60} |\n^b1"
    new = block(old)
    assert r"{choice#c1: o1=EI 30 \| o2=EI 60}" in new
    a = parse_article(convert_text(described(old))[0])
    assert [b.kind for b in a.blocks()] == ["table"]


def test_addresses_of_blocks():
    new, notes = convert_text(described("Voir [[CCTB 31.12.2^b2]] et [[CCTB 31.12.2]] ^b1"))
    assert "Voir [[CCTB 31.12.2#^b2]] et [[CCTB 31.12.2]] ^b1" in new
    assert [n.kind for n in notes] == ["link"]


@pytest.mark.parametrize("text", [
    "le mot _souligné_ et snake_case", "un ~~trait~~", "un ==accent==", "50 %% de plus %%", "entre $a$ et $b$", "un `code` ici",
    "si <b>gras</b> et a<b", "une note[^1]", "valeur ^x", "R&amp;D et &eacute;", "> 80 m : contacter", "#3 pièces", "+ 5 %",
    "* selon le cas", "[texte](adresse)", "![image](a.png)", r"un \_ et un \* tapés", "https://example.org/a_b_c", "a * b * c",
    "+ ", "-", "***", "===", "[x] fait", "[a]: b", r"\{pas une notation\}", "-- a", "fin\\",
])
def test_signs_of_the_text_print_as_before(text):
    old = described(f"{text} ^b1\n\nLa suite. ^b2")
    new, _ = convert_text(old)
    assert kinds(old, new) <= {"address-stars"}
    a = parse_article(new)
    assert [b.id for b in a.blocks()] == ["b1", "b2"]


@pytest.mark.parametrize("text", ["{pas une notation}", "# Un titre sans clé", "[[sans fin"])
def test_a_text_that_the_intermediate_reader_does_not_read_is_refused(text):
    with pytest.raises(ArticleError):
        convert_text(described(f"{text} ^b1"))


def test_only_what_would_change_is_escaped():
    plain = "Le béton (classe C25/30), 5 % d'eau; voir NBN B 15-001:2018, art. 3.2 [NBN EN 206] + annexe - point 4 & suite."
    new, notes = convert_text(described(plain + " ^b1"))
    assert plain in new and notes == []
    new, notes = convert_text(described("La clé a_b et _c_ ^b1"))
    assert "a_b et " in new and r"\_c" in new
    assert [n.kind for n in notes] == ["escaped"]


def test_a_line_of_dashes_under_text():
    old = described("Un titre\n---\nune suite ^b1")
    new, _ = convert_text(old)
    assert kinds(old, new) == set()
    assert len(parse_article(new).rubrics) == 1


def test_a_numbered_paragraph_stays_when_its_number_does():
    old = described("1. Un ^b1\n\n2. Deux ^b2\n\nTexte ^b3\n\n1. Encore ^b4")
    new, notes = convert_text(old)
    assert body(new) == body(old) and notes == []
    assert kinds(old, new) == {"numbered"}
    assert [b.number for b in parse_article(new).blocks()] == [1, 2, None, 1]


def test_a_number_that_the_list_would_change_is_escaped():
    old = described("1. Un ^b1\n\n3. Trois ^b2\n\n4. Quatre ^b3")
    new, notes = convert_text(old)
    assert "1. Un ^b1\n\n3\\. Trois ^b2" in new
    assert [n.kind for n in notes] == ["escaped"]
    kinds(old, new)


def test_a_number_in_an_item():
    old = described("- 1. Un ^b1\n- - ^b2\n- # x ^b3")
    new, _ = convert_text(old)
    assert kinds(old, new) == set()
    assert [b.depth for b in parse_article(new).blocks()] == [0, 0, 0]


def test_marks_print_the_same_accepted_and_rejected():
    old = described("Une épaisseur de {~~5~>6~~} cm {++en R~w~++} {--et _x_--} ^b1\n\n{++1. Nouveau++} ^b2")
    new, _ = convert_text(old)
    assert "{++en R<sub>w</sub>++}" in new
    assert kinds(old, new) <= {"numbered"}


def test_literal_stars_in_a_table():
    """CCTB 00.3: the stars of ``**.*0`` are signs, half of them was printed as emphasis."""
    old = described("| Code | Titre |\n|---|---|\n| **.*0 à **.*9 | Divers |\n^b1")
    new, _ = convert_text(old)
    assert kinds(old, new) == {"table-stars"}


def test_every_accepted_class_names_its_rule():
    assert all(rule[0].isdigit() for rule in ACCEPTED.values())


@pytest.mark.parametrize("old, new", [
    ("Épaisseur de 5 cm", "Épaisseur de 6 cm"), ("un **mot** fort", "un mot fort"), ("un  double", "un double"),
    ("fin.\u00a0", "fin."), ("{choice#c1: o1=a | o2=b*}", "{choice#c1: o1=a* | o2=b}"),
    ("{choice#c1: o1=a | o2=b}", "{choice#c2: o1=a | o2=b}"), ("2. Deux", "1. Deux"),
])
def test_the_comparison_sees_a_change(old, new):
    head = f"---\nspec_format: '{SPEC_FORMAT}'\n---\n\n"
    found = same_print(described(old + " ^b1"), head + f"## DESCRIPTION {{#description}}\n\n{new} ^b1\n")
    assert any(not d.accepted for d in found)


@pytest.mark.parametrize("label", ["1. fft", "fft"])
def test_the_number_of_a_variant_stands_once_before_its_label(label):
    old = described(f':::variant#v1 label="{label}"\n\n1. fft, forfait ^b1\n\n:::')
    found = same_print(old, convert_text(old)[0])
    assert ("numbered-label", "1. fft : fft, forfait") in [(d.kind, d.after) for d in found]
    assert all(d.accepted for d in found)


def test_the_comparison_sees_a_missing_block_and_another_measurement():
    text = described("Un ^b1\n\nDeux ^b2")
    new = convert_text(text)[0]
    assert any(not d.accepted for d in same_print(text, new.replace("Deux ^b2\n", "")))
    old = measured("Unité de mesure : m² ^b2\n\nNature du marché : QF ^b3", [{"unit": "m2", "nature": "QF"}])
    new = convert_text(old)[0]
    assert kinds(old, new) == {"measure"}
    assert any(not d.accepted for d in same_print(old, new.replace("unit=m2", "unit=m3")))


# --- 10.3 measurements


def measured(text: str, measure: list[dict], **meta) -> str:
    rubric = f"## MESURAGE {{#measure}}\n\n{text}\n" if text is not None else ""
    return article(f"## DESCRIPTION {{#description}}\n\nTexte ^b1\n\n{rubric}", measure=measure, **meta)


def measure_lines(new: str) -> list[str]:
    return [x for x in new.splitlines() if "{measure#" in x]


def shown(new: str) -> list[str]:
    return [re.sub(r"^- \{measure#|\}( \^m\d+)?$", "", x) for x in measure_lines(new)]


def reasons(old: str) -> list[tuple[str, str]]:
    return [(r["state"], r["reason"]) for r in review(old)]


ONE = [{"unit": "m2", "nature": "QF"}]


def test_the_lines_become_the_measurement():
    """What else the rubric holds stays. The block has the id of the measurement (12.43)."""
    old = measured("Unité de mesure : p ^b2\n\nNature du marché : QF ^b4\n\nUne remarque. ^b5", [{"unit": "st", "nature": "QF"}],
                   source={"sections": {"b1": "1", "b2": "2", "b4": "4", "b5": "5"}})
    new, notes = convert_text(old)
    assert measure_lines(new) == ["- {measure#m1: | unit=st | nature=QF} ^m1"]
    assert "Nature du marché" not in new and "Une remarque. ^b5" in new
    assert [n.kind for n in notes] == ["measure"] and kinds(old, new) == {"measure"}
    assert import_rows(parse_draft(old)) == [("b1", "1"), ("m1", "2"), ("m1", "4"), ("b5", "5")]


@pytest.mark.parametrize("unit, nature, expected", [
    ("m3", "FH", "m1: | unit=m3 | nature=QF"),
    ("per m2", "Forfaitaire Hoeveelheid (FH).", "m1: | unit=m2 | nature=QF"),
    ("per stuk (volledig kanaal)", "FH", "m1: per stuk (volledig kanaal) | unit=st | nature=QF"),
    ("per lopende meter", "Vermoedelijke Hoeveelheid (VH)", "m1: | unit=lm | nature=QP"),
    ("per wooneenheid", "FH", "m1: per wooneenheid | unit=st | nature=QF"),
    ("m3 (wapening onder artikel 25.11)", "FH", "m1: m3 (wapening onder artikel 25.11) | unit=m3 | nature=QF"),
    ("per installatie (stuk volgens woningtype)", "FH", "m1: per installatie (stuk volgens woningtype) | unit=st | nature=QF"),
])
def test_in_dutch_and_in_words(unit, nature, expected):
    """13.1: what the unit says beside its key is a word of the method."""
    old = measured(f"- meeteenheid: {unit} ^b2\n- aard van de overeenkomst: {nature} ^b4", [], scheme="BBW", lang="nl", main_lang="nl")
    new, _ = convert_text(old)
    assert shown(new) == [expected] and kinds(old, new) == {"measure"}


def test_a_method_keeps_its_lines_and_what_it_names():
    old = measured("Unité de mesure : p ^b2\n\nCode de mesurage : **A la pièce**, par m^2^.\nVoir [[CCTB 22.15]] Planchers. ^b3\n\n- hors <br> ^b4\n\n"
                   "Nature du marché : QF ^b5", [])
    new, _ = convert_text(old)
    assert shown(new) == ["m1: A la pièce, par m<sup>2</sup>.<br>Voir CCTB 22.15 Planchers.<br>- hors \\<br> | unit=st | nature=QF"]
    assert kinds(old, new) == {"measure"}


def lines(units: str, natures: str | None, method: str = "") -> str:
    """The rubric in lines; below a label, ``1. m²`` is a variant of its own, the first of each label the default."""
    n, out, first = 10, [], False
    for x in "\n".join(filter(None, (f"Unité de mesure : {units}", method and f"Code de mesurage : {method}", natures and f"Nature du marché : {natures}"))).split("\n"):
        n += 1
        if re.match(r"\d", x):
            out.append(f':::variant#v{n} label="{x}"{" default" if first else ""}\n\n{x} ^b{n}\n\n:::')
        else:
            out.append(f"{x} ^b{n}")
        first = not re.match(r"\d", x)
    return "\n\n".join(out)


def choice(n: int, *options: str) -> str:
    return "{choice#c" + str(n) + ": " + " | ".join(f"o{k}={x}" for k, x in enumerate(options, 1)) + "}"


@pytest.mark.parametrize("units, natures, method, expected", [
    # the numbers bind unit, method and nature (94.13.1a), a lump sum is a PG in EUR (13.6)
    (choice(1, "m²*", "fft") + "\n1. m²\n2. fft", choice(2, "QF*", "PG") + "\n1. QF\n2. PG", choice(3, "Surface*", "Ensemble") + "\n1. Surface nette\n2. L'ensemble",
     ["m1: Surface nette | unit=m2 | nature=QF | default", "m2: L'ensemble | unit=EUR | nature=PG"]),
    # a dash, whose PM has no unit (71.25.1a); a number may stand for several alternatives
    ("\n1. m²\n2. m\n3. -", "\n1., 2. QF\n3. PM", "\n1. Surface\n2. Longueur\n3. Compris",
     ["m1: Surface | unit=m2 | nature=QF | default", "m2: Longueur | unit=m | nature=QF", "m3: Compris | nature=PM"]),
    # two natures with one number leave the nature to choose
    ("\n1. pc\n2. -", "\n1. QF\n1. QP\n2. PM", "", ["m1: | unit=st | nature=QF | default", "m2: | unit=st | nature=QP", "m3: | nature=PM"]),
    # one unit and several natures, and the reverse
    ("m³", choice(1, "QF*", "QP"), "Volume", ["m1: Volume | unit=m3 | nature=QF | default", "m2: Volume | unit=m3 | nature=QP"]),
    (choice(1, "m³", "m²*"), "QF", "", ["m1: | unit=m3 | nature=QF", "m2: | unit=m2 | nature=QF | default"]),
    # without numbers: a dash is PM, the lump sum PG, one unit and one nature are left (04.31.1a, 06.35.3a)
    (choice(1, "-*", "fft", "p"), choice(2, "PM*", "PG", "QF"), "", ["m1: | nature=PM | default", "m2: | unit=EUR | nature=PG", "m3: | unit=st | nature=QF"]),
    # a lump sum keeps another nature that the text prints beside it (03.81.2a, 73.41.1a, 63.32.4b), and is PG by itself
    ("fft", "QF", "", ["m1: | unit=EUR | nature=QF"]),
    ("fft", "PM", "Inclus dans le prix", ["m1: Inclus dans le prix | unit=EUR | nature=PM"]),
    ("\n1. pc\n2. fft", "\n1. QF\n2. PM", "\n1. Selon le type\n2. Compris", ["m1: Selon le type | unit=st | nature=QF | default", "m2: Compris | unit=EUR | nature=PM"]),
    ("fft", None, "Ensemble", ["m1: Ensemble | unit=EUR | nature=PG"]),
    ("\n1. pc\n2. fft", "\n1. QF\n2. PG : prix global / an", "", ["m1: | unit=st | nature=QF | default", "m2: prix global / an | unit=EUR | nature=PG"]),  # 55.62.4c
    # a method with a choice is an alternative each, its label stays when it says more than the variant
    ("pc", "QF", choice(1, "Net*", "Brut"), ["m1: Net | unit=st | nature=QF | default", "m2: Brut | unit=st | nature=QF"]),
    ("\n1. m\n2. pc", "QF", choice(1, "à la pièce*", "au volume") + "\n1. Courante\n2. Au volume : net",
     ["m1: à la pièce : Courante | unit=m | nature=QF | default", "m2: Au volume : net | unit=st | nature=QF"]),
])
def test_one_measurement_of_each_alternative(units, natures, method, expected):
    old = measured(lines(units, natures, method), [])
    new, _ = convert_text(old)
    assert shown(new) == expected
    assert kinds(old, new) <= {"measure", "lump-sum"} and ("lump-sum" in kinds(old, new)) == ("fft" in units)
    assert reasons(old) == []


def test_the_variants_of_the_bbw_are_measurements():
    old = measured(":::variant#v1 label=\"a\"\n\n- aard van de overeenkomst: Pro Memorie (PM). Inbegrepen in de prijs. ^b2\n\n:::\n\n"
                   ":::variant#v2 label=\"b\"\n\n- meeteenheid: per stuk ^b3\n- meetcode: netto ^b4\n- aard van de overeenkomst: FH ^b5\n\n:::",
                   [], scheme="BBW", lang="nl", main_lang="nl")
    new, _ = convert_text(old)
    assert shown(new) == ["m1: Inbegrepen in de prijs. | nature=PM", "m2: netto | unit=st | nature=QF"] and ":::" not in new
    assert kinds(old, new) == {"measure"}


def test_what_the_alternatives_have_in_common_stays_without_its_label():
    """No measurement can hold it: it is about all of them."""
    old = measured(lines("\n1. m²\n2. m", "QF", "Mesuré net.\n1. Surface\n2. Longueur"), [])
    new, _ = convert_text(old)
    assert shown(new) == ["m1: Surface | unit=m2 | nature=QF | default", "m2: Longueur | unit=m | nature=QF"]
    assert "\n\nMesuré net. ^b" in new and "Code de mesurage" not in new and kinds(old, new) == {"measure"}
    assert reasons(old) == []


@pytest.mark.parametrize("units, natures, method, reason", [
    ("m² ; m", "QF", "", "unit"),  # 41.16.1a: two at once
    ("m³ pour le béton\nkg pour les barres", "QF", "", "unit"),
    ("m²", "Plans et relevés : QF", "", "nature"),
    ("m²", "Vermoedelijke Hoeveelheid (FH)", "", "nature"),  # BBW 10.63: it contradicts itself
    ("\n1. pc\n2. fft", "\n1. QF\n2. QP\n3. PG", "", "numbers"),  # 63.33.4a
    ("\n1. m²\n2. m", "\n1. QF\n3. QP", "", "numbers"),
    (choice(1, "m³*", "m²"), choice(2, "QF*", "QP"), "", "unnumbered"),
    (choice(1, "m³*", "m³") + "\n1. m³\n2. m²", "QF", "", "line"),  # 24.14.2a: the line names another unit
    ("\n1. pc\n2. -", "\n1. QF\n2. PG", "", "crossed"),  # 17.42.3a
    ("\n1. -\n2. m²", "\n1. PM\n2. QF", "\n1. Surface nette\n2. Compris", "crossed"),
    (choice(1, "m²", "fft"), "PM", "", "crossed"),
    (choice(1, "m²", "fft"), None, "", "nature"),
    ("m²", choice(1, "QF*", "QP") + " " + choice(2, "a", "b"), "", "notation"),
])
def test_what_is_not_certain_stays_text(units, natures, method, reason):
    """13.1: no guess in the library; the review list has a proposal."""
    text = lines(units, natures, method)
    old = measured(text, ONE)
    new, notes = convert_text(old)
    assert measure_lines(new) == [] and "measure-open" in {n.kind for n in notes}
    assert kinds(old, new) <= {"numbered", "numbered-label"} and all(x in new for x in re.findall(r"\^b\d+", text))
    assert reasons(old) == [("open", reason)]
    assert "{measure#m1:" in review(old)[0]["measurement"]


def proposed(old: str) -> list[str]:
    assert measure_lines(convert_text(old)[0]) == []
    state = reasons(old)
    assert [x for x, _ in state] == ["open"]
    return [x[len("{measure#") : -1] for x in review(old)[0]["measurement"].split("\n")]


BESIDE = "Unité de mesure : ^b10\n\n:::variant#v1 label=\"1. m²\" default\n\n1. m² ^b11\n\n:::\n\n**(soit pour {})** ^b12\n\n2. {} ^b13\n\nNature du marché : QF ^b14"


@pytest.mark.parametrize("what, unit, key", [("le désherbage thermique linéaire", "m", "m"), ("le brossage manuel", "m", "m"),
                                             ("le binage de fosses", "pc", "st"), ("le bêchage de fosses", "pc", "st")])
def test_a_unit_beside_the_variants_is_not_lost(what, unit, key):
    """94.51.1a and 1c, 94.53.1a and 1b."""
    old = measured(BESIDE.format(what, unit), [])
    assert proposed(old) == ["m1: | unit=m2 | nature=QF", f"m2: (soit pour {what}) | unit={key} | nature=QF"]
    assert reasons(old) == [("open", "unit")]


def test_a_unit_without_its_word_is_no_guess():
    """50.21.420; the list of the BBW knows the unit."""
    old = measured("- meeteenheid: per lopende ^b1\n- meetcode: netto lengte ^b2\n- aard van de overeenkomst: FH ^b3", [{"unit": "m", "nature": "QF"}],
                   scheme="BBW", lang="nl", main_lang="nl")
    assert proposed(old) == ["m1: netto lengte | unit=m | nature=QF"]


RAIL = ("**OPTION 1** (par défaut) : Longueur nette ^b30\n\n**OPTION 2 :** Les assemblages sont mesurés à la pièce ^b31\n\n"
        "**OPTION 3:**Compris dans le prix de l'escalier. ^b32")
GLASS = ("{fill#f2: }**OPTION 1** (par défaut) : Le vitrage est compris dans le prix de la menuiserie.\n"
         "{fill#f3: }**OPTION 2** : Repris comme poste séparé : surface nette. ^b30")


@pytest.mark.parametrize("units, options, below, natures, expected", [
    (choice(1, "m*", "pc", "-"), choice(3, "OPTION 1*", "OPTION 2 (pce)", "OPTION 3 (compris)"), RAIL, choice(2, "QF*", "PM"),  # 57.26.1a
     ["m1: Longueur nette | unit=m | nature=QF | default", "m2: Les assemblages sont mesurés à la pièce | unit=st | nature=QF",
      "m3: Compris dans le prix de l'escalier. | nature=PM"]),
    (choice(1, "-*", "m²"), choice(3, "OPTION 1*", "OPTION 2"), GLASS, choice(2, "PM*", "QF"),  # 56.11.1a
     ["m1: Le vitrage est compris dans le prix de la menuiserie. | nature=PM | default", "m2: Repris comme poste séparé : surface nette. | unit=m2 | nature=QF"]),
])
def test_an_option_goes_into_its_measurement(units, options, below, natures, expected):
    old = measured(f"Unité de mesure : {units} ^b20\n\nCode de mesurage : Choix opéré : {options} ^b21\n\n{below}\n\nNature du marché : {natures} ^b40", [])
    new, _ = convert_text(old)
    assert shown(new) == expected and "OPTION" not in new and "{choice" not in new
    assert kinds(old, new) == {"measure"} and reasons(old) == []


def test_options_below_which_their_choice_stands():
    """56.31.1a: one paragraph of three lines."""
    text = GLASS.replace("{fill#f2: }", "").replace("{fill#f3: }", "").replace(" ^b30", "\n**Choix opéré** : " + choice(3, "OPTION 1*", "OPTION 2"))
    new, _ = convert_text(measured(lines(choice(1, "-*", "m²"), choice(2, "PM*", "QF")).replace("\n\nNature", f"\n\nCode de mesurage : {text} ^b30\n\nNature"), []))
    assert shown(new) == ["m1: Le vitrage est compris dans le prix de la menuiserie. | nature=PM | default",
                          "m2: Repris comme poste séparé : surface nette. | unit=m2 | nature=QF"]


@pytest.mark.parametrize("units, method, natures, expected", [
    # 56.33.1a: the text says a surface where the unit is a volume
    (choice(1, "-*", "m³"), "Choix opéré : " + choice(3, "OPTION 1*", "OPTION 2") + " ^b21\n\n" + GLASS, choice(2, "PM*", "QF"),
     ["m1: Le vitrage est compris dans le prix de la menuiserie. | nature=PM", "m2: Repris comme poste séparé : surface nette. | unit=m3 | nature=QF"]),
    # 51.54.1a: three options, two units
    (choice(1, "m²*", "m"), "Choix opéré : " + choice(3, "OPTION 1*", "OPTION 2", "OPTION 3") + " ^b21\n\nOPTION 1 : murs ^b22\n\nOPTION 2 : parois ^b23\n\nOPTION 3 : ébrasements ^b24",
     "QF", ["m1: murs | unit=m2 | nature=QF", "m2: parois | unit=m | nature=QF", "m3: ébrasements | unit=m | nature=QF"]),
    # 32.22.1a, with a second choice
    ("m²", choice(3, "compris", "non compris") + " dans le prix de " + choice(4, "l'isolation", "la couverture") + " ^b21", choice(2, "PM", "QF"),
     ["m1: compris dans le prix de l'isolation / la couverture | unit=m2 | nature=PM", "m2: non compris dans le prix de l'isolation / la couverture | unit=m2 | nature=QF"]),
    # 04.55.1a
    (choice(1, "-", "m"), "1. Compris dans l'entreprise ^b21\n\n2. Longueur nette ^b22\n\nLe choix est : " + choice(3, "1. Compris dans l'entreprise", "2. Longueur nette") + " ^b23",
     "PM/QF/QP", ["m1: Compris dans l'entreprise | nature=PM", "m2: Longueur nette | unit=m | nature=QF", "m3: Longueur nette | unit=m | nature=QP"]),
])
def test_a_choice_of_the_method_beside_several_measurements_is_unclear(units, method, natures, expected):
    method = method if "^b30" in method or method.endswith(("^b21", "^b23", "^b24")) else method + " ^b21"
    old = measured(f"Unité de mesure : {units} ^b20\n\nCode de mesurage : {method}\n\nNature du marché : {natures} ^b40", [])
    assert proposed(old) == expected and reasons(old) == [("open", "method")]


def test_a_choice_of_something_else_stays_beside_the_measurements():
    """22.11.1b: the length in which sizes are written."""
    old = measured(lines("m³", choice(1, "QF*", "QP"), "volume net, exprimé en " + choice(2, "cm*", "dm")), [])
    new, _ = convert_text(old)
    assert len(shown(new)) == 2 and "exprimé en {choice" in new and reasons(old) == []


def test_a_line_that_repeats_the_variants_goes():
    """21.33.3e, 21.36.4b."""
    old = measured(lines(choice(1, "m²*", "m³") + "\n1. m²\n2. m³", "QF", "Mesuré net.\nSurface nette {choice#c2: o1=Volume net}\n1. Surface nette de maçonnerie\n2. Volume net de maçonnerie"), [])
    new, _ = convert_text(old)
    assert shown(new) == ["m1: Surface nette de maçonnerie | unit=m2 | nature=QF | default", "m2: Volume net de maçonnerie | unit=m3 | nature=QF"]
    assert "Mesuré net." in new and "{choice" not in new and kinds(old, new) == {"measure"} and reasons(old) == []


def test_numbers_with_one_dot():
    """43.64.3b."""
    old = measured(lines("1.2. m", choice(1, "QF*", "QP") + "\n1. QF\n2. QP", "1.2 **Longueur nette** à exécuter"), [])
    assert shown(convert_text(old)[0]) == ["m1: Longueur nette à exécuter | unit=m | nature=QF | default", "m2: Longueur nette à exécuter | unit=m | nature=QP"]
    assert reasons(old) == []


def test_a_proposal_follows_the_numbers():
    """83.33.1a: ``1. 2. 3. QF``, and ``2. PM`` where the dash is the fourth."""
    old = measured(lines("\n1. m²\n2. m\n3. pc\n4. -", "\n1. 2. 3. QF\n2. PM", "\n1. surface\n2. longueur\n3. pièce\n4. compris"), [])
    assert proposed(old) == ["m1: surface | unit=m2 | nature=QF", "m2: longueur | unit=m | nature=QF", "m3: pièce | unit=st | nature=QF", "m4: compris | nature=PM"]


def test_a_proposal_keeps_the_parts_of_the_work_apart():
    """23.11.3d: the steel and its FLOCAGE have units and methods of their own."""
    old = measured(lines("**POUTRE**\n1. kg\n2 ou 3. m\n**FLOCAGE**\n1. m²", choice(1, "QF*", "QP"),
                         "**POUTRE**\n1. Masse\n2. Longueur nette\n3. Longueur brute\n**FLOCAGE**\n1. Surface nette"), [])
    assert proposed(old)[:4] == ["m1: POUTRE : Masse | unit=kg | nature=QF", "m2: POUTRE : Longueur nette | unit=m | nature=QF",
                                           "m3: POUTRE : Longueur brute | unit=m | nature=QF", "m4: FLOCAGE : Surface nette | unit=m2 | nature=QF"]


def test_what_the_text_tells_beside_the_unit_and_the_nature():
    """11.31.200: a remark on a line of its own; 03.08.401: a choice about the work after the nature."""
    old = measured("- meeteenheid: m3\n  (wapening onder artikel 25.11.) ^b5\n- meetcode: netto volume ^b2\n- aard van de overeenkomst: FH ^b3\n"
                   "- De gevel wordt gesloopt tot " + choice(1, "het maaiveld", "de fundering") + ". ^b4", [], scheme="BBW", lang="nl", main_lang="nl")
    new, _ = convert_text(old)
    assert shown(new) == ["m1: m3<br>(wapening onder artikel 25.11.)<br>netto volume | unit=m3 | nature=QF"] and "gesloopt tot {choice" in new
    assert kinds(old, new) == {"measure"} and reasons(old) == []


def test_a_label_that_comes_back_starts_another_proposal():
    part = "- meeteenheid: {} ^b{}\n- aard van de overeenkomst: FH ^b{}"
    old = measured("Pleister ^b2\n\n" + part.format("m2", 3, 4) + "\n\nIsolatie ^b5\n\n" + part.format("m3", 6, 7), [], scheme="BBW", lang="nl", main_lang="nl")
    assert reasons(old) == [("open", "layout")]
    assert review(old)[0]["measurement"].split("\n") == ["{measure#m1: | unit=m2 | nature=QF}", "{measure#m2: | unit=m3 | nature=QF}"]


def test_a_blank_in_a_method_is_looked_at():
    old = measured(lines("\n1. pc\n2. -", "\n1. QF\n2. PM", "\n1. Net\n2. Compris dans {fill#f1: }"), [])
    assert shown(convert_text(old)[0])[1] == "m2: Compris dans … | nature=PM"
    assert reasons(old) == [("converted", "blank")]


def test_the_list_of_the_bbw_says_otherwise():
    old = measured("- meeteenheid: m3 ^b2\n- aard van de overeenkomst: FH ^b3", ONE, scheme="BBW", lang="nl", main_lang="nl")
    assert shown(convert_text(old)[0]) == ["m1: | unit=m3 | nature=QF"]
    assert reasons(old) == [("converted", "list")]


def test_what_a_project_chose_is_selected():
    old = measured("Unité de mesure : {choice#c1 sel=o2: o1=m²* | o2=m³} ^b2\n\nNature du marché : QF ^b3", [], project={"code": "P1", "spec": "l"})
    assert shown(convert_text(old)[0]) == ["m1: | unit=m2 | nature=QF | default", "m2 sel: | unit=m3 | nature=QF"]


@pytest.mark.parametrize("was, now", [("Surface nette", "Surface"), ("unit=m2", "unit=m3"), ("nature=QF", "nature=QP"), ("Une remarque. ^b5", "^b5")])
def test_the_comparison_misses_no_word(was, now):
    old = measured("Unité de mesure : m² ^b2\n\nCode de mesurage : Surface nette ^b3\n\nNature du marché : QF ^b4\n\nUne remarque. ^b5", ONE)
    new = convert_text(old)[0]
    assert was in new and any(not d.accepted for d in same_print(old, new.replace(was, now)))


def test_a_measurement_beside_text_that_names_none():
    """It stands before the first sub-rubric."""
    old = article("## MESURAGE {#measure}\n\nRemarque. ^b1\n\n### Autre {#measure.remark}\n\nTexte ^b7",
                  measure=[{"unit": "m2", "nature": "QF", "when": "v1"}, {"unit": "m3", "nature": "QF", "when": "v2"}])
    assert body(convert_text(old)[0]).split("\n\n")[1:3] == [
        "Remarque. ^b1", "- {measure#m1: | unit=m2 | nature=QF | when=v1} ^m1\n- {measure#m2: | unit=m3 | nature=QF | when=v2} ^m2"]


@pytest.mark.parametrize("text", [None, ""])
def test_a_new_rubric_prints_the_measurement(text):
    old = measured(text, ONE)
    new, notes = convert_text(old)
    assert measure_lines(new) == ["- {measure#m1: | unit=m2 | nature=QF} ^m1"]
    assert kinds(old, new) == {"measure-new"}
    assert [n.kind for n in notes] == ["measure-new"]


def test_a_new_rubric_has_the_place_and_the_title_of_the_scheme():
    scheme = load_scheme(DEMO)
    order = list(scheme.rubrics)
    at = order.index("measure")
    around = [k for k in (order[at - 1], *order[at + 1 : at + 2])]
    text = "\n\n".join(f"## T {{#{k}}}\n\nTexte ^b{n}" for n, k in enumerate(around, 1))
    a, _ = convert_article(parse_draft(article(text, measure=ONE)), scheme)
    assert [r.key for r in a.rubrics] == [around[0], "measure", *around[1:]]
    assert next(r.title for r in a.rubrics if r.key == "measure") == scheme.rubrics["measure"]["fr"]


# --- marks and blanks


@pytest.mark.parametrize("text, now", [
    ("Béton  ^b1", "Béton ^b1"),  # what resolving a mark leaves of ``Béton {--x--} ^b1``
    ("- Béton  ^b1", "- Béton ^b1"),
    ("Béton {--x--} ^b1", "Béton {--x--} ^b1"),
    ("{--x--} Béton ^b1", "{--x--} Béton ^b1"),
    ("| a  | b |\n|---|---|\n| c {--x--} | d |\n\n^b1", "| a  | b |\n|---|---|\n| c {--x--} | d |\n\n^b1"),
])
def test_blanks_at_the_end_are_no_text(text, now):
    old = described(text)
    new, _ = convert_text(old)
    assert now in new and "&#32;" not in new


def test_an_article_whose_marks_the_draft_resolved():
    from openspecs_import.intermediate import critic
    old = critic.resolve(described("Béton {--x--} ^b1\n\n- Acier {++y++}{--z--} ^b2"), "accept")
    assert "Béton  ^b1" in old
    assert "Béton ^b1" in convert_text(old)[0]


def test_a_number_that_a_resolved_mark_would_change_is_escaped():
    new, _ = convert_text(described("1. a ^b1\n\n{--2. b--} ^b2\n\n3. c ^b3"))
    assert "3\\. c ^b3" in new and "1. a ^b1" in new
