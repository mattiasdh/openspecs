# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Profiles: what the check *ready* asks of an article, and the names it knows (OpenSpecs 1.0, section 10).

A profile is a YAML file; every key is optional::

    name: be
    extends: be                    # a built-in name, or a file beside this one
    main_lang: fr
    rubrics: {scope: {fr: Description, nl: Omschrijving}, help: {fr: Aide, print: false}}
    measure_labels: {unit: {fr: Unité de mesure, nl: Meeteenheid}}  # before what a measurement prints: unit, method, nature
    units: {m2: {fr: m², nl: m²}}
    natures: {QF: {fr: QF, nl: FH}}
    unit_aliases: {pc: st}         # other codes of a unit or nature, read as its key
    nature_aliases: {FH: QF}
    classification_systems: [SfB]
    required_front_matter: [id, title]
    block_id: b[0-9]+              # regular expression of the whole id; without it any form is good
    callouts: {note: {fr: Note, nl: Opmerking}}
    allow_unkeyed_rubrics: false
    levels: {W-LINK: "off"}        # code -> error, warning, info or off

``extends`` merges mappings key by key, at every depth, and lists by union; ``_scheme.yaml`` of a library or
project is merged over its profile the same way (``scheme.load_scheme``). A key that is not one of these, nor
starts with ``x-``, is an error. Built in: ``be`` (Belgian practice)
and ``aa`` (the additions of one office to ``be``).
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from difflib import get_close_matches
from importlib import resources
from pathlib import Path

from .article import read_yaml
from .issues import CODES, FIXED, LEVELS

__all__ = ["BUILT_IN", "DEFAULT", "KEYS", "Profile", "check_keys", "load_profile", "merge", "profile_data", "profile_fields"]

BUILT_IN = ("aa", "be")
DEFAULT = "aa"

_MAPPINGS = ("rubrics", "measure_labels", "units", "natures", "unit_aliases", "nature_aliases", "callouts", "levels")
_LISTS = ("classification_systems", "required_front_matter")
KEYS = ("name", "main_lang", "block_id", "allow_unkeyed_rubrics", *_MAPPINGS, *_LISTS)


def _nearest(word: str, known) -> str:
    near = get_close_matches(word.lower(), known, 1)
    return f": is '{near[0]}' meant?" if near else f" (known: {', '.join(known)})"


def check_keys(data: dict, what: str, known) -> None:
    """``ValueError`` for a key of a profile or scheme that is not known: it would change nothing, unnoticed."""
    for k in data:
        if k not in known and not k.startswith("x-"):
            raise ValueError(f"{what}: unknown key '{k}'{_nearest(k, known)}")


def _key(code: str, table: dict, aliases: dict, what: str) -> str:
    if (code := code.strip()) in table:  # as it is written before any case: a unit may differ in that alone
        return code
    try:
        return ({k.upper(): v for k, v in aliases.items()} | {k.upper(): k for k in table})[code.upper()]
    except KeyError:
        raise KeyError(f"unknown {what} code: {code!r}") from None


@dataclass
class Profile:
    name: str = ""
    main_lang: str = ""
    rubrics: dict[str, dict] = field(default_factory=dict)
    measure_labels: dict[str, dict] = field(default_factory=dict)
    units: dict[str, dict] = field(default_factory=dict)
    natures: dict[str, dict] = field(default_factory=dict)
    unit_aliases: dict[str, str] = field(default_factory=dict)
    nature_aliases: dict[str, str] = field(default_factory=dict)
    classification_systems: list[str] = field(default_factory=list)
    required_front_matter: list[str] = field(default_factory=list)
    block_id: str = ""
    callouts: dict[str, dict] = field(default_factory=dict)
    allow_unkeyed_rubrics: bool = False
    levels: dict[str, str] = field(default_factory=dict)

    def nature_key(self, code: str) -> str:
        """The key of a nature written as its key or as an alias, in any case. ``KeyError`` for another code."""
        return _key(code, self.natures, self.nature_aliases, "nature")

    def unit_key(self, code: str) -> str:
        """The same for a unit."""
        return _key(code, self.units, self.unit_aliases, "unit")

    def callout_label(self, kind: str, lang: str) -> str:
        """The printed label of a callout kind, written in any case; the kind itself when it has none."""
        names = self.callouts.get(kind.lower()) or {}
        return names.get(lang) or names.get("en") or kind


def merge(under: dict, over: dict) -> dict:
    """``over`` laid on ``under``: mappings key by key, lists by union, any other value replaced. An empty
    value of ``over`` where ``under`` has a mapping or list changes nothing."""
    out = dict(under)
    for k, v in over.items():
        was = out.get(k)
        if isinstance(was, (dict, list)) and v in ("", None):
            continue
        if isinstance(was, dict) and isinstance(v, dict):
            out[k] = merge(was, v)
        elif isinstance(was, list) and isinstance(v, list):
            out[k] = was + [x for x in v if x not in was]
        else:
            out[k] = v
    return out


def profile_data(name_or_path, beside: Path | None = None, seen: tuple = ()) -> dict:
    """The data of a profile with those it extends below it. ``beside``: the folder of the file that names it."""
    if name_or_path in BUILT_IN:
        source = resources.files("openspecs_import").joinpath(f"data/profiles/{name_or_path}.yaml")
        where, folder = str(name_or_path), None
    else:
        source = (beside or Path()) / name_or_path
        where, folder = str(source.resolve()), source.parent
        if not source.is_file():
            raise ValueError(f"profile {str(name_or_path)!r}: neither built in ({', '.join(BUILT_IN)}) nor a file"
                             + (f": is '{near[0]}' meant?" if (near := get_close_matches(str(name_or_path).lower(), BUILT_IN, 1)) else ""))
    if where in seen:
        raise ValueError(f"profile {str(name_or_path)!r} extends itself")
    data = read_yaml(source.read_text(encoding="utf-8"))
    check_keys(data, f"profile {str(name_or_path)!r}", ("extends", *KEYS))
    parent = data.pop("extends", "")
    data.setdefault("name", Path(name_or_path).stem)
    return merge(profile_data(parent, folder, (*seen, where)), data) if parent else data


def profile_fields(data: dict) -> dict:
    """The fields of a ``Profile`` from its data. ``ValueError`` for a value of the wrong kind."""
    out: dict = {"name": data.get("name") or "", "main_lang": data.get("main_lang") or "", "block_id": data.get("block_id") or ""}
    for k in _MAPPINGS + _LISTS:
        kind = dict if k in _MAPPINGS else list
        out[k] = data.get(k) or kind()
        if not isinstance(out[k], kind):
            raise ValueError(f"profile: '{k}' must be a {'mapping' if kind is dict else 'list'}")
    for k in ("rubrics", "measure_labels", "units", "natures", "callouts"):
        out[k] = {key: v or {} for key, v in out[k].items()}
        for key, v in out[k].items():
            if not isinstance(v, dict):
                raise ValueError(f"profile: '{k}.{key}' must be a mapping of languages")
    out["callouts"] = {k.lower(): v for k, v in out["callouts"].items()}
    out["allow_unkeyed_rubrics"] = data.get("allow_unkeyed_rubrics") is True
    try:
        re.compile(out["block_id"])
    except re.error as e:
        raise ValueError(f"profile: 'block_id' is no regular expression: {e}") from None
    for code, level in out["levels"].items():
        if code not in CODES or level not in LEVELS:
            raise ValueError(f"profile: levels: {code}: {level}: a known code, and one of {', '.join(LEVELS)}")
        if code in FIXED:
            raise ValueError(f"profile: levels: the level of {code} cannot be changed: the file is not read")
    return out


def load_profile(name_or_path) -> Profile:
    """A built-in profile by its name, or one from a file."""
    return Profile(**profile_fields(profile_data(name_or_path)))
