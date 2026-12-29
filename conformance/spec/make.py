# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Write the shared ``.spec`` conformance files of this folder.

    python make.py [OUT_DIR]      (default: the folder of this script)

``valid.spec`` is ``packages/import/tests/fixtures/mini_library`` packed by ``openspecs-import`` with a fixed
creation time; ``valid.manifest.json`` is the exact text of its ``_manifest.json`` (so a
reader needs no zip library to compare); ``valid-order.spec`` is the same library with an ``order``
in its ``_scheme.yaml``; ``valid-order-ignored.spec`` is ``valid.spec`` with an ``order`` in its manifest
that repeats a code, which a reader ignores; ``damaged-<reason>.spec`` are copies of ``valid.spec`` with one
defect each; ``expected.json`` says per file whether it is valid, how many articles it lists and,
when it has one, its ``order``.
The output is byte-for-byte reproducible: ``packages/import/tests/test_pack.py`` regenerates it and
compares.
"""
from __future__ import annotations

import io
import json
import shutil
import struct
import sys
import tempfile
import warnings
import zipfile
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
PACKAGE = HERE.parents[1] / "packages" / "import"
sys.path.insert(0, str(PACKAGE / "src"))

from openspecs_import.pack import MANIFEST, MIMETYPE, pack_reference  # noqa: E402

MINI = PACKAGE / "tests" / "fixtures" / "mini_library"
CREATED = datetime(2026, 12, 15, 9, 0, 0, tzinfo=timezone.utc)
USER = "openspecs-import"
ARTICLE = "31/31-1-1.fr.md"
ORDER = ["32", "31"]  # not the code order
REPEATED = ["32", "32"]  # no list of different codes

Entry = tuple[str, bytes, int]


def read_entries(path: Path) -> list[Entry]:
    with zipfile.ZipFile(path) as zf:
        return [(zi.filename, zf.read(zi), zi.compress_type) for zi in zf.infolist()]


def write_entries(path: Path | io.BytesIO, entries: list[Entry]) -> None:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # zipfile warns about a duplicate name; that is the point
        with zipfile.ZipFile(path, "w") as zf:
            for name, data, ctype in entries:
                zi = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                zi.filename = name  # ZipInfo cuts a name at NUL; keep it whole
                zi.compress_type = ctype
                zi.create_system = 3
                zi.external_attr = 0o644 << 16
                zi.flag_bits |= 0x800
                zf.writestr(zi, data)


def corrupt_stream(entries: list[Entry], name: str) -> bytes:
    """The zip of ``entries`` with the deflate stream of ``name`` made invalid.

    The first byte of the stream becomes 0xFF (final block, reserved block type 3), which no
    inflater accepts; the size, the CRC and the rest of the zip stay untouched.
    """
    buf = io.BytesIO()
    write_entries(buf, entries)
    raw = bytearray(buf.getvalue())
    with zipfile.ZipFile(io.BytesIO(bytes(raw))) as zf:
        zi = zf.getinfo(name)
    assert zi.compress_type == zipfile.ZIP_DEFLATED
    n_name, n_extra = struct.unpack_from("<HH", raw, zi.header_offset + 26)
    raw[zi.header_offset + 30 + n_name + n_extra] = 0xFF
    return bytes(raw)


def _replace(entries: list[Entry], name: str, fn) -> list[Entry]:
    return [(n, fn(d) if n == name else d, c) for n, d, c in entries]


def _flip(data: bytes) -> bytes:
    i = data.index(b"Texte")
    return data[:i] + b"Texto" + data[i + 5:]


def _upper_sha(data: bytes) -> bytes:
    m = json.loads(data)
    sha = next(f["sha256"] for f in m["files"] if f["path"] == ARTICLE)
    return data.replace(sha.encode(), sha.upper().encode(), 1)


def variants(valid: list[Entry]) -> dict[str, list[Entry] | bytes]:
    deflated = zipfile.ZIP_DEFLATED
    return {
        "changed-byte": _replace(valid, ARTICLE, _flip),
        "missing-entry": [e for e in valid if e[0] != ARTICLE],
        "extra-entry": valid + [("31/extra.fr.md", b"extra\n", deflated)],
        "compressed-mimetype": [(n, d, deflated if n == MIMETYPE else c) for n, d, c in valid],
        "mimetype-second": [valid[1], valid[0]] + valid[2:],
        "wrong-mimetype": _replace(valid, MIMETYPE, lambda d: b"application/zip"),
        "format-1": _replace(valid, MANIFEST,  # a format that is not supported
                             lambda d: d.replace(b'"format": 2', b'"format": 1', 1)),
        "entry-dotdot": valid + [("../x.md", b"x\n", deflated)],
        "entry-backslash": valid + [("a\\b.md", b"x\n", deflated)],
        "not-a-zip": b"This is not a zip file.\n",
        "corrupt-stream": corrupt_stream(valid, ARTICLE),
        "corrupt-manifest": corrupt_stream(valid, MANIFEST),
        "duplicate-entry": valid + [valid[2]],
        "manifest-not-second": [valid[0]] + valid[2:] + [valid[1]],
        "uppercase-sha": _replace(valid, MANIFEST, _upper_sha),
        "empty-component": valid + [("a//b.md", b"x\n", deflated)],
        "absolute-name": valid + [("/abs.md", b"x\n", deflated)],
        "nul-name": valid + [("a\0b.md", b"x\n", deflated)],
        "drive-name": valid + [("C:x.md", b"x\n", deflated)],
        "format-float": _replace(valid, MANIFEST,
                                 lambda d: d.replace(b'"format": 2', b'"format": 2.0', 1)),
    }


def pack_with_order(out: Path) -> dict:
    """The library packed with ``ORDER`` in its ``_scheme.yaml``."""
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "library"
        shutil.copytree(MINI, src)
        with open(src / "_scheme.yaml", "a", encoding="utf-8", newline="\n") as fh:
            fh.write(f"order: {json.dumps(ORDER)}\n")
        out.unlink(missing_ok=True)
        return pack_reference(src, out, user=USER, created=CREATED)


def build(out: Path) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    valid_path = out / "valid.spec"
    valid_path.unlink(missing_ok=True)
    manifest = pack_reference(MINI, valid_path, user=USER, created=CREATED)
    valid = read_entries(valid_path)
    (out / "valid.manifest.json").write_bytes(dict((n, d) for n, d, _ in valid)[MANIFEST])
    expected = {"valid.spec": {"valid": True, "articles": len(manifest["articles"])}}
    ordered = pack_with_order(out / "valid-order.spec")
    expected["valid-order.spec"] = {"valid": True, "articles": len(ordered["articles"]), "order": ordered["order"]}
    ignored = _replace(valid, MANIFEST, lambda d: d.replace(
        b'"format": 2,', f'"format": 2,\n  "order": {json.dumps(REPEATED)},'.encode(), 1))
    write_entries(out / "valid-order-ignored.spec", ignored)
    expected["valid-order-ignored.spec"] = {"valid": True, "articles": len(manifest["articles"])}
    for reason, content in variants(valid).items():
        p = out / f"damaged-{reason}.spec"
        if isinstance(content, bytes):
            p.write_bytes(content)
        else:
            write_entries(p, content)
        expected[p.name] = {"valid": False, "articles": 0}
    whole = valid_path.read_bytes()
    (out / "damaged-truncated.spec").write_bytes(whole[: len(whole) // 2])
    expected["damaged-truncated.spec"] = {"valid": False, "articles": 0}
    expected = dict(sorted(expected.items()))
    (out / "expected.json").write_text(
        json.dumps(expected, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    return expected


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE
    print(f"{len(build(target))} files written to {target}")
