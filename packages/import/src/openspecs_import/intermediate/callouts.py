# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Callout kinds (``> [!note] Title``) and their labels in the printed languages."""
from __future__ import annotations

__all__ = ["LABELS", "label"]

LABELS = {
    "note": {"fr": "Note", "nl": "Opmerking", "en": "Note"},
    "important": {"fr": "Important", "nl": "Belangrijk", "en": "Important"},
    "warning": {"fr": "Attention", "nl": "Let op", "en": "Warning"},
}


def label(kind: str, lang: str) -> str:
    """Printed label; an unknown kind (an error of ``validate``) prints as written."""
    names = LABELS.get(kind)
    return names.get(lang, names["en"]) if names else kind
