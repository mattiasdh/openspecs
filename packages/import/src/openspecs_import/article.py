# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Article files of the clause format (OpenSpecs 1.0, sections 3 and 4).

One Markdown file per article and language: YAML front matter between two ``---`` lines, then the
body, whose model, reader and treatment of edits ``blocks`` describes::

    ---
    <YAML front matter>
    ---

    ## Title {#key}

    Paragraph text with inline notation. ^b1

    - list item ^b2
        - item in it ^b3

    :::variant#v1 label="Label" default

    Text inside a variant. ^b4

    :::

``write_article(parse_article(s)) == s`` for every ``s`` with LF line ends; CRLF is read as LF, and
written as LF. An article without source, or the edited part of one, is written in canonical form.

Every scalar of the front matter is read as text, ``true`` and ``false`` excepted (``01.10``, ``yes``
and ``~`` stay as they stand; an empty value is the empty text); when written, every string that a
standard YAML tool would read as a number, date or boolean is quoted (``'01.10'``), so Obsidian, PyYAML
and yq see the same values. A new front matter has its known keys in the order of ``KNOWN_KEYS``, then
``source_*``, then the others as they come. When ``meta`` was edited, only the keys whose value changed are
written anew, a new known key behind those that go before it; the lines of the others stay, comments included.
A first line ``---`` that no second one closes is a rule, not front matter, and so are two such lines
with something between them that is no mapping. A key given twice is an error.

Writing a paragraph, item or heading: ``raw`` is written verbatim when ``segments`` equals
``parse_inline(raw)`` or when only ``raw`` was changed since parsing; ``write_inline(segments)`` is
written when only ``segments`` was changed (e.g. a selection). If both were changed and disagree,
``ValueError`` is raised.

The parser checks structure only; key names, rubric order and id uniqueness are left to the
validator.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Iterator

import yaml

from .blocks import ArticleError, Block, Div, Quote, Rubric, Source, read_body
from .inline import Choice, Fill, Measure, Prop, Segment, iter_segments, parse_inline
from .scan import table_cells
from .writer import write_body

__all__ = [
    "Article", "ArticleError", "Block", "Div", "KNOWN_KEYS", "Quote", "Rubric", "SPEC_FORMAT", "check_format", "ensure_block_ids", "new_id", "new_measure_id",
    "format_error", "front_matter", "has_nested_front_matter", "load_article", "parse_article", "read_front_matter",
    "read_yaml", "save_article", "segments_of", "split_article", "write_article",
]

SPEC_FORMAT = "1.0"
NESTED = "front matter that is not of format 1.0: a link as a mapping, a key 'measure' or classifications as mappings"

KNOWN_KEYS = (
    "spec_format", "id", "scheme", "edition", "code", "parent", "title", "kind", "lang", "main_lang", "classifications",
    "translates_lang", "translates_version", "project", "project_lot", "project_number", "project_number_manual",
    "project_status", "base_scheme", "base_edition", "base_code", "base_id", "base_commit", "base_version")
"""The keys of the format, in writing order; ``source_*`` (the trace of an import) follows them."""


@dataclass
class Article:
    meta: dict
    rubrics: list[Rubric] = field(default_factory=list)
    path: Path | None = None
    # line where a comment opens that is never closed: it hides the rest of the article
    open_comment: int | None = field(default=None, compare=False)
    _front: Source | None = field(default=None, compare=False, repr=False)  # the front matter as read
    _end: int = field(default=0, compare=False, repr=False)  # where the last piece of the source ends

    def blocks(self) -> Iterator[Block]:
        for r in self.rubrics:
            for it in r.items:
                if isinstance(it, Div):
                    yield from it.blocks
                else:
                    yield it

    def divs(self) -> Iterator[Div]:
        for r in self.rubrics:
            for it in r.items:
                if isinstance(it, Div):
                    yield it

    def _segments(self, cls):
        for b in self.blocks():
            for s in segments_of(b):
                if isinstance(s, cls):
                    yield s

    def choices(self) -> Iterator[Choice]:
        """The choices of the text, table cells included; one of a table is a copy, an edit of it is not written."""
        return self._segments(Choice)

    def props(self) -> Iterator[Prop]:
        """Property definitions (``{prop#p3: ...}``); ``{prop#p3}`` refs excluded."""
        return self._segments(Prop)

    def block_ids(self) -> list[str]:
        return [b.id for b in self.blocks() if b.id is not None]


def segments_of(b: Block) -> list[Segment]:
    """The inline notation of a block, that of a table too, whose cells the block keeps as text only."""
    if b.kind != "table":
        return b.segments
    return [s for row in b.raw.split("\n") for cell, _ in table_cells(row)
            for s in parse_inline(cell, lambda sign: True, table=True)]


# --- front matter -----------------------------------------------------------------


def has_nested_front_matter(meta: dict) -> bool:
    """Whether front matter has a form that format 1.0 does not have: a link as a mapping, a ``measure`` key, or
    classifications as mappings."""
    classes = meta.get("classifications")
    return (any(isinstance(meta.get(k), dict) for k in ("project", "base", "translates", "source")) or "measure" in meta
            or isinstance(classes, list) and any(isinstance(c, dict) for c in classes))


def format_error(meta: dict) -> str | None:
    """Why an article with this front matter is not read: nested front matter, or another major version."""
    if has_nested_front_matter(meta):
        return NESTED
    version = meta.get("spec_format", SPEC_FORMAT)
    if not (isinstance(version, str) and re.fullmatch(r"1(?:\.\d+)*", version)):
        return f"spec_format {version!r} is not read, only 1.x"
    return None


def check_format(meta: dict) -> None:
    """``ArticleError`` for front matter in a format that is not read."""
    if why := format_error(meta):
        raise ArticleError(why, 1)


def _rank(key: str) -> int:
    if key in KNOWN_KEYS:
        return KNOWN_KEYS.index(key)
    return len(KNOWN_KEYS) + (0 if key.startswith("source_") else 1)


_Loader = getattr(yaml, "CSafeLoader", yaml.SafeLoader)  # the one in C where PyYAML has it


class _MetaDumper(yaml.SafeDumper):
    """Quotes every string that a YAML 1.1 or 1.2 resolver would read as non-string.

    PyYAML's own resolvers cover YAML 1.1 (numbers, timestamps, yes/no/on/off,
    null); the extra one below adds what only 1.2 / other tools read as
    non-string (``1e3``, ``0o17``, ``.inf``, ``y``/``n``).
    """


_MetaDumper.add_implicit_resolver(
    "tag:openspecs,2026:non-string",
    re.compile(
        r"^(?:[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?"
        r"|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|[yYnN])$"
    ),
    list("-+.0123456789yYnN"),
)


# an empty value reads as the empty text
_MetaDumper.add_representer(type(None), lambda dumper, _: dumper.represent_str(""))


_FIRST = re.compile(r"\ufeff?---[ \t]*$", re.M)
_FENCE = re.compile(r"^---[ \t]*$", re.M)


_KEY_LINE = re.compile(r"""^(?:"[^"\n]*"|'[^'\n]*'|\w[^:\n]*):(?:[ \t]|$)""", re.M)


def _compose(text: str) -> yaml.Node | None:
    try:
        return yaml.compose(text, Loader=_Loader)
    except RecursionError:
        raise yaml.YAMLError("nested too deep") from None


def _value(node: yaml.Node, done: dict[int, object], first: int = 2):
    """The value of a YAML node: text, true or false, a list or a mapping. ``first``: the line of the
    file where the YAML starts."""
    if isinstance(node, yaml.ScalarNode):
        return node.value == "true" if not node.style and node.value in ("true", "false") else node.value
    if id(node) in done:  # an alias
        if done[id(node)] is None:
            raise ArticleError("front matter holds itself", node.start_mark.line + first)
        return done[id(node)]
    done[id(node)] = None
    if isinstance(node, yaml.SequenceNode):
        out = [_value(x, done, first) for x in node.value]
    else:
        out = {}
        for k, v in node.value:
            line = k.start_mark.line + first
            if not isinstance(k, yaml.ScalarNode):
                raise ArticleError("a front matter key must be text", line)
            if k.value in out:
                raise ArticleError(f"front matter key {k.value!r} given twice", line)
            out[k.value] = _value(v, done, first)
    done[id(node)] = out
    return out


def _read_meta(text: str) -> dict | None:
    """The values of a front matter, ``text`` being what stands between its two lines; None when
    that is no mapping, so that the two lines are rules."""
    try:
        node = _compose(text)
    except yaml.YAMLError as e:
        if not _KEY_LINE.search(text):
            return None
        mark = getattr(e, "problem_mark", None)
        last = text.count("\n") + 1
        raise ArticleError(f"front matter is not valid YAML: {e}", min(2 + mark.line, last) if mark is not None else 1) from e
    if not text.strip():
        return {}
    if not isinstance(node, yaml.MappingNode) or any(not isinstance(k, yaml.ScalarNode) for k, _ in node.value):
        return None
    return _value(node, {})


def read_yaml(text: str) -> dict:
    """A YAML file of OpenSpecs (profile, scheme) with its values as in front matter: text, true or false,
    lists and mappings. ``off`` and ``01.10`` stay as they are written."""
    node = _compose(text)
    if node is None or isinstance(node, yaml.ScalarNode) and not node.value:
        return {}
    if not isinstance(node, yaml.MappingNode):
        raise ArticleError("not a mapping", node.start_mark.line + 1)
    return _value(node, {}, 1)


def _split_front_matter(text: str) -> tuple[str | None, int]:
    """``(what stands between the two lines, offset of the body)``; None without front matter."""
    first = _FIRST.match(text)
    if first is None or (last := _FENCE.search(text, first.end())) is None:
        return None, 1 if text.startswith("\ufeff") else 0
    return text[first.end() + 1 : last.start()], min(last.end() + 1, len(text))


def split_article(text: str) -> tuple[dict | None, str]:
    """``(front matter, the text after it)`` of an article, LF line ends; None for a text without front matter."""
    source, start = _split_front_matter(text)
    meta = None if source is None else _read_meta(source)
    return meta, text.removeprefix("\ufeff") if meta is None else text[start:]


def read_front_matter(path) -> dict | None:
    """The front matter of an article file, None when it has none; the text after it is not read."""
    return split_article(Path(path).read_text(encoding="utf-8"))[0]


def front_matter(meta: dict) -> str:
    """The front matter of a new article, its two lines included; nothing without a key."""
    return f"---\n{_dump_meta(meta)}---\n" if meta else ""


def _dump_meta(meta: dict) -> str:
    meta = {k: meta[k] for k in sorted(meta, key=_rank)}
    return yaml.dump(meta, Dumper=_MetaDumper, sort_keys=False, allow_unicode=True, width=10**9)


def _same(a, b) -> bool:
    return type(a) is type(b) and a == b


def _keys(old: dict, meta: dict) -> list[str]:
    """The keys of ``meta`` in the order to write them: those of ``old`` as they stand, a new known key
    behind the last of those that go before it, any other at the end."""
    keys = [k for k in old if k in meta]
    for k in meta:
        if k in old:
            continue
        at = len(keys)
        if k in KNOWN_KEYS:
            rank = _rank(k)
            known = [(_rank(x), n) for n, x in enumerate(keys) if x in KNOWN_KEYS]
            before = [x for x in known if x[0] < rank]
            at = max(before)[1] + 1 if before else min((n for _, n in known), default=at)
        keys.insert(at, k)
    return keys


# the blank lines and comments between a value and the next key; an indented ``#`` may belong to the value
_AFTER_VALUE = re.compile(r"(?:^(?:[ \t]*|#[^\n]*)\n)*\Z", re.M)


def _edit_meta(source: str, old: dict, meta: dict) -> str:
    """The front matter ``source``, which holds ``old``, with the values of ``meta``."""
    node = _compose(source)
    starts = [k.start_mark.line for k, _ in node.value] if node is not None else []
    if not starts or node.flow_style or len(starts) != len(old) or len(set(starts)) != len(starts):
        return _dump_meta(meta)
    lines = source.splitlines(keepends=True)
    beside = {}  # a comment on the line of a value
    for k, (_, v) in zip(old, node.value):
        rest = lines[v.end_mark.line][v.end_mark.column :] if v.start_mark.line == v.end_mark.line < len(lines) else ""
        beside[k] = rest.rstrip() if re.match(r"[ \t]+#", rest) else ""
    own = {k: "".join(lines[a:b]) for k, a, b in zip(old, starts, [*starts[1:], len(lines)])}
    head = "".join(lines[: starts[0]])
    behind = {k: _AFTER_VALUE.search(x)[0] for k, x in own.items()}
    before = None  # the key above that stays: the comments under a key that goes stand behind it
    for k in old:
        if k in meta:
            before = k
        elif "#" in behind[k]:
            if before is None:
                head += behind[k]
            else:
                own[before] += behind[k]
                behind[before] += behind[k]
    text = head
    for k in _keys(old, meta):
        v = meta[k]
        if k in own and _same(old[k], v):
            text += own[k]
            continue
        new = _dump_meta({k: v})
        if new.count("\n") == 1:
            new = new[:-1] + beside.get(k, "") + "\n"
        text += new + behind.get(k, "")
    try:
        return text if _read_meta(text) == meta else _dump_meta(meta)
    except ArticleError:
        return _dump_meta(meta)


def _front_text(a: Article) -> str:
    """The front matter to write, its two lines included; as it was read when nothing changed."""
    if a._front is None:
        return front_matter(a.meta)
    head = a._front.text[: a._front.end]
    source = _split_front_matter(a._front.text)[0] if head.strip("\ufeff") else None
    old = {} if source is None else _read_meta(source)
    if old == a.meta and list(old) == list(a.meta):
        return head
    bom = "\ufeff" if head.startswith("\ufeff") else ""
    if not a.meta:
        return bom
    return f"{bom}---\n{_dump_meta(a.meta) if source is None else _edit_meta(source, old, a.meta)}---\n"


# --- reading and writing ------------------------------------------------------------


def parse_article(text: str) -> Article:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    source, start = _split_front_matter(text)
    meta = {} if source is None else _read_meta(source)
    if meta is None:
        meta, start = {}, 1 if text.startswith("\ufeff") else 0
    front = Source(text, 0, 0)
    front.end = start
    rubrics, open_comment, end = read_body(text, start)
    return Article(meta, rubrics, None, open_comment, front, end)


def write_article(a: Article) -> str:
    head = _front_text(a)
    front, text = a._front, None
    if front is not None:
        text = front.text
        if bool(text[: front.end].strip("\ufeff")) != bool(head.strip("\ufeff")):
            front = None  # front matter that came or went: the first block has a new neighbour
    out = write_body(a.rubrics, head, front, text, a._end)
    if head.strip("\ufeff") or not out.startswith("---", len(head)) or out == text:
        return out
    try:  # without front matter, the first two rules must not be read as one
        source, _ = _split_front_matter(out)
        clear = source is None or _read_meta(source) is None
    except ArticleError:
        clear = False
    return out if clear else head + "\n" + out[len(head) :]


# --- files and ids ----------------------------------------------------------------


def load_article(path) -> Article:
    """The article of a file. ``ArticleError`` too for one in a format that is not read (``format_error``)."""
    path = Path(path)
    a = parse_article(path.read_text(encoding="utf-8"))
    check_format(a.meta)
    a.path = path
    return a


def save_article(a: Article, path=None) -> None:
    path = Path(path) if path is not None else a.path
    if path is None:
        raise ValueError("save_article: no path given and article has none")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(write_article(a))


def _next_number(prefix: str, used: Iterable[str]) -> int:
    """The number after the highest of ``used`` with ``prefix``; one of more than nine digits does not count."""
    return max((int(m[1]) for i in used if (m := re.fullmatch(prefix + r"0*([0-9]{1,9})", i))), default=0) + 1


def _block_names(a: Article) -> list[str]:
    """The ids after a ``^``: of the blocks, quotes and rubrics."""
    return a.block_ids() + [q.id for b in a.blocks() for q in b.quote if q.id] + [r.id for r in a.rubrics if r.id]


def new_measure_id(a: Article, used: Iterable[str] = ()) -> str:
    """The id of a new measurement: ``pm1``, ``pm2``... in a project, ``m1``, ``m2``... in a library, after
    the highest one. ``used``: ids to avoid too, as those that its base has or that it had before."""
    prefix = "pm" if a.meta.get("project") else "m"
    return f"{prefix}{_next_number(prefix, [*_block_names(a), *(m.id for m in a._segments(Measure)), *used])}"


_LETTER = {"variant": "v", "optional": "x", "choice": "c", "fill": "f", "prop": "p"}


def new_id(a: Article, kind: str, used: Iterable[str] = ()) -> str:
    """The id of a new ``variant``, ``optional`` part, ``choice``, ``fill`` or ``prop``: ``pv1``, ``px1``, ``pc1``, ``pf1``,
    ``pp1`` in a project, which no library uses, else ``v1``, ``x1``, ``c1``, ``f1``, ``p1``; after the highest one. ``used`` as for
    ``new_measure_id``."""
    prefix = ("p" if a.meta.get("project") else "") + _LETTER[kind]
    here = [s.id for b in a.blocks() for s in iter_segments(segments_of(b)) if isinstance(s, (Choice, Fill, Prop))]
    return f"{prefix}{_next_number(prefix, [*(d.id for d in a.divs()), *here, *used])}"


def ensure_block_ids(a: Article, used: Iterable[str] = ()) -> list[str]:
    """Give an id to each block that can carry one and has none, in file order (comments, rules, footnotes,
    link definitions and items without text carry none).

    A block needs no id. This is used when a translation of the article is made, so that both files name their
    blocks alike; one block that a link is to point to may get its id by hand.

    In a library ``b<max+1>``, ``b<max+2>``..., in a project ``p<max+1>``...: a base article never uses ``p``,
    so that a comparison takes no block of a project for one of the base. There the block of a measurement
    added by the project (``pm1``) gets the id of that. Existing ids are never changed; ``used`` as for
    ``new_measure_id``. Returns the new ids.
    """
    project = bool(a.meta.get("project"))
    prefix = "p" if project else "b"
    taken = {*_block_names(a), *used}
    n = _next_number(prefix, taken)
    new: list[str] = []
    for b in a.blocks():
        if b.id is not None or not b.takes_id:
            continue
        own = next((s.id for s in segments_of(b) if isinstance(s, Measure) and re.fullmatch("pm[0-9]+", s.id)), None)
        if project and own and own not in taken:
            b.id = own
        else:
            b.id, n = f"{prefix}{n}", n + 1
        taken.add(b.id)
        new.append(b.id)
    return new
