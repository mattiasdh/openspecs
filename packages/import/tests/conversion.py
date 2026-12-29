# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The conversion of the text of an article in the intermediate notation, as the tests of ``convert`` see it."""
from openspecs_import import convert
from openspecs_import.article import write_article
from openspecs_import.intermediate.article import parse_article as parse_draft
from openspecs_import.scheme import office_scheme
from openspecs_import.validate import article_files


def convert_article(draft, scheme=None):
    """A draft as an article of format 1.0, and what was done to it."""
    return convert._convert(draft, scheme or office_scheme(), None)[:2]


def import_rows(draft) -> list[tuple[str, str]]:
    """The rows of a draft for ``_import.csv``."""
    return convert._import_rows(draft, convert._measure_plan(draft, office_scheme(), None))


def convert_text(text: str, scheme=None) -> tuple[str, list[convert.Note]]:
    a, notes = convert_article(parse_draft(text), scheme)
    return write_article(a), notes


def review(text: str) -> list[dict]:
    """What a person would look at: whether the measurement was made, why it is doubtful, and what was made of it."""
    plan = convert._convert(parse_draft(text), office_scheme(), {})[2]
    if not plan.check:
        return []
    return [{"state": "open" if plan.kind == "open" else "converted", "reason": plan.check,
             "measurement": "\n".join(convert.write_inline([m]) for m in plan.measures)}]


def convert_folder(root) -> None:
    """Each article of a folder of drafts in place, and the trace of its import."""
    rows = {}
    for path in article_files(root):
        draft = parse_draft(path.read_text(encoding="utf-8"))
        path.write_text(convert_text(path.read_text(encoding="utf-8"))[0], encoding="utf-8", newline="\n")
        if found := import_rows(draft):
            rows[path.relative_to(root).as_posix()] = found
    convert.write_import(root / convert.IMPORT_NAME, rows)
