# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The two checks of article files and folders (OpenSpecs 1.0, sections 2 and 9).

*Readable* (``check_readable``): is the notation of OpenSpecs in a file well formed? Ordinary Markdown never
fails it. *Ready* (``validate_article``): is the clause complete for a tender, by the rules of a profile? A file
with a *readable* error gets no *ready* codes. ``validate_tree`` runs them over a folder, pairs language files of one
folder by front-matter ``id`` (by file stem only when a file has no id) and checks translations against their
main file. Every code, with its check and level: ``issues.CODES``.

Nothing here raises on bad content. Constructs inside marks are checked like the others; a file whose body holds
marks gets one ``W-CRITIC`` at the line of the first.

Left unreported on purpose: duplicate div ids, ``[[link]]`` targets.
"""
from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Iterator

import yaml

from .answers import compare_answers
from .article import (KNOWN_KEYS, Article, ArticleError, Block, Quote, format_error, is_nested, parse_article, segments_of,
                      split_article)
from .blocks import _BLOCK_ID
from .critic import broken_marks, find_marks, resolve_body, review_label, split_front
from .inline import (Choice, CriticError, Fill, InlineError, Link, Measure, Prop, PropRef, Raw, Ref, Segment, Text,
                     iter_segments, parse_inline)
from .issues import Issue
from .intermediate import subsup as inter_scripts
from .measure_text import differences, is_unsettled
from .measures import RUBRIC as MEASURE_RUBRIC
from .measures import clashing, in_use, is_decided, keys_of, measures
from .scheme import Scheme, load_references, load_scheme
from .subsup import broken, broken_value

__all__ = ["CHECKS", "Issue", "article_files", "check_readable", "open_decisions", "script_values", "validate_article",
           "validate_tree"]

CHECKS = ("readable", "ready")
# `_history`: earlier versions and deleted files that an editor keeps (copies, often unfinished edits).
SKIP_DIRS = {"docs", "issues", "media", "_history"}


def _hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:12]


# --- readable -----------------------------------------------------------------------


def _div_lines(a: Article) -> Iterator[tuple[int | None, str]]:
    """``(line, text)`` of the lines starting ``:::`` that are ordinary text."""
    for b in a.blocks():
        if b.kind in ("para", "item") and ":::" in b.raw:
            for n, ln in enumerate(b.raw.split("\n")):
                if ln.startswith(":::") and (n or b.kind == "para"):
                    yield b.line and b.line + n, ln


def _read(path: Path) -> tuple[Article | None, str, list[Issue]]:
    """``(article, its text, the issues of *readable*)``; no article when one of them is an error."""
    out: list[Issue] = []
    try:
        text = path.read_text(encoding="utf-8")
        meta = split_article(text)[0] or {}
        if why := format_error(meta):
            return None, text, [Issue(path, "E-FORMAT", why, line=1)]
    except (ValueError, OSError) as e:
        return None, "", [Issue(path, "E-PARSE", _first_line(e), line=getattr(e, "line", None))]
    for k, v in meta.items():
        if is_nested(v):
            out.append(Issue(path, "W-FRONT-NESTED", f"front-matter key '{k}' holds a nested value: kept, not read"))
    head, body = split_front(text)
    line, at = head.count("\n") + 1, 0
    for off, reason in broken_marks(body):
        line, at = line + body.count("\n", at, off), off
        out.append(Issue(path, "E-CRITIC", f"CriticMarkup: {reason}", line=line))
    a = None
    try:
        a = parse_article(text)
        a.path = path
    except ArticleError as e:
        if not isinstance(e.__cause__, CriticError):
            out.append(Issue(path, "E-PARSE", str(e), line=e.line))
        elif not any(i.code == "E-CRITIC" and i.line == e.line for i in out):
            out.append(Issue(path, "E-CRITIC", e.__cause__.message, line=e.line))
    else:
        if a.open_comment is not None:
            out.append(Issue(path, "W-COMMENT", "a comment opens here and is never closed: it hides the rest of the article",
                             line=a.open_comment))
        for line, ln in _div_lines(a):
            out.append(Issue(path, "W-DIV", f"{ln[:40]!r} is ordinary text (a part opens with ':::variant#id' or "
                                            "':::optional#id')", line=line))
        for r in a.rubrics:
            if held := _held_by(r.title):
                out.append(Issue(path, "E-RUBRIC", f"heading '{r.key or r.title}' holds {held}: a title is text only",
                                 line=r.line, check="readable"))
    return None if any(i.level == "error" for i in out) else a, text, out


def _held_by(title: str) -> str:
    """The notation that a rubric title holds, "" for none."""
    if "{" not in title:
        return ""
    try:
        found = [s for s in iter_segments(parse_inline(title, lambda sign: True))
                 if isinstance(s, (Choice, Fill, Prop, PropRef, Ref, Measure))]
    except InlineError:
        return ""  # what is malformed has its own error
    return f"a {type(found[0]).__name__.lower()}" if found else ""


def _first_line(e: Exception) -> str:
    return str(e).splitlines()[0] if str(e) else type(e).__name__


def check_readable(path) -> list[Issue]:
    """The check *readable* of one article file."""
    return _read(Path(path))[2]


# --- ready --------------------------------------------------------------------------


def _all(a: Article, cls) -> list:
    """Segments of type ``cls``, those inside CriticMarkup marks and tables included."""
    return [s for b in a.blocks() for s in iter_segments(segments_of(b)) if isinstance(s, cls)]


def _distance(a: str, b: str) -> int:
    """How many characters to add, leave out or change to make ``a`` into ``b``. A difference of more than two in
    length is returned as it is."""
    if abs(len(a) - len(b)) > 2:
        return abs(len(a) - len(b))
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        before, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            before, row[j] = row[j], min(before + (x != y), row[j] + 1, row[j - 1] + 1)
    return row[-1]


_LISTS = {"classifications"}
_TOGETHER = (("translates_lang", "translates_version"),)


def _front(a: Article, scheme: Scheme, add) -> None:
    meta = a.meta
    for k in scheme.required_front_matter:
        if meta.get(k, "") in ("", []):
            add("E-FRONT", f"missing front-matter key '{k}'")
    for k, v in meta.items():
        if k in KNOWN_KEYS:
            if k == "project_number_manual":
                if not isinstance(v, bool):
                    add("E-FRONT", f"'{k}' must be true or false")
            elif k not in _LISTS and not isinstance(v, str):
                add("E-FRONT", f"'{k}' must be text")
        elif not k.startswith(("x-", "source_")):
            near = [(d, x) for x in KNOWN_KEYS if len(x) >= 5 and (d := _distance(k, x)) <= 2]
            if near:
                add("W-FRONT-TYPO", f"unknown front-matter key '{k}': is '{min(near)[1]}' meant?")
    for one, other in _TOGETHER:
        if (one in meta) != (other in meta):
            add("E-FRONT", f"'{one}' and '{other}' go together")
    classes = meta.get("classifications") or []
    if not isinstance(classes, list):
        add("E-FRONT", "'classifications' must be a list")
        classes = []
    for c in classes:
        system, sep, code = c.partition(": ") if isinstance(c, str) else ("", "", "")
        if not (system and sep and code.strip()):
            add("E-FRONT", f"classification {c!r}: write 'system: code'")
        elif system not in scheme.classification_systems:
            add("E-CLASS", f"classification system {system!r} is not declared")


def _options_check(owner: str, oid: str, options, sel, multi: bool, add) -> None:
    ids = [o.id for o in options]
    for s in sel or []:
        if s not in ids:
            add("E-SEL", f"{owner} '{oid}': sel '{s}' is not an option")
    if not multi and sum(1 for o in options if o.default) > 1:
        add("E-DEFAULT", f"{owner} '{oid}': more than one default option")


def _quotes(a: Article) -> list[tuple[Block, Quote]]:
    """Every quote and callout with its first block, in order."""
    out: list[tuple[Block, Quote]] = []
    seen: set[int] = set()
    for b in a.blocks():
        for q in b.quote:
            if id(q) not in seen:
                seen.add(id(q))
                out.append((b, q))
    return out


def _open_script(where: str, text: str, offsets: list[int], add) -> None:
    for i in offsets:
        tag = text[i : text.index(">", i) + 1]
        excerpt = text[max(0, i - 10) : i + 15].replace("\n", " ")
        add("E-SCRIPT", f"{where}: '{tag}' has no partner: {excerpt!r} (write '\\<' for the character itself)")


def script_values(s) -> list[str]:
    """The visible values of a construct that may hold sub- and superscripts, in source order."""
    if isinstance(s, Choice):
        return [o.label for o in s.options]
    if isinstance(s, Fill):
        return [v for v in (s.value, s.hint) if v]
    if isinstance(s, Measure):
        return [s.method] if s.method else []
    if isinstance(s, Prop):
        return [v for v in (s.value, s.name, s.attrs.get("value"), *(o.label for o in s.options)) if v]
    return []


# what a text holds that is read before emphasis and scripts: formulas, addresses of links, tags, bare addresses
_NO_SCRIPT = re.compile(
    r"\\.|\$\$(?:\\.|[^\\$])+\$\$|\$(?!\s)(?:\\.|[^\\$])+(?<!\s)\$(?!\d)"
    r"|\]\((?:<[^<>\n]*>|(?:\\.|[^\s\\()]|\([^\s()]*\))*)|<[A-Za-z/][^<>]*>|https?://[^\s<>|]+", re.S)

_ADDRESS = re.compile(r"(?:https?://|www\.)\S+")


def _inter_scripts(where: str, segs: list[Segment], add) -> None:
    """``~x~`` and ``^x^``, open ones too, that other dialects of Markdown read as a script: they are text."""

    def report(text: str) -> None:
        spans = inter_scripts.find_spans(text)
        for x in spans:
            tag = x.kind
            add("W-SCRIPT-OLD", f"{where}: {text[x.start : x.end]!r} prints as typed: write "
                                f"'<{tag}>{text[x.start + 1 : x.end - 1]}</{tag}>'")
        # what can hold no open one is blanked first: ``broken`` holds each sign against every span and address
        rest, at = [], 0
        for x in spans:
            rest += [text[at : x.start], " " * (x.end - x.start)]
            at = x.end
        for i in inter_scripts.broken(_ADDRESS.sub(lambda m: " " * len(m[0]), "".join(rest) + text[at:])):
            tag = inter_scripts.KIND[text[i]]
            add("W-SCRIPT-OLD", f"{where}: {text[max(0, i - 10) : i + 10]!r} prints as typed: is <{tag}>…</{tag}> meant?")

    for s in iter_segments(segs):
        if isinstance(s, Text) and ("~" in s.text or "^" in s.text):
            report(_NO_SCRIPT.sub(lambda m: m[0] if m[0][0] == "\\" else " " * len(m[0]), s.text))
        for v in script_values(s):
            report(v)


def _title_segments(title: str) -> list[Segment] | None:
    """The segments of a title, None when its notation is malformed (it is text there)."""
    try:
        return parse_inline(title, lambda sign: True)
    except InlineError:
        return None


def _notation(a: Article, scheme: Scheme, add) -> None:
    """Sub- and superscripts, links to a block without ``#``, and callouts."""
    for r in a.rubrics:
        where = f"heading '{r.key or r.title}'"
        _open_script(where, r.title, broken(r.title), add)
        _inter_scripts(where, _title_segments(r.title) or [], add)
    for b in a.blocks():
        where = f"block '{b.id}'" if b.id else f"{b.kind} block"
        segs = segments_of(b)
        if segs:
            _open_script(where, b.raw, broken(b.raw, table=b.kind == "table"), add)
            _inter_scripts(where, segs, add)
        for s in iter_segments(segs):
            for v in script_values(s):
                _open_script(f"{where}, {type(s).__name__.lower()} '{s.id}'", v, broken_value(v), add)
            if isinstance(s, Link) and (m := _BARE_BLOCK_LINK.search(s.target.partition("|")[0])):
                add("W-LINK", f"{where}: write [[{s.target[: m.start()]}#{s.target[m.start() :]}]]", line=b.line)
    for b, c in _quotes(a):
        if c.kind is None:
            continue
        if c.kind.lower() not in scheme.callouts:
            add("W-CALLOUT-KIND", f"callout kind '{c.kind}' has no label (the profile knows: {', '.join(scheme.callouts)})",
                line=c.line)
        segs = _title_segments(c.title)
        plain = segs is not None and all(isinstance(s, Text) or isinstance(s, Raw) and s.kind == "code" for s in segs)
        if not plain or _BLOCK_ID.search(" " + c.title):
            add("E-CALLOUT", f"callout title {c.title!r}: text only (no notation, mark or block id)", line=c.line)
        else:
            _open_script("callout title", c.title, broken(c.title), add)
            _inter_scripts("callout title", segs, add)
        if b.is_empty_callout and b.quote[-1] is c:
            add("W-CALLOUT", "callout without text", line=c.line)


_BARE_BLOCK_LINK = re.compile(r"(?<!#)\^b\d+$")


def _block_ids(a: Article, scheme: Scheme, add) -> None:
    """Block ids, where given (none is needed): unique in the article, in the form of the profile."""
    given: list[tuple[str, int | None]] = [(r.id, r.line) for r in a.rubrics if r.id]
    given += [(q.id, q.line) for _, q in _quotes(a) if q.id]
    for b in a.blocks():
        if b.id is not None:
            given.append((b.id, b.line))
    count: dict[str, int] = {}
    for bid, line in given:
        count[bid] = count.get(bid, 0) + 1
        if count[bid] == 2:
            add("E-BLOCKID-DUP", f"duplicate block id '{bid}'", line=line)
        if count[bid] == 1 and scheme.block_id and not re.fullmatch(scheme.block_id, bid):
            add("W-BLOCKID-FORM", f"block id '{bid}' is not of the form {scheme.block_id}", line=line)


def _measurements(a: Article, scheme: Scheme, add) -> None:
    """Measurements: in their rubric, with an id of their own, one selected at most, one default for each
    ``when``, tied to what there is, with a unit and a nature of the profile."""
    known = {d.id for d in a.divs() if d.kind == "variant"}
    known |= {o.id for s in _all(a, (Choice, Prop)) for o in s.options}
    ids: set[str] = set()
    defaults: set[frozenset] = set()
    selected = None
    for r in a.rubrics:
        for b in Article({}, [r]).blocks():
            for m in iter_segments(segments_of(b)):
                if not isinstance(m, Measure):
                    continue

                def err(message: str, code: str = "E-MEASURE") -> None:
                    add(code, f"measurement '{m.id}': {message}", line=b.line)

                if r.key != MEASURE_RUBRIC:
                    err(f"stands outside the rubric '{MEASURE_RUBRIC}'")
                if m.id in ids:
                    err("id given twice")
                ids.add(m.id)
                if m.sel:
                    if selected is not None:
                        err(f"selected beside '{selected}'")
                    selected = selected or m.id
                if m.default:
                    if frozenset(m.when) in defaults:
                        err("a second default for the same variants or options" if m.when else "a second default")
                    defaults.add(frozenset(m.when))
                for x in m.when:
                    if x not in known:
                        err(f"'{x}' in 'when' is no variant or option of the article")
                nature = None
                try:
                    nature = scheme.nature_key(m.nature or "")
                except KeyError:
                    pass
                try:
                    if m.unit or nature != "PM":  # nothing is measured: it may go without
                        scheme.unit_key(m.unit or "")
                except KeyError:
                    err(f"unknown unit {m.unit!r}" if m.unit else "no unit", "E-UNIT")
                if nature is None:
                    err(f"unknown nature {m.nature!r}" if m.nature else "no nature", "E-NATURE")
    if a.meta.get("project") and (some := clashing(a)):  # in a library, nothing but defaults leads to them
        add("E-MEASURE", f"what is selected leads to several measurements, {', '.join(m.id for m in some)}: none is in use")


def _measure_text(a: Article, scheme: Scheme, add) -> None:
    """What the rubric says in text of its measurement: a contradiction, or all there is."""
    if is_unsettled(a):
        add("E-MEASURE", "measurement not settled: the rubric tells it in text only", line=next(r.line for r in a.rubrics if r.key == MEASURE_RUBRIC))
    if not (differ := differences(a, scheme)):
        return
    lang = "nl" if a.meta.get("lang") == "nl" else "fr"
    names = {"unit": scheme.units, "nature": scheme.natures}
    said = "; ".join(f"{k} '{word}' in the text, '{names[k][key].get(lang) or key}' in the data" for k, (word, key) in differ.items())
    add("E-MEASURE-TEXT", f"measurement '{in_use(a).id}': {said}", line=next(r.line for r in a.rubrics if r.key == MEASURE_RUBRIC))


def open_decisions(a: Article) -> list[str]:
    """What is still to be decided in a project article, a default being no decision: choices, properties and fills
    without a selection or value, groups of variants without one selected, optional parts neither kept nor
    dropped, and which of several measurements is in use. What stands in a variant that is not selected beside one
    that is, or in a dropped part, does not print and is not counted."""
    from .render import variant_groups
    out: list[str] = []

    def block(b: Block) -> None:
        for s in iter_segments(segments_of(b)):
            if isinstance(s, Choice) and not s.sel:
                out.append(f"choice {s.id}")
            elif isinstance(s, Fill) and not s.value:
                out.append(f"fill {s.id}")
            elif isinstance(s, Prop) and not (s.sel if s.options else s.value or s.attrs.get("value")):
                out.append(f"property {s.id}")

    for r in a.rubrics:
        skip: set[int] = set()
        for g in variant_groups(r.items):
            chosen = [d for d in g if d.attrs.get("sel")]
            if chosen:
                skip |= {id(d) for d in g} - {id(d) for d in chosen}
            else:
                out.append(f"variant {'/'.join(d.id for d in g)}")
        for it in r.items:
            if isinstance(it, Block):
                block(it)
                continue
            if it.kind == "optional" and not (it.attrs.get("keep") or it.attrs.get("drop")):
                out.append(f"optional {it.id}")
            if id(it) not in skip and not it.attrs.get("drop"):
                for b in it.blocks:
                    block(b)
    if not is_decided(a):
        out.append("measurement " + "/".join(m.id for m in measures(a)))
    return out


def _ids(a: Article, scheme: Scheme) -> dict[str, set]:
    choices, props = _all(a, Choice), _all(a, Prop)
    return {
        "block": set(a.block_ids()),
        "callout": {f"{b.id or '-'} ({q.kind.lower()})" for b, q in _quotes(a) if q.kind is not None},
        "rubric": {r.key for r in a.rubrics if r.key},
        "choice": {c.id for c in choices},
        "option": {f"{c.id}/{o.id}" for c in choices for o in c.options}
        | {f"{p.id}/{o.id}" for p in props for o in p.options},
        "fill": {f.id for f in _all(a, Fill)},
        "prop": {p.id for p in props},
        "variant/optional": {d.id for d in a.divs()},
        "measurement": {" ".join([m.id, *(f"{k}={v}" for k, v in zip(("unit", "nature"), keys_of(m, scheme)) if v)])
                        for m in measures(a)},
    }


def validate_article(a: Article, scheme: Scheme, refs: dict, main: Article | None = None,
                     rejected: Article | None = None, main_rejected: Article | None = None) -> list[Issue]:
    """The check *ready* of one article. ``main`` is the main-language file when ``a`` is a translation.
    The ids of both files are compared with their pending marks rejected: ``rejected`` and
    ``main_rejected`` are the files parsed that way (default: the files themselves)."""
    path = a.path or Path("<memory>")
    out: list[Issue] = []

    def add(code, msg, line=None):
        out.append(Issue(path, code, msg, line=line))

    _front(a, scheme, add)

    for r in a.rubrics:
        if r.key is None:
            if not scheme.allow_unkeyed_rubrics:
                add("E-RUBRIC", f"rubric '{r.title}' has no key" if r.level else "text before the first rubric", line=r.line)
        elif r.key not in scheme.rubrics and not r.key.startswith("x-"):
            add("E-RUBRIC", f"rubric key '{r.key}' is not declared", line=r.line)

    _block_ids(a, scheme, add)
    _notation(a, scheme, add)

    for c in _all(a, Choice):
        _options_check("choice", c.id, c.options, c.sel, c.multi, add)
    for p in _all(a, Prop):
        _options_check("prop", p.id, p.options, p.sel, False, add)

    _measurements(a, scheme, add)
    if a.meta.get("project"):
        _measure_text(a, scheme, add)

    defined = {p.id for p in _all(a, Prop)}
    if main is not None:
        defined |= {p.id for p in _all(main, Prop)}
    for b in a.blocks():
        for s in iter_segments(segments_of(b)):
            if isinstance(s, PropRef) and s.id not in defined:
                add("E-PROPREF", f"{{prop#{s.id}}} has no definition", line=b.line)
            elif isinstance(s, Ref) and s.key not in refs:
                add("E-REF", f"{{ref#{s.key}}} not found in references", line=b.line)

    if a.meta.get("project") and (todo := open_decisions(a)):
        add("W-OPEN", f"{len(todo)} decision{'s' if len(todo) > 1 else ''} open: {', '.join(todo)}")

    if main is not None:
        mine, theirs = _ids(rejected or a, scheme), _ids(main_rejected or main, scheme)
        for kind in mine:
            extra, missing = sorted(mine[kind] - theirs[kind]), sorted(theirs[kind] - mine[kind])
            if extra or missing:
                add("E-TRANSL-IDS", f"{kind} ids differ from main file: only here {extra}, only in main {missing}")
        version = a.meta.get("translates_version")
        if version is not None and main.path is not None:
            try:
                current = _hash(main.path)
            except OSError:
                current = None
            if current and version != current:
                add("W-TRANSL-STALE", f"translation is out of date (main file is now {current})")
    return out


def _stem(path: Path) -> tuple[str, str | None]:
    base = path.name[:-3]
    head, dot, lang = base.rpartition(".")
    if dot and 2 <= len(lang) <= 3 and lang.isalpha():
        return head, lang
    return base, None


ARTICLE_NAME = re.compile(r".+\.[a-z]{2,3}\.md")


def _is_misnamed(p: Path) -> bool:
    """W-ARTICLE-FILE: a file in the folder of a lot of a project whose name is not ``<name>.<lang>.md``, such as a copy
    that a shared folder makes of a conflict. The programs that print the project do not read it."""
    lot = p.resolve().parent
    return (not p.name.startswith("_") and not lot.name.startswith("_") and lot.name not in {*SKIP_DIRS, "quantities"}
            and not ARTICLE_NAME.fullmatch(p.name) and (lot.parent / "_project.yaml").is_file())


def article_files(root: Path) -> list[Path]:
    """The article files ``validate_tree`` checks under ``root``; ``root`` itself when it is a file."""
    root = Path(root)
    return [root] if root.is_file() else list(_walk(root))


def _walk(root: Path):
    for p in sorted(root.rglob("*.md")):
        rel = p.relative_to(root).parts
        if any(part in SKIP_DIRS or part.startswith(".") for part in rel[:-1]):
            continue
        if p.name.startswith("README") or p.name.startswith("."):
            continue
        yield p


def _manual_check(arts: list[Article]) -> list[Issue]:
    """W-MANUAL: the language files of one article disagree on the manual number."""
    if len(arts) < 2:
        return []
    flags = [a.meta.get("project_number_manual") is True for a in arts]
    if len(set(flags)) > 1:
        msg = "language files disagree on project_number_manual; one manual file makes the article manual"
    elif flags[0] and len({a.meta.get("project_number") for a in arts}) > 1:
        msg = "language files of a manual article carry different project_number values"
    else:
        return []
    return [Issue(arts[0].path, "W-MANUAL", msg)]


def measure_languages(arts: list[Article], scheme: Scheme) -> list[Issue]:
    """E-MEASURE-LANG, once: the language files of one article (the main one first) lead to different measurements in
    use, or to one with another unit or nature. The text would say one thing and the quantities another."""
    used = {str(a.meta.get("lang") or "?"): (m.id, *keys_of(m, scheme)) if (m := in_use(a)) else None for a in arts}
    if len(set(used.values())) < 2:
        return []
    said = "; ".join(f"{lang}: {' '.join(filter(None, u)) if u else 'none'}" for lang, u in used.items())
    return [Issue(arts[0].path, "E-MEASURE-LANG", f"the languages lead to different measurements in use ({said})")]


def answer_languages(arts: list[Article]) -> list[Issue]:
    """W-ANSWER-LANG, once: the translations of one article (the main-language file first) that do not give the answers
    of the main file."""
    main, *translations = arts
    said = "; ".join(f"{a.meta.get('lang') or '?'}: {', '.join(f'{kind} {i}' for kind, i in diffs)}"
                     for a in translations if (diffs := compare_answers(main, a)))
    return [Issue(main.path, "W-ANSWER-LANG", f"the languages do not give the same answers ({said})")] if said else []


def _root_of(path: Path) -> Path:
    """The library or project folder that an article file stands in; its own folder without one."""
    for d in path.resolve().parents:
        if (d / "_scheme.yaml").is_file() or (d / "_project.yaml").is_file():
            return d
    return path.parent


def validate_tree(root: Path, check: str = "ready", profile: str | Path | None = None) -> list[Issue]:
    """The issues of a library or project folder, or of one article file. ``check``: ``readable``, or ``ready``, which
    includes it. ``profile``: a built-in name or a file, in place of the one that ``_scheme.yaml`` names."""
    if check not in CHECKS:
        raise ValueError(f"unknown check {check!r}: one of {', '.join(CHECKS)}")
    root = Path(root)
    home, only = (_root_of(root), root) if root.is_file() else (root, None)
    if profile:
        load_scheme(home / "no-scheme", profile)  # an error in it is the caller's, not one of the library
    try:
        scheme = load_scheme(home, profile)
        refs = load_references(home)
    except (yaml.YAMLError, OSError, AttributeError, TypeError, ValueError) as e:
        return [Issue(home, "E-PARSE", f"cannot read _scheme.yaml/_references.yaml: {_first_line(e)}")]
    issues: list[Issue] = []
    files = article_files(root)
    if only is not None and check == "ready":  # the language files beside it
        files = sorted({only, *(p for p in only.parent.glob("*.md") if _stem(p)[0] == _stem(only)[0])})
    groups: dict[tuple, list[Article]] = {}
    rejected: dict[Path, Article] = {}
    unread: set[tuple[Path, str]] = set()
    for p in files:
        a, text, found = _read(p)
        issues += found
        if a is None:
            unread.add((p.parent, _stem(p)[0]))
            continue
        if check == "readable":
            continue
        if _is_misnamed(p):
            issues.append(Issue(p, "W-ARTICLE-FILE", "the name is not <name>.<lang>.md: the file is not printed with the project"))
        head, body = split_front(text)
        if marks := find_marks(body):
            issues.append(Issue(p, "W-CRITIC", review_label(len(marks)),
                                line=(head + body[: marks[0].start]).count("\n") + 1))
            try:
                rejected[p] = parse_article(resolve_body(text, "reject")[0])
            except (ArticleError, InlineError):
                pass  # the ids are then read from the file as it is
        aid = a.meta.get("id")
        key = ("id", str(aid)) if aid not in (None, "") else ("stem", _stem(p)[0])
        groups.setdefault((p.parent, key), []).append(a)

    def main_lang(a: Article) -> str:
        return a.meta.get("main_lang") or scheme.main_lang

    for arts in groups.values():
        issues += _manual_check(arts)
        first = sorted(arts, key=lambda a: a.path != only if only else a.meta.get("lang") != main_lang(a))
        for i in measure_languages([rejected.get(a.path, a) for a in first], scheme):
            i.path = first[0].path
            issues.append(i)
        if mains := [a for a in arts if a.meta.get("lang") == main_lang(a)]:
            compared = [mains[0], *(a for a in arts if a.meta.get("lang") != main_lang(a))]
            for i in answer_languages([rejected.get(a.path, a) for a in compared]):
                i.path = first[0].path
                issues.append(i)
        for a in arts:
            lang = a.meta.get("lang")
            if lang == main_lang(a) or len(arts) == 1:
                issues += validate_article(a, scheme, refs)
                continue
            main = next((x for x in arts if x is not a and x.meta.get("lang") == main_lang(a) == main_lang(x)), None)
            issues += validate_article(a, scheme, refs, main=main, rejected=rejected.get(a.path),
                                       main_rejected=rejected.get(main.path) if main else None)
            if main is None and (a.path.parent, _stem(a.path)[0]) not in unread:
                issues.append(Issue(a.path, "E-TRANSL-IDS", "no main-language file found for this translation"))
    if only is not None:
        issues = [i for i in issues if i.path == only]
    return _levelled(issues, scheme)


def _levelled(issues: list[Issue], scheme: Scheme) -> list[Issue]:
    """The issues at the levels of the profile, without those it turns off."""
    out = []
    for i in issues:
        level = i.level if i.check == "readable" and i.level == "error" else scheme.levels.get(i.code, i.level)
        if level != "off":
            i.level = level
            out.append(i)
    return out
