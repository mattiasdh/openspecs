# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The intermediate model of the importers: its article, reader, writer and printer.

The importers build their articles with ``article``, ``inline`` and ``subsup``. ``convert`` turns such an article into
one of OpenSpecs 1.0 and checks, with ``critic``, ``callouts`` and ``render``, that both print the same. ``validate``
finds with ``subsup`` the texts that are a script here and plain text in OpenSpecs (``W-SCRIPT-OLD``).
This package imports nothing from the rest of ``openspecs_import``, and ``tests/test_intermediate.py`` holds it fixed
by hash.
"""
