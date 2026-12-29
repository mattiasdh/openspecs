# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Reference ``.spec`` package: a read-only, checksummed zip of one library folder.

Layout: first entry ``mimetype`` (stored, exactly ``application/vnd.aa.spec+zip``), then
``_manifest.json`` (checksums of every file and the article tree), then the files of the
library folder, paths relative with ``/``. Packs are reproducible: fixed zip timestamps,
sorted order, the manifest ``created`` time given by the caller.

``verify`` reads the zip without extracting it and returns the reasons it is damaged.
"""
from __future__ import annotations

import hashlib
import json
import lzma
import re
import zipfile
import zlib
from datetime import datetime, timezone
from pathlib import Path

import yaml

from .article import format_error, read_yaml
from .importers.common import MAX_MEMBER
from .index import _front_matter
from .scheme import check_order
from .validate import article_files

MIMETYPE = "mimetype"
MIMETYPE_TEXT = b"application/vnd.aa.spec+zip"
MANIFEST = "_manifest.json"
FORMAT = 2  # version of the package layout; its articles are in format 1.x
_EPOCH = (1980, 1, 1, 0, 0, 0)
_CHUNK = 1 << 20
_TMP = re.compile(r"\.[0-9a-f]{8}\.tmp$")
_EXCLUDED_DIRS = {"_history"}
_EXCLUDED_FILES = {"_review.csv", "_import.csv"}


def _excluded_file(name: str) -> bool:
    return name.startswith(".") or name.endswith(".lock") or bool(_TMP.search(name)) \
        or name in _EXCLUDED_FILES


def _walk(src: Path) -> list[Path]:
    """Files to pack, sorted by their relative ``/`` path."""
    found: list[tuple[str, Path]] = []
    stack = [src]
    while stack:
        d = stack.pop()
        for p in d.iterdir():
            if p.is_symlink():
                continue
            if p.is_dir():
                if p.name.startswith(".") or p.name in _EXCLUDED_DIRS:
                    continue
                stack.append(p)
            elif p.is_file() and not _excluded_file(p.name):
                found.append((p.relative_to(src).as_posix(), p))
    found.sort(key=lambda t: t[0])
    return [p for _, p in found]


def _sha256(path: Path) -> tuple[str, int]:
    h, n = hashlib.sha256(), 0
    with open(path, "rb") as fh:
        while chunk := fh.read(_CHUNK):
            h.update(chunk)
            n += len(chunk)
    return h.hexdigest(), n


def _zinfo(name: str, compress: int) -> zipfile.ZipInfo:
    zi = zipfile.ZipInfo(name, _EPOCH)
    zi.compress_type = compress
    zi.create_system = 3
    zi.external_attr = 0o644 << 16
    zi.flag_bits |= 0x800  # UTF-8 names
    return zi


def _scheme_meta(src: Path) -> dict:
    f = src / "_scheme.yaml"
    if not f.is_file():
        return {}
    data = yaml.safe_load(f.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else {}


def _order(src: Path) -> list[str]:
    """The ``order`` of ``_scheme.yaml``, its numbers as they are written (``010`` stays ``010``)."""
    return check_order(read_yaml((src / "_scheme.yaml").read_text(encoding="utf-8"))["order"])


def _articles(src: Path) -> list[dict]:
    rows = []
    for f in article_files(src):
        rel = f.relative_to(src).as_posix()
        try:
            meta = _front_matter(f)
            missing = [k for k in ("id", "code", "title") if meta.get(k) in (None, "")]
            if missing:
                raise ValueError(f"front matter lacks {', '.join(missing)}")
            if why := format_error(meta) or ("" if "spec_format" in meta else "no 'spec_format'"):
                raise ValueError(why)
        except (ValueError, yaml.YAMLError, UnicodeDecodeError) as e:
            raise ValueError(f"{rel}: {' '.join(str(e).split())}") from None
        parent = meta.get("parent")
        rows.append({
            "path": rel, "code": str(meta["code"]), "id": str(meta["id"]),
            "parent": None if parent in (None, "") else str(parent),
            "kind": str(meta.get("kind") or ""),
            "lang": str(meta.get("lang") or f.name.rsplit(".", 2)[-2]),
            "title": " ".join(str(meta["title"]).split()),
        })
        rows[-1]["_meta"] = meta
    return rows


def pack_reference(src: Path, out: Path, *, user: str, created: datetime | None = None) -> dict:
    """Pack library folder ``src`` into the reference package ``out``; return the manifest.

    Refuses an existing ``out``, a project folder and an article whose front matter does
    not parse or is not in format 1.x (the message names the file).
    """
    src, out = Path(src), Path(out)
    if not src.is_dir():
        raise ValueError(f"{src}: folder does not exist")
    if (src / "_project.yaml").is_file():
        raise ValueError(f"{src}: a project folder (holds _project.yaml), not a library")
    if out.exists():
        raise ValueError(f"{out}: already exists, not overwritten")
    arts = _articles(src)
    if not arts:
        raise ValueError(f"{src}: no article file (*.md) to pack")
    first = arts[0].pop("_meta")
    for a in arts[1:]:
        a.pop("_meta")
    sm = _scheme_meta(src)
    scheme = str(sm.get("scheme") or first.get("scheme") or "")
    edition = str(sm.get("edition") or first.get("edition") or "")
    title = str(sm.get("title") or f"{scheme} {edition}".strip())
    when = created or datetime.now(timezone.utc)
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    when = when.astimezone(timezone.utc).replace(microsecond=0)

    order = {"order": _order(src)} if "order" in sm else {}

    paths = _walk(src)
    files = []
    for p in paths:
        rel = p.relative_to(src).as_posix()
        if rel in (MIMETYPE, MANIFEST):
            raise ValueError(f"{rel}: reserved name of the package, cannot be packed")
        digest, size = _sha256(p)
        files.append({"path": rel, "sha256": digest, "size": size})
    arts.sort(key=lambda a: (a["path"]))
    manifest = {
        "format": FORMAT, "status": "reference", "title": title, "scheme": scheme,
        "edition": edition, "languages": sorted({a["lang"] for a in arts}), **order,
        "created": when.strftime("%Y-%m-%dT%H:%M:%SZ"), "created_by": user,
        "files": files, "articles": arts,
    }
    blob = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    created_out = False
    try:
        with zipfile.ZipFile(out, "x") as zf:
            created_out = True
            zf.writestr(_zinfo(MIMETYPE, zipfile.ZIP_STORED), MIMETYPE_TEXT)
            zf.writestr(_zinfo(MANIFEST, zipfile.ZIP_DEFLATED), blob)
            for p, f in zip(paths, files):
                zi = _zinfo(f["path"], zipfile.ZIP_DEFLATED)
                with open(p, "rb") as fh, zf.open(zi, "w", force_zip64=f["size"] > 2**31) as dst:
                    while chunk := fh.read(_CHUNK):
                        dst.write(chunk)
        reasons = verify(out)
        if reasons:
            raise ValueError(f"{out}: packed file does not verify: {reasons[0]}")
    except BaseException:
        if created_out:
            out.unlink(missing_ok=True)
        raise
    return manifest


_SHA = re.compile(r"[0-9a-f]{64}")
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def _bad_name(name: str) -> bool:
    """Which entry names are refused (OpenSpecs 1.0, section 11.1)."""
    return (not name or name.startswith("/") or "\\" in name or _CONTROL.search(name) is not None
            or any(part in ("", "..") for part in name.split("/"))
            or re.match(r"^[A-Za-z]:", name) is not None)


def verify(path: Path) -> list[str]:
    """Reasons the ``.spec`` at ``path`` is damaged; empty when valid. The first decides."""
    path = Path(path)
    try:
        zf = zipfile.ZipFile(path)
    except FileNotFoundError:
        return [f"{path}: file does not exist"]
    except (zipfile.BadZipFile, OSError) as e:
        return [f"not a zip file ({' '.join(str(e).split()) or type(e).__name__})"]
    with zf:
        try:
            return _verify(zf)
        except (zipfile.BadZipFile, OSError, EOFError, RuntimeError, NotImplementedError,
                zlib.error, lzma.LZMAError) as e:
            return [f"unreadable zip ({' '.join(str(e).split()) or type(e).__name__})"]


def _too_large(zi: zipfile.ZipInfo) -> str:
    """Why a member is not read into memory; "" when it is."""
    return f"{zi.filename}: member too large ({zi.file_size} bytes)" if zi.file_size > MAX_MEMBER else ""


def _verify(zf: zipfile.ZipFile) -> list[str]:
    infos = zf.infolist()
    if not infos:
        return ["empty zip"]
    for zi in infos:
        if _bad_name(zi.orig_filename) or _bad_name(zi.filename):
            return [f"unsafe entry name: {zi.orig_filename!r}"]
    first = infos[0]
    if first.filename != MIMETYPE:
        return [f"first entry is {first.filename!r}, not {MIMETYPE!r}"]
    if first.compress_type != zipfile.ZIP_STORED:
        return ["mimetype entry is compressed, it must be stored"]
    if reason := _too_large(first):
        return [reason]
    if zf.read(first) != MIMETYPE_TEXT:
        return [f"mimetype content is not {MIMETYPE_TEXT.decode()!r}"]
    names = [zi.filename for zi in infos]
    if len(set(names)) != len(names):
        dup = next(n for n in names if names.count(n) > 1)
        return [f"duplicate entry: {dup}"]
    if MANIFEST not in names:
        return [f"{MANIFEST} is missing"]
    if len(infos) < 2 or infos[1].filename != MANIFEST:
        return [f"second entry is not {MANIFEST}"]
    if reason := _too_large(infos[1]):
        return [reason]
    try:
        manifest = json.loads(zf.read(MANIFEST).decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        return [f"{MANIFEST} does not parse: {' '.join(str(e).split())}"]
    if not isinstance(manifest, dict) or type(manifest.get("format")) is not int \
            or manifest.get("format") != FORMAT:
        got = manifest.get("format") if isinstance(manifest, dict) else None
        return [f"unsupported manifest format: {got!r} (expected {FORMAT})"]
    listed = manifest.get("files")
    if not isinstance(listed, list) or not all(
            isinstance(f, dict) and isinstance(f.get("path"), str)
            and isinstance(f.get("sha256"), str) and isinstance(f.get("size"), int)
            for f in listed):
        return ["manifest 'files' is not a list of {path, sha256, size}"]
    by_path = {f["path"]: f for f in listed}
    if len(by_path) != len(listed):
        return ["manifest lists a path twice"]
    for f in listed:
        if _bad_name(f["path"]):
            return [f"unsafe manifest path: {f['path']!r}"]
        if not _SHA.fullmatch(f["sha256"]):
            return [f"malformed sha256 for {f['path']}: {f['sha256']!r}"]
    entries = set(names) - {MIMETYPE, MANIFEST}
    missing = sorted(set(by_path) - entries)
    if missing:
        return [f"entry missing from the zip: {m}" for m in missing]
    extra = sorted(entries - set(by_path))
    if extra:
        return [f"entry not in the manifest: {x}" for x in extra]
    reasons = []
    for rel in sorted(by_path):
        want = by_path[rel]
        h, n = hashlib.sha256(), 0
        with zf.open(rel) as fh:
            while chunk := fh.read(_CHUNK):
                h.update(chunk)
                n += len(chunk)
                if n > want["size"]:
                    break
        if n != want["size"]:
            reasons.append(f"size differs: {rel}")
        elif h.hexdigest() != want["sha256"]:
            reasons.append(f"checksum differs: {rel}")
    return reasons
