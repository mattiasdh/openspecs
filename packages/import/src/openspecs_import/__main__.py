# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Command line: ``openspecs-import <command>`` (or ``python -m openspecs_import <command>``).

Exit codes: 0 done, 1 done but with errors in the issues printed, 2 bad input
(missing file or folder, unreadable file, refused operation), printed as one line
on stderr.
"""
from __future__ import annotations

import argparse
import getpass
import json
import os
import sys
import zipfile
from collections import Counter
from pathlib import Path

import yaml

from .validate import CHECKS, article_files, validate_tree


class UsageError(Exception):
    """Bad input reported as one line, exit code 2."""


def _print_issues(issues) -> int:
    """Print issues and the summary line; return 1 if any is an error."""
    for i in issues:
        line = "-" if i.line is None else i.line
        print(f"{i.level} {i.code} {i.path}:{line} {i.message}")
    errors = sum(1 for i in issues if i.level == "error")
    print(f"{errors} errors, {len(issues) - errors} warnings")
    return 1 if errors else 0


def _check(args) -> int:
    root = Path(args.root)
    if not root.exists():
        raise UsageError(f"{root}: file or folder does not exist")
    files = article_files(root)
    if not files:
        raise UsageError(f"{root}: no article file (*.md) to check")
    issues = validate_tree(root, args.level, args.profile)
    print(f"{len(files)} files checked")
    return _print_issues(issues)


def _print_report(report, what: str) -> None:
    print(what)
    reasons = Counter(r["reason"] for r in report.review)
    print(f"{len(report.review)} review rows in _review.csv")
    for reason, n in sorted(reasons.items(), key=lambda kv: (-kv[1], kv[0])):
        print(f"  {n:6d}  {reason}")


def _cctb(args) -> int:
    from .importers.doca import import_doca

    report = import_doca(Path(args.zip), Path(args.out), args.edition, tomes=args.tome or None)
    _print_report(report, f"{report.articles} articles written to {args.out} "
                          f"({report.placeholders} '-' placeholders skipped; tomes: {', '.join(report.tomes)})")
    return 0


def _bbw(args) -> int:
    from .importers.bbw import import_bbw

    report = import_bbw(Path(args.zip), Path(args.xlsx), Path(args.out), args.edition, parts=args.part or None)
    _print_report(report, f"{report.articles} articles written to {args.out} (parts: {', '.join(report.tomes)})")
    return 0


def _index(args) -> int:
    from .index import build_index

    root = Path(args.root)
    if not root.is_dir():
        raise UsageError(f"{root}: folder does not exist")
    files = article_files(root)
    if not files:
        raise UsageError(f"{root}: no article file (*.md) to index")
    print(f"{build_index(root)} written, {len(files)} articles")
    return 0


def _user_name() -> str:
    """The name of the user as the system knows it."""
    try:
        name = getpass.getuser()
    except (OSError, KeyError, ImportError):  # ImportError: before Python 3.13, where there is no ``pwd``
        name = ""
    if not name:
        raise UsageError("the system gives no user name: give --user")
    return name


def _pack(args) -> int:
    from .pack import pack_reference

    src, out = Path(args.src), Path(args.out)
    if not src.is_dir():
        raise UsageError(f"{src}: folder does not exist")
    if (src / "_project.yaml").is_file():
        raise UsageError(f"{src}: a project folder (holds _project.yaml), not a library")
    if out.exists():
        raise UsageError(f"{out}: already exists, not overwritten")
    user = args.user or _user_name()
    m = pack_reference(src, out, user=user)
    print(f"{out} written, {len(m['files'])} files, {len(m['articles'])} articles")
    return 0


def _verify(args) -> int:
    from .pack import verify

    path = Path(args.file)
    if not path.is_file():
        raise UsageError(f"{path}: file does not exist")
    reasons = verify(path)
    if reasons:
        for r in reasons:
            print(f"damaged: {r}")
        return 1
    with zipfile.ZipFile(path) as zf:
        n = len(json.loads(zf.read("_manifest.json"))["files"])
    print(f"valid: {n} files")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="openspecs-import")
    sub = parser.add_subparsers(dest="command", required=True)

    b = sub.add_parser("bbw", help="import the BBW (zip of DOCX files and XLSX article list) into a folder")
    b.add_argument("zip")
    b.add_argument("xlsx")
    b.add_argument("out", metavar="folder")
    b.add_argument("--edition", required=True, help='BBW edition, e.g. "2025.0"')
    b.add_argument("--part", action="append", help="import only this part (Deel number, 0-9); repeatable")
    b.set_defaults(func=_bbw)
    d = sub.add_parser("cctb", help="import the CCTB (DOCA zip) into a folder")
    d.add_argument("zip")
    d.add_argument("out", metavar="folder")
    d.add_argument("--edition", required=True, help='CCTB edition, e.g. "01.13"')
    d.add_argument("--tome", action="append", help="import only this tome (T7, TA, ...); repeatable")
    d.set_defaults(func=_cctb)

    c = sub.add_parser("check", help="check an article file or a folder of articles")
    c.add_argument("root", metavar="path")
    c.add_argument("--level", choices=CHECKS, default="ready",
                   help="readable: is the notation well formed; ready: also, is the clause complete (default)")
    c.add_argument("--profile", metavar="NAME|FILE",
                   help="the rules of ready, instead of those _scheme.yaml names (built in: aa, the default, and be)")
    c.set_defaults(func=_check)

    ix = sub.add_parser("index", help="rebuild _index.csv, e.g. after corrections by hand")
    ix.add_argument("root", metavar="folder")
    ix.set_defaults(func=_index)

    pk = sub.add_parser("pack", help="pack a library folder as a read-only .spec package")
    pk.add_argument("src", metavar="folder", help="library folder (an imported edition)")
    pk.add_argument("out", metavar="file.spec", help="package to write (must not exist)")
    pk.add_argument("--user", help="name recorded as the creator of the package (default: the user of the system)")
    pk.set_defaults(func=_pack)
    vf = sub.add_parser("verify", help="check a .spec package: structure, names and checksums")
    vf.add_argument("file")
    vf.set_defaults(func=_verify)

    for stream in (sys.stdout, sys.stderr):  # a cp1252 console or pipe: replace, never fail
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError, OSError):
            pass
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except UsageError as e:
        print(f"error: {e}", file=sys.stderr)
    except (ValueError, OSError, KeyError, TypeError, SyntaxError, yaml.YAMLError,
            zipfile.BadZipFile) as e:
        msg = " ".join(str(e).split()) or type(e).__name__
        print(f"error: {type(e).__name__}: {msg}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
