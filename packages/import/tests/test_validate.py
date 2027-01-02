# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

import pytest

from openspecs_import.answers import numbers_in
from openspecs_import.article import parse_article
from openspecs_import.critic import resolve_body
from openspecs_import.validate import answer_languages, article_files, check_readable, validate_tree

FIX = Path(__file__).parent / "fixtures"

FRONT = """---
spec_format: '1.0'
id: t:1
scheme: CCTB
edition: '01'
code: 1.1
title: T
lang: fr
main_lang: fr
{extra}---

"""


def art(body="## Description {#scope}\n\nTexte. ^b1\n", extra="", lang="fr"):
    return FRONT.replace("lang: fr\nmain", f"lang: {lang}\nmain").format(extra=extra) + body


def run(tmp_path, files, extra_files=None):
    for name, text in files.items():
        (tmp_path / name).write_text(text, encoding="utf-8")
    for name, text in (extra_files or {}).items():
        (tmp_path / name).write_text(text, encoding="utf-8")
    return validate_tree(tmp_path)


def codes(issues):
    return sorted(i.code for i in issues)


def test_clean_minimal(tmp_path):
    assert run(tmp_path, {"a.fr.md": art()}) == []


def test_valid_fixtures_clean(tmp_path):
    for f in FIX.glob("*.md"):
        (tmp_path / f.name).write_bytes(f.read_bytes())
    (tmp_path / "_references.yaml").write_text(
        "NBN-EN-13055:\n  code: NBN EN 13055\n  title: Granulats légers\n", encoding="utf-8")
    issues = validate_tree(tmp_path)
    assert [i for i in issues if i.level == "error"] == [], issues


def test_front_missing_and_unknown(tmp_path):
    extra = "bogus: 1\nx-titel: 2\nsource_code: 3\nlangue: fr\nbase_cod: 4\nedtion: 5\n"
    issues = run(tmp_path, {"a.fr.md": art(extra=extra).replace("title: T\n", "")})
    assert [(i.code, i.message) for i in issues] == [
        ("E-FRONT", "missing front-matter key 'title'"),
        ("W-FRONT-TYPO", "unknown front-matter key 'base_cod': is 'base_code' meant?"),
        ("W-FRONT-TYPO", "unknown front-matter key 'edtion': is 'edition' meant?"),
    ]


def test_e_rubric(tmp_path):
    issues = run(tmp_path, {"a.fr.md": art("## Zut {#nope}\n\nT. ^b1\n\n## X {#x-mine}\n\nT. ^b2\n")})
    assert codes(issues) == ["E-RUBRIC"]


def test_e_blockid_dup(tmp_path):
    assert codes(run(tmp_path, {"a.fr.md": art("## D {#scope}\n\nA. ^b1\n\nB. ^b1\n")})) == ["E-BLOCKID-DUP"]


def test_a_block_needs_no_id(tmp_path):
    assert codes(run(tmp_path, {"a.fr.md": art("## D {#scope}\n\nA.\n\n- b\n")})) == []


def test_e_sel(tmp_path):
    body = "## D {#scope}\n\n{choice#c1 sel=o9: o1=a* | o2=b}. ^b1\n"
    assert codes(run(tmp_path, {"a.fr.md": art(body)})) == ["E-SEL"]


def test_e_default(tmp_path):
    body = "## D {#scope}\n\n{choice#c1: o1=a* | o2=b*}. ^b1\n"
    assert codes(run(tmp_path, {"a.fr.md": art(body)})) == ["E-DEFAULT"]


def test_multi_allows_several_defaults(tmp_path):
    body = "## D {#scope}\n\n{choice#c1 multi: o1=a* | o2=b*}. ^b1\n"
    assert run(tmp_path, {"a.fr.md": art(body)}) == []


def test_e_propref(tmp_path):
    body = "## D {#scope}\n\nVoir {prop#p9}. ^b1\n"
    assert codes(run(tmp_path, {"a.fr.md": art(body)})) == ["E-PROPREF"]


def test_e_ref(tmp_path):
    body = "## D {#scope}\n\nVoir {ref#NOPE}. ^b1\n"
    assert codes(run(tmp_path, {"a.fr.md": art(body)})) == ["E-REF"]


def measured(*items):
    return "## Mesurage {#measure}\n\n" + "".join(f"- {{measure#{m}}} ^b{n}\n" for n, m in enumerate(items, 1))


def test_measurements(tmp_path):
    def found(*items):
        return [(i.code, i.line) for i in run(tmp_path, {"a.fr.md": art(measured(*items))})]

    first = art(measured("x: y")).split("\n").index("- {measure#x: y} ^b1") + 1
    assert found("m1: A | unit=m2 | nature=FH") == []
    assert found("m1: A | unit=zz | nature=XX") == [("E-UNIT", first), ("E-NATURE", first)]
    assert found("m1: A") == [("E-UNIT", first), ("E-NATURE", first)]
    ok = " | unit=m2 | nature=QF"
    assert found("m1 sel: A" + ok, "m1 sel: B" + ok) == [("E-MEASURE", first + 1)] * 2
    assert found("m1: A | when=v1" + ok) == [("E-MEASURE", first)]
    assert found("m1: A | default" + ok, "m2: B | default" + ok) == [("E-MEASURE", first + 1)]
    assert found("m1: A | unit=m^2 | nature=QF") == [("E-UNIT", first)]
    assert found("m1: m<sup>2" + ok) == [("E-SCRIPT", None)]


def test_translations_hold_the_same_measurements(tmp_path):
    fr = art(measured("m1: Surface nette | unit=m2 | nature=QF", "m2: Volume | unit=m3 | nature=QF"))
    nl = art(measured("m1: Netto oppervlakte | unit=m2 | nature=QF", "m2: Volume | unit=m3 | nature=QF"), lang="nl")
    assert run(tmp_path, {"a.fr.md": fr, "a.nl.md": nl}) == []
    (issue,) = run(tmp_path, {"a.nl.md": nl.replace("unit=m3", "unit=m2")})
    assert issue.code == "E-TRANSL-IDS" and "m2 unit=m2 nature=QF" in issue.message and "m2 unit=m3 nature=QF" in issue.message


def test_which_of_several_measurements_is_an_open_decision(tmp_path):
    ok = " | unit=m2 | nature=QF"
    variants = (':::variant#v1 label="A" sel\n\nA ^b8\n\n:::\n\n:::variant#v2 label="B"\n\nB ^b9\n\n:::\n\n')

    def found(*items):
        text = art(measured(*items) + "\n" + variants, extra="project: P\n")
        return [i.message for i in run(tmp_path, {"a.fr.md": text})]

    assert found("m1: A" + ok) == []
    assert found("m1: A | default" + ok, "m2: B" + ok) == ["1 decision open: measurement m1/m2"]
    assert found("m1: A" + ok, "m2 sel: B" + ok) == []
    assert found("m1: A" + ok, "m2: B | when=v1" + ok) == []
    assert found("m1: A" + ok, "m2: B | when=v2" + ok) == ["1 decision open: measurement m1/m2"]


def test_languages_lead_to_the_same_measurement(tmp_path):
    def found(fr, nl, name="a.nl.md"):
        for lang, sel, nature in (("fr", fr, "QF"), ("nl", nl, "FH")):
            text = measured(*(f"m{n}{' sel' if n == sel else ''}: A | unit=m{n + 1} | nature={nature}" for n in (1, 2)))
            (tmp_path / f"a.{lang}.md").write_text(art(text, lang=lang), encoding="utf-8")
        return [(i.code, i.path.name) for i in validate_tree(tmp_path / name if name else tmp_path) if i.code in ("E-MEASURE-LANG", "E-TRANSL-IDS")]

    assert found(1, 1, None) == []  # QF and FH are one nature
    assert found(1, 2, None) == [("E-MEASURE-LANG", "a.fr.md")]
    assert found(1, 2) == [("E-MEASURE-LANG", "a.nl.md")]  # the file asked about


@pytest.mark.parametrize("title", ["E {fill#f9: x}", "E {prop#p1}", "E {++{ref#r}++}", "E {measure#m1: a}"])
def test_a_rubric_title_holds_no_notation(tmp_path, title):
    f = tmp_path / "a.fr.md"
    f.write_text(art(f"## {title} {{#execution}}\n\nT ^b1\n"), encoding="utf-8")
    (tmp_path / "_scheme.yaml").write_text("levels: {E-RUBRIC: 'off'}\n", encoding="utf-8")
    assert [(i.code, i.check, i.level) for i in validate_tree(tmp_path)] == [("E-RUBRIC", "readable", "error")]
    f.write_text(art("## E `{fill#f9: x}` \\{fill#f9: x} {#execution}\n\nT ^b1\n"), encoding="utf-8")
    assert check_readable(f) == []


def test_a_measurement_that_the_text_contradicts(tmp_path):
    body = """## Mesurage {#measure}

Unité de mesure : fft ^b1

Nature du marché : PG ^b2

- {measure#m1: | unit=EUR | nature=QF} ^m1
"""

    def found():
        return [(i.level, i.line, i.message) for i in run(tmp_path, {"a.fr.md": art(body, "project: P1\n")}) if i.code == "E-MEASURE-TEXT"]

    assert found() == [("error", 13, "measurement 'm1': nature 'PG' in the text, 'QF' in the data")]
    (tmp_path / "_scheme.yaml").write_text("levels: {E-MEASURE-TEXT: 'off'}\n", encoding="utf-8")
    assert found() == []


@pytest.mark.parametrize("word", ["PRİX GLOBAL", "PRıX GLOBAL"])
def test_a_measurement_text_with_a_letter_that_only_looks_the_same(tmp_path, word):
    body = f"## Mesurage {{#measure}}\n\nNature du marché : {word} ^b1\n\n- {{measure#m1: | unit=EUR | nature=QF}} ^m1\n"
    assert run(tmp_path, {"a.fr.md": art(body, "project: P1\n")}) == []


def test_e_class(tmp_path):
    extra = "classifications:\n- 'Nope: 1'\n"
    assert codes(run(tmp_path, {"a.fr.md": art(extra=extra)})) == ["E-CLASS"]


def test_scheme_declares_class(tmp_path):
    extra = "classifications:\n- 'Nope: 1'\n"
    (tmp_path / "_scheme.yaml").write_text("classification_systems: [Nope]\n", encoding="utf-8")
    assert run(tmp_path, {"a.fr.md": art(extra=extra)}) == []


def test_e_transl_ids(tmp_path):
    nl = art("## D {#scope}\n\nA. ^b1\n\nB. ^b2\n", lang="nl")
    issues = run(tmp_path, {"a.fr.md": art(), "a.nl.md": nl})
    assert codes(issues) == ["E-TRANSL-IDS"]
    assert issues[0].path.name == "a.nl.md"


def test_translation_ok_with_name_only_prop(tmp_path):
    fr = "## D {#scope}\n\n- {prop#p1: Nom | value=1 | unit=mm} ^b1\n\nVoir {prop#p1}. ^b2\n"
    nl = "## D {#scope}\n\n- {prop#p1: Naam} ^b1\n\nZie {prop#p1}. ^b2\n"
    assert run(tmp_path, {"a.fr.md": art(fr), "a.nl.md": art(nl, lang="nl")}) == []


def test_propref_in_translation_resolved_by_main(tmp_path):
    fr = "## D {#scope}\n\n- {prop#p1: Nom | value=1} ^b1\n"
    nl = "## D {#scope}\n\nZie {prop#p1}. ^b1\n"
    issues = run(tmp_path, {"a.fr.md": art(fr), "a.nl.md": art(nl, lang="nl")})
    assert "E-PROPREF" not in codes(issues)


def test_w_transl_stale(tmp_path):
    fr = art()
    (tmp_path / "a.fr.md").write_text(fr, encoding="utf-8")
    good = hashlib.sha256(fr.encode()).hexdigest()[:12]
    nl = lambda v: art(extra=f"translates_lang: fr\ntranslates_version: '{v}'\n", lang="nl")
    (tmp_path / "a.nl.md").write_text(nl(good), encoding="utf-8")
    assert validate_tree(tmp_path) == []
    (tmp_path / "a.nl.md").write_text(nl("000000000000"), encoding="utf-8")
    issues = validate_tree(tmp_path)
    assert codes(issues) == ["W-TRANSL-STALE"] and issues[0].level == "warning"


def test_e_parse_never_raises(tmp_path):
    issues = run(tmp_path, {"a.fr.md": "{fill#f1\n", "b.fr.md": art("## D {#scope}\n\n{choice#c1: broken ^b1\n"),
                            "c.fr.md": "---\nid: [\n---\n"})
    assert codes(issues) == ["E-PARSE"] * 3


def test_skips(tmp_path):
    for d in ("docs", "issues", "media", ".git"):
        (tmp_path / d).mkdir()
        (tmp_path / d / "x.fr.md").write_text("{fill#f1", encoding="utf-8")
    (tmp_path / "README.md").write_text("{fill#f1", encoding="utf-8")
    assert run(tmp_path, {"a.fr.md": art()}) == []


def test_skips_the_app_history_only(tmp_path):
    # An editor keeps earlier versions in `_history/<stem>/` and deleted lots in
    # `_history/_lots/<lot>-<UTC>-<user>/`: copies (same ids, maybe unfinished edits), never checked.
    hist = tmp_path / "_history" / "a"
    hist.mkdir(parents=True)
    (hist / "20261215T093000Z-editor.fr.md").write_text(art("## D {#scope}\n\n{choice#c1: broken ^b1\n"), encoding="utf-8")
    lot = tmp_path / "_history" / "_lots" / "lot-02-20261215T093000Z-editor"
    lot.mkdir(parents=True)
    (lot / "b.fr.md").write_text("{fill#f1", encoding="utf-8")
    assert run(tmp_path, {"a.fr.md": art()}) == []
    # `index` and the CLI file count use the same walk.
    assert [p.name for p in article_files(tmp_path)] == ["a.fr.md"]
    # Other folders starting with `_` are still checked.
    other = tmp_path / "_drafts"
    other.mkdir()
    (other / "c.fr.md").write_text("{fill#f1", encoding="utf-8")
    assert codes(validate_tree(tmp_path)) == ["E-PARSE"]


def test_cli_exit_codes(tmp_path):
    (tmp_path / "a.fr.md").write_text(art(), encoding="utf-8")
    cmd = [sys.executable, "-m", "openspecs_import", "check", str(tmp_path)]
    ok = subprocess.run(cmd, capture_output=True, text=True)
    assert ok.returncode == 0 and ok.stdout.strip().endswith("0 errors, 0 warnings")
    (tmp_path / "b.fr.md").write_text(art("## Z {#nope}\n\nT. ^b1\n"), encoding="utf-8")
    bad = subprocess.run(cmd, capture_output=True, text=True)
    assert bad.returncode == 1
    assert "error E-RUBRIC" in bad.stdout and "b.fr.md:" in bad.stdout and bad.stdout.strip().endswith("1 errors, 0 warnings")


def test_translations_pair_by_id_not_stem(tmp_path):
    other = art(lang="nl").replace("id: t:1", "id: t:2").replace("main_lang: fr", "main_lang: nl")
    assert run(tmp_path, {"a.fr.md": art(), "a.nl.md": other}) == []
    nl = art("## D {#scope}\n\nA. ^b1\n\nB. ^b2\n", lang="nl")
    x = tmp_path / "x"
    x.mkdir()
    issues = run(x, {"cctb-1.fr.md": art(), "other-name.nl.md": nl})
    assert [i.code for i in issues] == ["E-TRANSL-IDS"] and issues[0].path.name == "other-name.nl.md"


def test_number_manual_accepted_and_checked(tmp_path):
    extra = "project: P\nproject_lot: lot-01\nproject_number: '1.9'\nproject_number_manual: true\n"
    assert run(tmp_path, {"a.fr.md": art(extra=extra)}) == []
    x = tmp_path / "x"
    x.mkdir()
    bad = art(extra=extra.replace("true", "'yes'"))
    issues = run(x, {"a.fr.md": bad})
    assert codes(issues) == ["E-FRONT"] and "number_manual" in issues[0].message


def test_w_manual_when_languages_disagree(tmp_path):
    man = "project: P\nproject_lot: lot-01\nproject_number: '1.9'\nproject_number_manual: true\n"
    auto = "project: P\nproject_lot: lot-01\nproject_number: '1.1'\n"
    issues = run(tmp_path, {"a.fr.md": art(extra=man), "a.nl.md": art(extra=auto, lang="nl")})
    w = [i for i in issues if i.code == "W-MANUAL"]
    assert len(w) == 1 and w[0].level == "warning" and "number_manual" in w[0].message
    y = tmp_path / "y"
    y.mkdir()
    other = man.replace("1.9", "1.8")
    issues = run(y, {"a.fr.md": art(extra=man), "a.nl.md": art(extra=other, lang="nl")})
    assert [i.code for i in issues if i.code == "W-MANUAL"] == ["W-MANUAL"]
    z = tmp_path / "z"
    z.mkdir()
    issues = run(z, {"a.fr.md": art(extra=man), "a.nl.md": art(extra=man, lang="nl")})
    assert "W-MANUAL" not in codes(issues)


# --- CriticMarkup marks ---------------------------------------------------------


def test_valid_mark_gives_one_w_critic(tmp_path):
    body = '## Description {#scope}\n\nTexte {author="Editor"++ajouté++}. ^b1\n'
    issues = run(tmp_path, {"a.fr.md": art(body)})
    assert codes(issues) == ["W-CRITIC"]
    assert issues[0].level == "warning" and issues[0].message == "1 mark to review"


def test_w_critic_counts_headings_tables_and_rationales(tmp_path):
    body = ("## Description {++x++} {#scope}\n\n"
            "A {~~b~>c~~}{>>why<<} d {==e==}. ^b1\n\n"
            "| a | {--b--} |\n|---|---|\n\n^b2\n")
    issues = run(tmp_path, {"a.fr.md": art(body, extra='x-note: "{++not counted++}"\n')})
    assert codes(issues) == ["W-CRITIC"]
    assert issues[0].message == "4 marks to review"


def test_broken_mark_is_e_critic_at_its_line(tmp_path):
    body = "## Description {#scope}\n\nTexte. ^b1\n\nAutre {~~a~~} ^b2\n"
    issues = run(tmp_path, {"a.fr.md": art(body)})
    assert codes(issues) == ["E-CRITIC"]
    i = issues[0]
    assert i.level == "error" and i.message == "CriticMarkup: a substitution needs '~>'"
    assert i.line == art(body).split("\n").index("Autre {~~a~~} ^b2") + 1 == 16


def test_broken_mark_next_to_a_valid_one(tmp_path):
    body = "## Description {#scope}\n\n{++ok++} ^b1\n\n{++pas fermé ^b2\n"
    assert codes(run(tmp_path, {"a.fr.md": art(body)})) == ["E-CRITIC"]


def test_w_critic_gives_the_line_of_the_first_mark(tmp_path):
    body = "## Description {#scope}\n\nTexte. ^b1\n\nA {++b++} {--c--}. ^b2\n"
    (i,) = run(tmp_path, {"a.fr.md": art(body)})
    assert i.code == "W-CRITIC" and i.line == art(body).split("\n").index("A {++b++} {--c--}. ^b2") + 1


def test_broken_marks_in_headings_and_table_rows_are_e_critic_at_their_lines(tmp_path):
    body = ("## Description {#scope}\n\n### Pose {==soignée {#materials.general}\n\nTexte. ^b1\n\n"
            "| a | {++b |\n|---|---|\n| {~~c~~} | {--ok--} |\n\n^b2\n")
    issues = run(tmp_path, {"a.fr.md": art(body)})
    assert codes(issues) == ["E-CRITIC", "E-CRITIC", "E-CRITIC"]
    lines = art(body).split("\n")
    got = sorted((i.line, i.message) for i in issues if i.code == "E-CRITIC")
    assert got == [
        (lines.index("### Pose {==soignée {#materials.general}") + 1, "CriticMarkup: no closing '==}'"),
        (lines.index("| a | {++b |") + 1, "CriticMarkup: no closing '++}'"),
        (lines.index("| {~~c~~} | {--ok--} |") + 1, "CriticMarkup: a substitution needs '~>'"),
    ]


def test_broken_mark_in_a_paragraph_is_reported_once(tmp_path):
    body = "## Description {#scope}\n\n{author=\"Editor\"++et ses joints++. ^b1\n"
    issues = run(tmp_path, {"a.fr.md": art(body)})
    assert codes(issues) == ["E-CRITIC"]


def test_constructs_inside_marks_are_validated(tmp_path):
    body = ("## Description {#scope}\n\n"
            "{++{choice#c1 sel=o9: o1=a* | o2=b}++} ^b1\n\n"
            "{~~{prop#p9}~>{ref#nope}~~} ^b2\n")
    assert codes(run(tmp_path, {"a.fr.md": art(body)})) == ["E-PROPREF", "E-REF", "E-SEL", "W-CRITIC"]


def test_prop_defined_inside_a_mark_is_defined(tmp_path):
    body = ("## Description {#scope}\n\n"
            "{++{prop#p3: Conductivité | unit=W/(m.K)}++} ^b1\n\nVoir {prop#p3}. ^b2\n")
    assert codes(run(tmp_path, {"a.fr.md": art(body)})) == ["W-CRITIC"]


def test_translation_ids_include_constructs_in_marks(tmp_path):
    # {--…--} and {==…==} keep their text when rejected, so their constructs count
    main = art("## Description {#scope}\n\n{--{fill#f1: ép}--} ^b1\n")
    nl = art("## Description {#scope}\n\nTekst. ^b1\n", lang="nl",
             extra="translates_lang: fr\ntranslates_version: x\n")
    issues = run(tmp_path, {"a.fr.md": main, "a.nl.md": nl})
    assert "E-TRANSL-IDS" in codes(issues)
    assert any("fill" in i.message for i in issues if i.code == "E-TRANSL-IDS")


def test_translation_ids_read_pending_marks_as_rejected(tmp_path):
    # a fill added inside an insertion in the main file only: no E-TRANSL-IDS
    main = art("## Description {#scope}\n\nTexte{++ {fill#f1: ép}++}. ^b1\n")
    nl = art("## Description {#scope}\n\nTekst. ^b1\n", lang="nl",
             extra="translates_lang: fr\ntranslates_version: x\n")
    issues = run(tmp_path, {"a.fr.md": main, "a.nl.md": nl})
    assert "E-TRANSL-IDS" not in codes(issues)


def test_e_critic_message_has_no_position(tmp_path):
    issues = run(tmp_path, {"a.fr.md": art("## Description {#scope}\n\nA {~~a~~} ^b1\n")})
    assert "(at " not in issues[0].message


# --- readable -------------------------------------------------------------------------


NOTE = """# Réunion du 12/12

Présents : [[Anne]], [[Projets/DEMO|la crèche]] et #équipe. ==Important== : `x = {a}` ~~annulé~~ ^cite

> [!tip]- Idée
> Voir ![[plan.pdf#page=2]] et la note[^1].

- [ ] appeler le bureau d'études
    - [x] fait
1. un
2) deux

%% à revoir %%

```js
const a = {b: 1}
```

$$e = mc^2$$

[^1]: Une source.
"""


def test_an_ordinary_note_is_readable(tmp_path):
    f = tmp_path / "2026-12-12.md"
    for head in ("", "---\ntags: [a, b]\ndate: 2026-12-12\naliases:\n- Réunion\n---\n"):
        f.write_text(head + NOTE, encoding="utf-8")
        assert check_readable(f) == [] == validate_tree(tmp_path, check="readable")


def test_another_major_version_is_one_error_and_nothing_else(tmp_path):
    (tmp_path / "a.fr.md").write_text("---\nspec_format: 2.0\nid: a\nx: {a: {b: c}}\n---\n\n## T\n\n{++open ^b1\n\n:::note\n", encoding="utf-8")
    issues = validate_tree(tmp_path)
    assert [(i.path.name, i.code, i.line, i.check) for i in issues] == [("a.fr.md", "E-FORMAT", 1, "readable")]
    assert "'2.0' is not read" in issues[0].message


@pytest.mark.parametrize("key", ["id", "scheme", "code", "title", "lang", "main_lang", "parent", "kind", "project", "classifications",
                                 "translates_lang", "project_number", "measure"])
@pytest.mark.parametrize("value", ["{a: b}", "[{a: b}]", "[[a]]"])
def test_a_nested_value_of_any_key_is_a_warning_and_no_traceback(tmp_path, key, value):
    meta = {"spec_format": "'1.0'", "id": "aa:1", "code": "'01.10'", "title": "Porte", "lang": "fr", "main_lang": "fr", key: value}
    front = "".join(f"{k}: {v}\n" for k, v in meta.items())
    (tmp_path / "a.fr.md").write_text(f"---\n{front}---\n\n## D {{#scope}}\n\nTexte. ^b1\n", encoding="utf-8")
    assert [i.code for i in validate_tree(tmp_path, check="readable")] == ["W-FRONT-NESTED"]
    assert "E-FORMAT" not in [i.code for i in validate_tree(tmp_path)]


def test_readable_gives_no_code_of_ready_and_a_readable_error_stops_ready(tmp_path):
    (tmp_path / "a.fr.md").write_text("Sans clé {ref#X}.\n\n:::note\n", encoding="utf-8")
    assert codes(validate_tree(tmp_path, check="readable")) == ["W-DIV"]
    assert {"W-DIV", "E-REF", "E-RUBRIC", "E-FRONT"} <= set(codes(validate_tree(tmp_path)))
    (tmp_path / "a.fr.md").write_text("Sans clé {ref#X}.\n\n{choice#c1 x\n", encoding="utf-8")
    assert codes(validate_tree(tmp_path)) == ["E-PARSE"]
    with pytest.raises(ValueError, match="unknown check"):
        validate_tree(tmp_path, check="all")


def test_lines_of_the_readable_issues(tmp_path):
    f = tmp_path / "a.fr.md"
    f.write_text("---\nx:\n- {a: 1}\n---\nTexte\n:::note\n\n> :::\n\n%% ouvert\n", encoding="utf-8")
    assert [(i.code, i.line) for i in check_readable(f)] == [("W-FRONT-NESTED", None), ("W-COMMENT", 10), ("W-DIV", 6), ("W-DIV", 8)]


def test_one_file_of_a_library(tmp_path):
    (tmp_path / "_references.yaml").write_text("X: {title: T}\n", encoding="utf-8")
    (tmp_path / "_scheme.yaml").write_text("rubrics: {own: {fr: Propre}}\n", encoding="utf-8")
    d = tmp_path / "31"
    d.mkdir()
    (d / "a.fr.md").write_text(art("## P {#own}\n\nVoir {ref#X} {fill#f1: a}. ^b1\n"), encoding="utf-8")
    (d / "a.nl.md").write_text(art("## P {#own}\n\nZie {ref#X}. ^b1\n", lang="nl"), encoding="utf-8")
    assert validate_tree(d / "a.fr.md") == []
    issues = validate_tree(d / "a.nl.md")
    assert [(i.path.name, i.code) for i in issues] == [("a.nl.md", "E-TRANSL-IDS")]


def test_a_translation_whose_main_file_is_not_read(tmp_path):
    issues = run(tmp_path, {"a.fr.md": art("## D {#scope}\n\n{fill#f1 ^b1\n"), "a.nl.md": art(lang="nl")})
    assert [(i.path.name, i.code) for i in issues] == [("a.fr.md", "E-PARSE")]


# --- decisions that are open in a project ------------------------------------------------


OPEN = """## D {#scope}

{choice#c1: o1=a* | o2=b} {choice#c2 sel=o1: o1=a} {fill#f1: x} {fill#f2=3: x} ^b1

- {prop#p1: Nom | unit=mm} ^b2
- {prop#p2: Nom | value=3 | unit=mm} ^b3
- {prop#p3=3: Nom | unit=mm} ^b4

:::variant#v1 label="A" default

{fill#f3: x} ^b5

:::

:::variant#v2 label="B"

B ^b6

:::

:::optional#x1

{fill#f4: x} ^b7

:::

:::optional#x2 drop

{fill#f5: x} ^b8

:::

| a |
|---|
| {fill#f6: x} |

^b9
"""


def test_open_decisions_of_a_project(tmp_path):
    def found(body, extra="project: P\n"):
        (tmp_path / "a.fr.md").write_text(art(body, extra=extra), encoding="utf-8")
        return [i.message for i in validate_tree(tmp_path) if i.code == "W-OPEN"]

    assert found(OPEN, extra="") == []
    # c1, f1, p1, the group v1/v2, f3, x1, f4, f6
    (message,) = found(OPEN)
    assert message == "8 decisions open: variant v1/v2, choice c1, fill f1, property p1, fill f3, optional x1, fill f4, fill f6"  # all of them
    # with v2 selected, what stands in v1 does not print
    (message,) = found(OPEN.replace('label="B"', 'label="B" sel'))
    assert message.startswith("6 decisions open: ") and "f3" not in message
    assert found("## D {#scope}\n\n{fill#f1=1: x} ^b1\n") == []
    assert found("## D {#scope}\n\n{fill#f1: x} ^b1\n") == ["1 decision open: fill f1"]


def test_a_file_in_a_lot_that_is_not_named_as_an_article(tmp_path):
    def told():
        return [i.path.name for i in validate_tree(tmp_path) if i.code == "W-ARTICLE-FILE"]

    copy = "a.fr (Marie's conflicted copy 2026-12-30).md"
    for name in ("lot-01/a.fr.md", f"lot-01/{copy}", "lot-01/b.md", "lot-01/README.md", "lot-01/_note.md", "note.md", "_media/x.md"):
        path = tmp_path / name
        path.parent.mkdir(exist_ok=True)
        path.write_text(art("## D {#scope}\n\nTexte. ^b1\n"), encoding="utf-8")
    assert told() == []  # a library may name its files otherwise
    (tmp_path / "_project.yaml").write_text("spec_format: '1.0'\nlots: []\n", encoding="utf-8")
    assert told() == [copy, "b.md"]
    assert [i.code for i in validate_tree(tmp_path / "lot-01" / copy) if i.code == "W-ARTICLE-FILE"] == ["W-ARTICLE-FILE"]


@pytest.mark.parametrize("unit", ["a^", "a~b ", "[[a^b1]] ", "a\n\n", "x ^b1\n\n", ":::\n", "http://a^b ", "$a ", "]("])
def test_a_long_file_takes_time_in_proportion(tmp_path, unit):
    (tmp_path / "a.md").write_text("---\nproject: P\n---\n" + unit * (400_000 // len(unit)), encoding="utf-8")
    start = time.perf_counter()
    validate_tree(tmp_path)
    assert time.perf_counter() - start < 10  # quadratic: a minute and more


ANSWERS = Path(__file__).parents[3] / "conformance" / "answers"


def _article(path):
    return parse_article(resolve_body(path.read_text(encoding="utf-8"), "reject")[0])


def test_answers_cases_are_there():
    assert len(list(ANSWERS.iterdir())) >= 8


@pytest.mark.parametrize("case", sorted(p.name for p in ANSWERS.iterdir()))
def test_answers_cases(case):
    d = ANSWERS / case
    want = json.loads((d / "expected.json").read_text(encoding="utf-8"))
    found = answer_languages([_article(d / "main.md"), _article(d / "translation.md")])
    said = ", ".join(f"{x['kind']} {x['id']}" for x in want)
    assert [(i.code, i.message) for i in found] == (
        [("W-ANSWER-LANG", f"the languages do not give the same answers (nl: {said})")] if want else [])


def test_answers_of_the_languages(tmp_path):
    def choice(sel):
        return f"## Materials {{#materials}}\n\n{{choice#c1{sel}: o1=a | o2=b}} ^b1\n"

    def found(files, name=None):
        for old in tmp_path.glob("*.md"):
            old.unlink()
        for lang, body in files.items():
            (tmp_path / f"a.{lang}.md").write_text(art(body, lang=lang), encoding="utf-8")
        issues = validate_tree(tmp_path / name if name else tmp_path)
        return [(i.level, i.path.name, i.message.partition("(")[2]) for i in issues if i.code == "W-ANSWER-LANG"]

    two = {"de": choice(" sel=o1"), "fr": choice(" sel=o2"), "nl": choice(" sel=o1")}
    # once for the article, on its main file
    assert found(two) == [("warning", "a.fr.md", "de: choice c1; nl: choice c1)")]
    assert found(two, "a.nl.md") == [("warning", "a.nl.md", "de: choice c1; nl: choice c1)")]  # the file asked about
    assert found({"fr": choice(" sel=o2"), "nl": choice(" sel=o2")}) == []
    assert found({"nl": choice(" sel=o1"), "de": choice(" sel=o2")}) == []  # no main-language file
    # a pending mark is read as rejected
    assert found({"fr": choice(" sel=o2"), "nl": choice(" sel=o2").replace("^b1", "{++{choice#c9 sel=o1: o1=a}++} ^b1")}) == []
    marked = "## Materials {#materials}\n\n{--{choice#c1 sel=o2: o1=a | o2=b}--} ^b1\n"
    assert found({"fr": choice(" sel=o2"), "nl": marked}) == []


@pytest.mark.parametrize("text, numbers", [
    ("1 000 · 1.000 · 1000 · 2,5 · 2.5 · 0.035", ["1000", "1000", "1000", "2.5", "2.5", "0.035"]),
    ("1\u00a0000 · 1\u202f000,50 · 1.000.000 · -20 · EN 13501-1", ["1000", "1000.5", "1000000", "-20", "13501", "1"]),
    ("10<sup>3</sup> 10³ 12 m²", ["10", "3", "10", "3", "12", "2"]),
    ("EI₁ 30 · EI<sub>1</sub> 120 · EI1 120", ["1", "30", "1", "120", "1", "120"]),
    ("10 – 20 · -20 °C · −5 · 1 000 000", ["10", "20", "-20", "-5", "1000000"]),
    ("007 · 2,50 · 0,0 · 1.2.3 · 12.345,6 · 0.500", ["7", "2.5", "0", "1", "2", "3", "12345.6", "0.5"]),
    ("1\u2009000 · 1&nbsp;000 · 02.01.2027 · +/-5", ["1000", "1000", "2", "1", "2027", "5"]),
    ("1234.567 · 1.234.567 · 0.035.000", ["1234.567", "1234567", "0", "35", "0"]),
    ("00.035 · 00 035 · 0 100 000", ["0.035", "0", "35", "0", "100000"]),
    ("2,5 000 · 1.000 000", ["2.5", "0", "1000", "0"]),
    ("– 20 °C", ["-20"]),
    ("- 20 °C", ["-20"]),
    ("–20 °C", ["-20"]),
])
def test_numbers_in(text, numbers):
    assert numbers_in(text) == numbers
