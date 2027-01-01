# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2027 Mattias D'Hooghe
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

# The YAML of the examples is in block style (format, section 11.2): StrictYAML, which refuses flow style, reads it.
from pathlib import Path

import pytest
import strictyaml

REPO = Path(__file__).resolve().parents[3]
EXAMPLES = REPO / 'examples'
CASES = REPO / 'conformance' / 'elements'

ARTICLES = sorted(EXAMPLES.rglob('*.md'))
FILES = sorted(EXAMPLES.rglob('_*.yaml')) + [next(CASES.glob(f'{n}-*')) / '_elements.yaml' for n in ('002', '201')]


def front_matter(path):
    """The YAML between the first two lines of three hyphens; None where the file has none."""
    lines = path.read_text(encoding='utf-8-sig').splitlines()
    if not lines or lines[0] != '---':
        return None
    return '\n'.join(lines[1:lines.index('---', 1)]) + '\n'


def name(path):
    return path.relative_to(REPO).as_posix()


@pytest.mark.parametrize('path', [p for p in ARTICLES if front_matter(p)], ids=name)
def test_front_matter(path):
    strictyaml.load(front_matter(path))


@pytest.mark.parametrize('path', FILES, ids=name)
def test_yaml_file(path):
    strictyaml.load(path.read_text(encoding='utf-8-sig'))
