# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The scheme of a library or project, its profile with its own ``_scheme.yaml`` over it, and references."""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import yaml

from .article import read_yaml
from .profiles import DEFAULT, KEYS, Profile, check_keys, load_profile, merge, profile_data, profile_fields

__all__ = ["Reference", "Scheme", "check_order", "load_references", "load_scheme", "nature_key", "office_scheme",
           "references"]


_OWN = ("scheme", "edition", "title", "source", "order")
"""What ``_scheme.yaml`` says of the library itself, beside its part of the profile."""


@dataclass
class Scheme(Profile):
    """A profile, and the library it is for."""

    scheme: str = ""
    edition: str = ""


@dataclass(frozen=True)
class Reference:
    key: str
    code: str
    title: str
    date: str
    publisher: str
    link: str


def _build(data: dict) -> Scheme:
    return Scheme(**profile_fields(data), scheme=str(data.get("scheme", "")), edition=str(data.get("edition", "")))


def office_scheme() -> Scheme:
    """The default profile alone."""
    return _build(profile_data(DEFAULT))


def check_order(order: object) -> list[str]:
    """The ``order`` of a ``_scheme.yaml`` as ``read_yaml`` gives it: the codes of the top level, as text."""
    if not isinstance(order, list) or not all(isinstance(c, str) for c in order) or len(set(order)) != len(order):
        raise ValueError("_scheme.yaml: 'order' is not a list of different codes")
    return order


def load_scheme(root: Path, profile: str | Path | None = None) -> Scheme:
    """``root/_scheme.yaml`` over its profile: ``profile`` when given, else the one that the file names
    (``profile: be``, built in or a file beside it), else the default one."""
    path = Path(root) / "_scheme.yaml"
    over = read_yaml(path.read_text(encoding="utf-8")) if path.exists() else {}
    if "extends" in over:
        raise ValueError("_scheme.yaml: 'extends' is for a profile: is 'profile' meant?")
    check_keys(over, "_scheme.yaml", ("profile", *_OWN, *KEYS))
    if "order" in over:
        check_order(over["order"])
    named = over.pop("profile", "")
    over.pop("name", None)
    base = profile_data(profile) if profile else profile_data(named or DEFAULT, Path(root))
    return _build(merge(base, over))


def load_references(root: Path) -> dict[str, Reference]:
    path = Path(root) / "_references.yaml"
    return references(yaml.safe_load(path.read_text(encoding="utf-8")) or {}) if path.exists() else {}


def references(data: dict) -> dict[str, Reference]:
    """The entries of a ``_references.yaml``."""
    out = {}
    for key, v in data.items():
        v = v or {}
        out[str(key)] = Reference(
            str(key), *(str(v.get(f, "")) if v.get(f) is not None else ""
                        for f in ("code", "title", "date", "publisher", "link")))
    return out


_office = lru_cache(maxsize=1)(lambda: load_profile(DEFAULT))


def nature_key(code: str) -> str:
    """The key of a nature in the default profile (``Profile.nature_key``)."""
    return _office().nature_key(code)
