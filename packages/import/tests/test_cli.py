# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Command line: ``check``, bad input and the declared console script."""
import io
import shutil
import sys
import tomllib
import zipfile
from pathlib import Path

import pytest

from openspecs_import.__main__ import main

FIX = Path(__file__).parent / "fixtures"


def _demo(tmp_path):
    root = tmp_path / "demo"
    shutil.copytree(FIX / "demo_project", root)
    return root


def _mark_line(path, old, new):
    t = path.read_bytes().decode("utf-8")
    assert old in t
    path.write_bytes(t.replace(old, new, 1).encode("utf-8"))


def test_check_missing_or_empty_root(tmp_path, capsys):
    assert main(["check", str(tmp_path / "nope")]) == 2
    assert "does not exist" in capsys.readouterr().err
    (tmp_path / "empty").mkdir()
    assert main(["check", str(tmp_path / "empty")]) == 2
    assert "no article file" in capsys.readouterr().err


def test_check_readable_only(tmp_path, capsys):
    note = tmp_path / "note.md"
    note.write_text("Une note.\n", encoding="utf-8")
    assert main(["check", "--level", "readable", str(note)]) == 0
    assert "0 errors, 0 warnings" in capsys.readouterr().out
    assert main(["check", str(note)]) == 1
    assert "error E-FRONT" in capsys.readouterr().out


def test_check_with_a_profile(tmp_path, capsys):
    note = tmp_path / "note.md"
    note.write_text("Une note. ^b1\n", encoding="utf-8")
    (tmp_path / "free.yaml").write_text("name: free\nallow_unkeyed_rubrics: true\n", encoding="utf-8")
    assert main(["check", "--profile", str(tmp_path / "free.yaml"), str(note)]) == 0
    capsys.readouterr()
    assert main(["check", "--profile", "nowhere", str(note)]) == 2
    assert "neither built in (aa, be) nor a file" in capsys.readouterr().err


def test_check_reports_broken_marks(tmp_path, capsys):
    root = _demo(tmp_path)
    _mark_line(root / "lot-01" / "demo-90-21-1a.fr.md", "## Matériaux {#materials}", "## Matériaux {==chape {#materials}")
    assert main(["check", str(root)]) == 1
    out = capsys.readouterr().out
    assert "error E-CRITIC " in out and "no closing '==}'" in out


def test_w_critic_prints_a_line(tmp_path, capsys):
    root = _demo(tmp_path)
    f = root / "lot-01" / "demo-90-21-1a.fr.md"
    _mark_line(f, "^b6", "{++x++} ^b6")
    main(["check", str(root)])
    line = next(n for n, t in enumerate(f.read_text(encoding="utf-8").split("\n"), 1) if "{++x++}" in t)
    assert f"warning W-CRITIC {f}:{line} 1 mark to review" in capsys.readouterr().out


@pytest.mark.parametrize("command", [["cctb"], ["bbw", "x.xlsx"]])
def test_bad_import_input_exit_2(tmp_path, capsys, command):
    bad = tmp_path / "x.zip"
    bad.write_text("not a zip", encoding="utf-8")
    assert main([command[0], str(bad), *command[1:], str(tmp_path / "o"), "--edition", "01.13"]) == 2
    err = capsys.readouterr().err
    assert err.startswith("error: ") and len(err.strip().splitlines()) == 1 and "Traceback" not in err


def test_cli_output_survives_a_console_that_cannot_encode_it(tmp_path, monkeypatch):
    # a Windows pipe in cp1252: a character outside it is replaced, never a traceback
    note = tmp_path / "note.md"
    note.write_text("## \u2265 \U0001d465\n", encoding="utf-8")
    buf = io.BytesIO()
    monkeypatch.setattr(sys, "stdout", io.TextIOWrapper(buf, encoding="cp1252"))
    assert main(["check", str(note)]) == 1
    sys.stdout.flush()
    assert b"'? ?'" in buf.getvalue()


def test_console_script_declared():
    project = tomllib.loads((Path(__file__).parents[1] / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    assert project["scripts"] == {"openspecs-import": "openspecs_import.__main__:main"}


@pytest.mark.parametrize("command", [["cctb"], ["bbw", "x.xlsx"]])
def test_a_wrong_zip_is_refused_before_anything_is_written(tmp_path, capsys, command):
    wrong = tmp_path / "wrong.zip"
    with zipfile.ZipFile(wrong, "w") as zf:
        zf.writestr("note.txt", "not a specification")
    earlier = tmp_path / "earlier"
    earlier.mkdir()
    (earlier / "_scheme.yaml").write_text("scheme: X\n", encoding="utf-8")
    (earlier / "_review.csv").write_text("kept\n", encoding="utf-8")
    before = {p.name: p.read_bytes() for p in earlier.iterdir()}
    for out in (earlier, tmp_path / "new"):
        assert main([command[0], str(wrong), *command[1:], str(out), "--edition", "01.13"]) == 2
        member = ".docx" if command[0] == "bbw" else ".doca"
        assert f"wrong.zip: no {member} file in the zip" in capsys.readouterr().err
    assert {p.name: p.read_bytes() for p in earlier.iterdir()} == before
    assert not (tmp_path / "new").exists()


def test_index_rebuilds_after_a_correction_by_hand(tmp_path, capsys):
    lib = tmp_path / "lib"
    lib.mkdir()
    article = lib / "1.fr.md"
    article.write_text('---\nspec_format: "1.0"\nid: x:1\ncode: "1"\ntitle: Before\n---\n', encoding="utf-8")
    assert main(["index", str(lib)]) == 0
    article.write_text(article.read_text(encoding="utf-8").replace("Before", "After"), encoding="utf-8")
    assert main(["index", str(lib)]) == 0
    assert "After;1.fr.md" in (lib / "_index.csv").read_text(encoding="utf-8-sig")
    assert "1 articles" in capsys.readouterr().out


@pytest.mark.parametrize("name", ["gone", "empty"])
def test_index_of_no_library_exit_2(tmp_path, capsys, name):
    (tmp_path / "empty").mkdir()
    assert main(["index", str(tmp_path / name)]) == 2
    assert capsys.readouterr().err.startswith("error: ")
    assert list((tmp_path / "empty").iterdir()) == []
