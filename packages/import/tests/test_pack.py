# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Reference .spec packages: pack_reference, verify and the shared conformance files."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import shutil
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

import pytest

from openspecs_import import pack
from openspecs_import.__main__ import main
from openspecs_import import pack
from openspecs_import.pack import MIMETYPE_TEXT, pack_reference, verify
from openspecs_import.scheme import load_scheme

HERE = Path(__file__).parent
MINI = HERE / "fixtures" / "mini_library"
SPEC_DIR = HERE.parents[2] / "conformance" / "spec"
CREATED = datetime(2026, 12, 15, 9, 0, 0, tzinfo=timezone.utc)

_spec = importlib.util.spec_from_file_location("spec_make", SPEC_DIR / "make.py")
sys.dont_write_bytecode, _was = True, sys.dont_write_bytecode
make = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(make)
sys.dont_write_bytecode = _was


@pytest.fixture
def packed(tmp_path):
    out = tmp_path / "mini.spec"
    manifest = pack_reference(MINI, out, user="editor", created=CREATED)
    return out, manifest


def test_pack_layout(packed):
    out, _ = packed
    with zipfile.ZipFile(out) as zf:
        infos = zf.infolist()
        assert infos[0].filename == "mimetype"
        assert infos[0].compress_type == zipfile.ZIP_STORED
        assert zf.read("mimetype") == MIMETYPE_TEXT == b"application/vnd.aa.spec+zip"
        assert infos[1].filename == "_manifest.json"
        assert all(zi.compress_type == zipfile.ZIP_DEFLATED for zi in infos[1:])
        names = {zi.filename for zi in infos}
    assert not any(n.endswith(".lock") or n.startswith("_history") or n in ("_review.csv", "_import.csv")
                   for n in names)
    assert {"_scheme.yaml", "_index.csv", "media/plan.txt", "31/31-1-1.fr.md"} <= names


def test_pack_excludes_dot_files_and_temp_files(tmp_path):
    src = tmp_path / "lib"
    shutil.copytree(MINI, src)
    (src / ".hidden").write_text("x")
    (src / ".git").mkdir()
    (src / ".git" / "HEAD").write_text("x")
    (src / "31" / "31.fr.md.lock.0a1b2c3d.tmp").write_text("x")
    (src / "31" / ".31.fr.md.0a1b2c3d.tmp").write_text("x")
    (src / "_history" / "deep").mkdir()
    (src / "_history" / "deep" / "a.md").write_text("x")
    out = tmp_path / "o.spec"
    m = pack_reference(src, out, user="u", created=CREATED)
    assert [f["path"] for f in m["files"]] == [
        "31/31-1-1.fr.md", "31/31-1.fr.md", "31/31.fr.md", "32/32-1.nl.md", "32/32.fr.md",
        "_index.csv", "_scheme.yaml", "media/plan.txt"]


def test_manifest_fields(packed):
    out, m = packed
    assert list(m) == ["format", "status", "title", "scheme", "edition", "languages",
                       "created", "created_by", "files", "articles"]
    assert m["format"] == 2 and m["status"] == "reference"
    assert (m["title"], m["scheme"], m["edition"]) == ("Mini library 1.0", "MINI", "1.0")
    assert m["languages"] == ["fr", "nl"]
    assert m["created"] == "2026-12-15T09:00:00Z" and m["created_by"] == "editor"
    paths = [f["path"] for f in m["files"]]
    assert paths == sorted(paths)
    for f in m["files"]:
        data = (MINI / f["path"]).read_bytes()
        assert f["size"] == len(data) and f["sha256"] == hashlib.sha256(data).hexdigest()
    assert [(a["code"], a["parent"], a["kind"], a["lang"]) for a in m["articles"]] == [
        ("31.1.1", "31.1", "article", "fr"), ("31.1", "31", "chapter", "fr"),
        ("31", None, "chapter", "fr"), ("32.1", "32", "article", "nl"), ("32", None, "chapter", "fr")]
    assert m["articles"][0] == {"path": "31/31-1-1.fr.md", "code": "31.1.1", "id": "mini:3",
                                "parent": "31.1", "kind": "article", "lang": "fr",
                                "title": "Béton de propreté"}
    with zipfile.ZipFile(out) as zf:
        assert json.loads(zf.read("_manifest.json")) == m


def _with_order(tmp_path, line: str) -> Path:
    src = tmp_path / "lib"
    shutil.copytree(MINI, src)
    with open(src / "_scheme.yaml", "a", encoding="utf-8") as fh:
        fh.write(line + "\n")
    return src


def test_the_manifest_repeats_the_order_of_the_library(tmp_path, packed):
    assert "order" not in packed[1]
    src = _with_order(tmp_path, "order: [A, 0, '010', 32]")
    m = pack_reference(src, tmp_path / "o.spec", user="u", created=CREATED)
    assert m["order"] == ["A", "0", "010", "32"]
    with zipfile.ZipFile(tmp_path / "o.spec") as zf:
        assert json.loads(zf.read("_manifest.json"))["order"] == m["order"]
    assert load_scheme(src).scheme == "MINI"


@pytest.mark.parametrize("line", ["order: A", "order:", "order: [A, A]", "order: [1, '1']", "order: [[A]]", "order: {A: 1}"])
def test_an_order_that_is_no_list_of_different_codes_is_refused(tmp_path, line):
    src = _with_order(tmp_path, line)
    with pytest.raises(ValueError, match="_scheme.yaml: 'order'"):
        load_scheme(src)
    with pytest.raises(ValueError, match="_scheme.yaml: 'order'"):
        pack_reference(src, tmp_path / "o.spec", user="u", created=CREATED)
    assert not (tmp_path / "o.spec").exists()


def test_title_falls_back_to_scheme_and_edition(tmp_path):
    src = tmp_path / "lib"
    shutil.copytree(MINI, src)
    (src / "_scheme.yaml").unlink()
    m = pack_reference(src, tmp_path / "o.spec", user="u", created=CREATED)
    assert (m["title"], m["scheme"], m["edition"]) == ("MINI 1.0", "MINI", "1.0")


def test_created_is_utc_without_microseconds(tmp_path):
    when = datetime(2026, 12, 15, 10, 0, 0, 123456, tzinfo=timezone.utc)
    m = pack_reference(MINI, tmp_path / "o.spec", user="u", created=when)
    assert m["created"] == "2026-12-15T10:00:00Z"
    now = pack_reference(MINI, tmp_path / "p.spec", user="u")
    assert len(now["created"]) == 20 and now["created"].endswith("Z")


def test_pack_is_reproducible(tmp_path):
    a, b = tmp_path / "a.spec", tmp_path / "b.spec"
    pack_reference(MINI, a, user="editor", created=CREATED)
    pack_reference(MINI, b, user="editor", created=CREATED)
    assert a.read_bytes() == b.read_bytes()


def test_pack_refuses_existing_out(tmp_path):
    out = tmp_path / "o.spec"
    out.write_bytes(b"keep")
    with pytest.raises(ValueError, match="already exists"):
        pack_reference(MINI, out, user="u")
    assert out.read_bytes() == b"keep"


def test_pack_refuses_project_folder(tmp_path):
    src = tmp_path / "proj"
    shutil.copytree(MINI, src)
    (src / "_project.yaml").write_text("code: P1\n")
    with pytest.raises(ValueError, match="project folder"):
        pack_reference(src, tmp_path / "o.spec", user="u")
    assert not (tmp_path / "o.spec").exists()


def test_pack_refuses_bad_front_matter_naming_the_file(tmp_path):
    src = tmp_path / "lib"
    shutil.copytree(MINI, src)
    (src / "32" / "32.fr.md").write_text("no front matter here\n", encoding="utf-8")
    with pytest.raises(ValueError, match=r"32/32\.fr\.md"):
        pack_reference(src, tmp_path / "o.spec", user="u")
    assert not (tmp_path / "o.spec").exists()


@pytest.mark.parametrize("head", ["", "spec_format: '2.0'\n", "spec_format: {a: b}\n"])
def test_pack_refuses_another_format(tmp_path, head):
    """A library whose articles are not in format 1.0 never becomes a package."""
    src = tmp_path / "lib"
    shutil.copytree(MINI, src)
    p = src / "32" / "32.fr.md"
    p.write_text(p.read_text(encoding="utf-8").replace("spec_format: '1.0'\n", head), encoding="utf-8")
    with pytest.raises(ValueError, match=r"32/32\.fr\.md: .*spec_format"):
        pack_reference(src, tmp_path / "o.spec", user="u")
    assert not (tmp_path / "o.spec").exists()


def test_a_nested_value_is_not_read_into_the_manifest(tmp_path):
    src = tmp_path / "lib"
    shutil.copytree(MINI, src)
    p = src / "32" / "32.fr.md"
    lines = [ln for ln in p.read_text(encoding="utf-8").split("\n") if not ln.startswith(("kind:", "parent:"))]
    lines[1:1] = ["kind: {a: b}", "parent: [{a: b}]"]
    p.write_text("\n".join(lines), encoding="utf-8")
    got = [a for a in pack_reference(src, tmp_path / "o.spec", user="u")["articles"] if a["path"] == "32/32.fr.md"]
    assert got[0]["kind"] == "" and got[0]["parent"] is None


def test_verify_valid(packed):
    assert verify(packed[0]) == []


def test_verify_missing_file(tmp_path):
    assert verify(tmp_path / "nope.spec")


DAMAGED = sorted(p.stem.removeprefix("damaged-") for p in SPEC_DIR.glob("damaged-*.spec"))


def test_damaged_list_is_complete():
    assert DAMAGED == sorted([
        "changed-byte", "missing-entry", "extra-entry", "compressed-mimetype", "mimetype-second",
        "wrong-mimetype", "format-1", "entry-dotdot", "entry-backslash", "not-a-zip", "truncated",
        "corrupt-stream", "corrupt-manifest", "duplicate-entry", "manifest-not-second",
        "uppercase-sha", "empty-component", "absolute-name", "nul-name", "drive-name",
        "format-float"])


@pytest.mark.parametrize("reason", DAMAGED)
def test_verify_damaged(reason):
    reasons = verify(SPEC_DIR / f"damaged-{reason}.spec")
    assert reasons and all(isinstance(r, str) and r for r in reasons)


@pytest.mark.parametrize("limit, member", [(10, "mimetype"), (100, "_manifest.json")])
def test_verify_reads_no_member_over_the_limit(monkeypatch, limit, member):
    monkeypatch.setattr(pack, "MAX_MEMBER", limit, raising=False)
    [reason] = verify(SPEC_DIR / "valid.spec")
    assert reason.startswith(f"{member}: member too large (")


def test_verify_reasons_name_the_defect():
    r = lambda n: verify(SPEC_DIR / f"damaged-{n}.spec")[0]  # noqa: E731
    assert "checksum differs: 31/31-1-1.fr.md" in r("changed-byte")
    assert "31/31-1-1.fr.md" in r("missing-entry")
    assert "31/extra.fr.md" in r("extra-entry")
    assert "compressed" in r("compressed-mimetype")
    assert "first entry" in r("mimetype-second")
    assert "mimetype content" in r("wrong-mimetype")
    assert r("format-1") == "unsupported manifest format: 1 (expected 2)"
    assert "unsafe" in r("entry-dotdot") and "unsafe" in r("entry-backslash")
    assert "not a zip" in r("not-a-zip")
    assert "unreadable zip" in r("corrupt-stream")
    assert "unreadable zip" in r("corrupt-manifest")
    assert "duplicate entry" in r("duplicate-entry")
    assert "second entry" in r("manifest-not-second")
    assert "malformed sha256" in r("uppercase-sha")
    assert r("format-float") == "unsupported manifest format: 2.0 (expected 2)"
    for n in ("empty-component", "absolute-name", "nul-name", "drive-name"):
        assert "unsafe" in r(n), n


@pytest.mark.parametrize("name,bad", [
    ("a/b.md", False), ("a/b:c.md", False), ("ab:c.md", False), ("", True), ("/a", True),
    ("a/../b", True), ("..", True), ("a//b", True), ("a/", True), ("a\\b", True),
    ("a\0b", True), ("a\x01b", True), ("a\x7fb", True), ("C:x", True), ("c:/x", True)])
def test_bad_name_rule(name, bad):
    assert pack._bad_name(name) is bad


def test_pack_reference_verifies_its_output(tmp_path, monkeypatch):
    out = tmp_path / "o.spec"
    monkeypatch.setattr(pack, "verify", lambda p: ["boom"])
    with pytest.raises(ValueError, match="boom"):
        pack_reference(MINI, out, user="u", created=CREATED)
    assert not out.exists()


def test_shared_conformance_files_are_current(tmp_path):
    """The committed files equal what make.py writes (byte for byte), and expected.json is true."""
    expected = make.build(tmp_path)
    committed = {p.name for p in SPEC_DIR.iterdir() if p.name not in ("make.py", "README.md", "__pycache__")}
    assert committed == {p.name for p in tmp_path.iterdir()}
    for p in tmp_path.iterdir():
        assert (SPEC_DIR / p.name).read_bytes() == p.read_bytes(), p.name
    on_disk = json.loads((SPEC_DIR / "expected.json").read_text(encoding="utf-8"))
    assert on_disk == expected
    for name, exp in on_disk.items():
        assert (verify(SPEC_DIR / name) == []) is exp["valid"]
    assert on_disk["valid-order.spec"]["order"] == ["32", "31"] and "order" not in on_disk["valid.spec"]
    for name in ("valid.spec", "valid-order.spec"):
        with zipfile.ZipFile(SPEC_DIR / name) as zf:
            m = json.loads(zf.read("_manifest.json"))
        assert (len(m["articles"]), m.get("order")) == (on_disk[name]["articles"], on_disk[name].get("order"))
    # an order that repeats a code: the package is valid and a reader has no order
    with zipfile.ZipFile(SPEC_DIR / "valid-order-ignored.spec") as zf:
        assert json.loads(zf.read("_manifest.json"))["order"] == ["32", "32"]
    assert on_disk["valid-order-ignored.spec"] == {"valid": True, "articles": 5}
    manifest = json.loads((SPEC_DIR / "valid.manifest.json").read_text(encoding="utf-8"))
    assert len(manifest["articles"]) == on_disk["valid.spec"]["articles"] == 5


def test_cli_pack_and_verify(tmp_path, capsys):
    out = tmp_path / "o.spec"
    assert main(["pack", str(MINI), str(out), "--user", "editor"]) == 0
    assert "5 articles" in capsys.readouterr().out
    assert main(["verify", str(out)]) == 0
    assert capsys.readouterr().out.strip() == "valid: 8 files"
    assert main(["pack", str(MINI), str(out), "--user", "editor"]) == 2
    assert "already exists" in capsys.readouterr().err


def test_cli_pack_takes_the_user_of_the_system(tmp_path, monkeypatch, capsys):
    out = tmp_path / "o.spec"
    monkeypatch.setattr("getpass.getuser", lambda: "someone")
    assert main(["pack", str(MINI), str(out)]) == 0
    with zipfile.ZipFile(out) as zf:
        assert json.loads(zf.read("_manifest.json"))["created_by"] == "someone"

    def unknown():
        raise OSError("no user")

    monkeypatch.setattr("getpass.getuser", unknown)
    capsys.readouterr()
    assert main(["pack", str(MINI), str(tmp_path / "p.spec")]) == 2
    assert "give --user" in capsys.readouterr().err
    assert not (tmp_path / "p.spec").exists()


def test_cli_verify_damaged(capsys):
    assert main(["verify", str(SPEC_DIR / "damaged-changed-byte.spec")]) == 1
    assert "damaged: checksum differs" in capsys.readouterr().out
    assert main(["verify", str(SPEC_DIR / "absent.spec")]) == 2


def test_cli_pack_refuses_project_and_bad_front_matter(tmp_path, capsys):
    src = tmp_path / "lib"
    shutil.copytree(MINI, src)
    (src / "_project.yaml").write_text("code: P1\n")
    assert main(["pack", str(src), str(tmp_path / "o.spec"), "--user", "u"]) == 2
    assert "_project.yaml" in capsys.readouterr().err
    (src / "_project.yaml").unlink()
    (src / "32" / "32.fr.md").write_text("---\n: [\n---\n", encoding="utf-8")
    assert main(["pack", str(src), str(tmp_path / "o.spec"), "--user", "u"]) == 2
    assert "32.fr.md" in capsys.readouterr().err


def test_pack_failure_keeps_a_file_it_did_not_create(tmp_path, monkeypatch):
    """Another process creates ``out`` after the existence check: ``x`` mode fails, the file stays."""
    out = tmp_path / "o.spec"
    real = pack._sha256

    def late(p):
        out.write_bytes(b"precious")
        return real(p)

    monkeypatch.setattr(pack, "_sha256", late)
    with pytest.raises(FileExistsError):
        pack_reference(MINI, out, user="editor")
    assert out.read_bytes() == b"precious"


def test_pack_failure_removes_the_partial_output(tmp_path, monkeypatch):
    out = tmp_path / "o.spec"
    monkeypatch.setattr(pack, "_sha256", lambda p: ("0" * 64, 0))
    real = zipfile.ZipFile.writestr

    def boom(self, zi, data, *a, **k):
        if getattr(zi, "filename", zi) == pack.MANIFEST:
            raise OSError("disk full")
        return real(self, zi, data, *a, **k)

    monkeypatch.setattr(zipfile.ZipFile, "writestr", boom)
    with pytest.raises(OSError):
        pack_reference(MINI, out, user="editor")
    assert not out.exists()
