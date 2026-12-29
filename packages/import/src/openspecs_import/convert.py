# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""An article that an importer built in the intermediate model (``intermediate``) as an article of format 1.0.

``convert_import``, which the importers call, turns it into one. What changes on the way:

* the front matter gets one level (``convert_meta``), the trace of an import goes to ``_import.csv``;
* the text keeps its characters, with a backslash only where the reader of format 1.0 would read something else
  (module ``convert_text``), and scripts, links and the notation in tables in their form of format 1.0;
* the published lines of the rubric ``measure`` become ``{measure#m1: …}``, one for each alternative (``published``); where
  they leave a doubt they stay, without a measurement. Those of the front matter go where no line says them.

Every article is printed in both forms (``convert_check``). One that would print otherwise, in a way that the format
does not ask for, is refused: ``ConvertError``.
"""
from __future__ import annotations

import csv
import io
import os
import re
import uuid
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Callable

from .article import KNOWN_KEYS, SPEC_FORMAT, Article, ArticleError, front_matter, parse_article, write_article
from .convert_check import NUMBERED, differences, draft_runs, lost_words, same_notation, same_print
from .convert_text import Tokens, new_value, shortest, table_tokens, text_tokens, title_tokens
from .critic import resolve
from .inline import Measure, write_inline
from .intermediate import article as inter_article
from .intermediate import critic as inter_critic
from .intermediate import render as inter_render
from .measures import RUBRIC
from .published import settle, same_metre
from .render import md_plain
from .scheme import Scheme, office_scheme

__all__ = ["IMPORT_HEADER", "IMPORT_NAME", "ConvertError", "Note", "convert_import", "convert_meta",
           "same_print", "write_import"]

IMPORT_NAME = "_import.csv"
IMPORT_HEADER = ["path", "block", "section"]
_LINKS = ("project", "base", "translates", "source")
_NAMES = {"project_code": "project", "project_spec": "project_lot"}


class ConvertError(ValueError):
    """An article that cannot be converted without a change of what it prints, or that is not read."""


@dataclass(frozen=True)
class Note:
    """Something the conversion did: ``measure``, ``measure-new``, ``measure-open``, ``escaped``, ``script`` or ``link``."""

    kind: str
    detail: str


# --- front matter


def _flat(value):
    """A value of the front matter as 1.0 reads it: text, true or false, lists of them."""
    if isinstance(value, list):
        return [_flat(x) for x in value]
    if isinstance(value, dict):
        return {str(k): _flat(v) for k, v in value.items()}
    return value if isinstance(value, bool) else "" if value is None else str(value)


def convert_meta(meta: dict) -> dict:
    """Front matter in the form of 1.0, its keys in writing order; the measurements and the import trace left out."""
    out: dict = {"spec_format": SPEC_FORMAT}

    def put(key: str, value) -> None:
        if key in out:
            raise ConvertError(f"front matter gives {key!r} twice")
        out[key] = _flat(value)

    for k, v in meta.items():
        k = str(k)
        if k in ("measure", "spec_format"):
            continue
        if k in _LINKS and isinstance(v, dict):
            for part, x in v.items():
                if (k, part) != ("source", "sections"):
                    put(_NAMES.get(f"{k}_{part}", f"{k}_{part}"), x)
        elif k == "classifications" and isinstance(v, list):
            put(k, [_classification(x) for x in v])
        elif k == "title":
            put(k, _title(str(v if v is not None else "")))
        else:
            put(k, v)
    first = [k for k in KNOWN_KEYS if k in out]
    source = [k for k in out if k.startswith("source_")]
    return {k: out[k] for k in [*first, *source, *(k for k in out if k not in first and k not in source)]}


def _classification(x) -> str:
    if not isinstance(x, dict):
        return _flat(x)
    if set(x) != {"system", "code"} or ": " in str(x["system"]):
        raise ConvertError(f"classification {x} is not a system and a code")
    return f"{x['system']}: {x['code']}"


def _title(text: str) -> str:
    """The title of the article, which prints as the heading of its text."""
    tokens = title_tokens(text)
    if not shortest(tokens, lambda s: md_plain(s) == inter_render.md_plain(text)):
        raise ConvertError(f"the title {text!r} has no form in 1.0")
    return tokens.text()


# --- measurements


@dataclass
class _Plan:
    """How the measurements of an article come into its text."""

    kind: str = ""  # "published": in place of the published lines; "new": from the front matter; "open": none; "": nothing to do
    measures: list[Measure] = field(default_factory=list)  # with "open" what a person may make of the text
    gone: list = field(default_factory=list)  # the blocks and variants whose place they take
    bare: dict[int, str] = field(default_factory=dict)  # see ``published.Settled``
    sources: list[set[str]] = field(default_factory=list)  # of each measurement, see ``published.Row``
    check: str = ""  # why a person has to look at it: a key of ``_CHECKS``

    def rest(self, draft: inter_article.Article) -> inter_article.Article:
        """The article without what the measurements take the place of."""
        def item(it):
            return replace(it, raw=self.bare[id(it)]) if id(it) in self.bare else it

        return inter_article.Article(draft.meta, [
            replace(r, items=[item(it) for it in r.items if not any(it is x for x in self.gone)]) if r.key == RUBRIC else r for r in draft.rubrics])

    def moved(self) -> dict[str, str]:
        """The new id of each block that a measurement takes the place of."""
        blocks = [b for it in self.gone for b in (it.blocks if isinstance(it, inter_article.Div) else [it])]
        return {b.id: next((m.id for m, x in zip(self.measures, self.sources) if b.id in x), self.measures[0].id) for b in blocks if b.id}


def _measure_plan(draft: inter_article.Article, scheme: Scheme, refs: dict | None = None) -> _Plan:
    entries = draft.meta.get("measure") or []
    if not isinstance(entries, list) or not all(isinstance(e, dict) for e in entries):
        raise ConvertError("'measure' is not a list of measurements")
    given: list[Measure] = []
    for n, e in enumerate(entries, 1):
        attrs = {k: str(v) for k, v in e.items() if k not in ("when", "code") and v not in (None, "")}
        when = e.get("when") or []
        when = [str(x) for x in when] if isinstance(when, list) else [x.strip() for x in str(when).split(",")]
        given.append(Measure(f"m{n}", new_value(" ".join(str(e.get("code") or "").split())), attrs, when))
    rubric = next((r for r in draft.rubrics if r.key == RUBRIC), None)
    found = settle(rubric, scheme, refs)
    if found is None:
        return _Plan("new" if given else "", given)
    made = [Measure(f"m{n}", r.method, {k: v for k, v in (("unit", r.unit), ("nature", r.nature)) if v}, default=r.default, sel=r.sel)
            for n, r in enumerate(found.rows, 1)]
    if found.doubt:
        units = {m.unit for m in given}
        for m in made:  # the list of the BBW may know what the text does not say
            if m.unit == "?" and len(units) == 1 and None not in units:
                m.attrs["unit"] = given[0].unit
        return _Plan("open", made or given, check=found.doubt)
    plan = _Plan("published", made, found.gone, found.bare, [r.sources for r in found.rows], next(iter(sorted(found.notes)), ""))
    if lost_words(rubric, [draft_runs(b.raw, "base", scheme, refs) for r in plan.rest(draft).rubrics if r.key == RUBRIC for b in _blocks(r)], made, scheme, refs):
        return _Plan("open", made, check="words")
    if draft.meta.get("scheme") == "BBW" and not {(same_metre(m.unit), m.nature) for m in given} <= {(same_metre(m.unit), m.nature) for m in made}:
        plan.check = "list"
    return plan


def _blocks(r: inter_article.Rubric) -> list[inter_article.Block]:
    return [b for it in r.items for b in (it.blocks if isinstance(it, inter_article.Div) else [it])]


def _place(rubrics: list[inter_article.Rubric], scheme: Scheme) -> int:
    """Where the rubric ``measure`` goes: behind the last one that the scheme puts before it, its sub-rubrics too."""
    order = list(scheme.rubrics)
    rank = order.index(RUBRIC) if RUBRIC in order else len(order)

    def before(key: str) -> bool:
        top = key.split(".")[0]
        return top not in order or order.index(top) < rank

    # a rubric that the scheme does not know follows the one before it
    known = [n for n, r in enumerate(rubrics) if r.key.split(".")[0] in order]
    last = max((n for n in known if before(rubrics[n].key)), default=None)
    if last is None:
        return known[0] if known else len(rubrics)
    after = next((n for n in known if n > last), len(rubrics))
    return after


# --- the text of an article


@dataclass
class _Piece:
    """A text of the article as tokens; ``good`` tells whether a form of it reads as before."""

    name: str
    tokens: Tokens
    good: Callable[[str], bool]

    @property
    def text(self) -> str:
        return self.tokens.text()


_PLAIN = re.compile(r"(?i:(?!.*https?:))[^\W\d_](?:[^\W_]|[ ,;:'’()/.\u00a0–…]|-(?=\w))*")  # text that no reader can take for something else


def _alone(b: inter_article.Block, text: str) -> str:
    """An article that holds only this block, with this text."""
    x = inter_article.Block(b.id, b.kind, text)
    x.callout = inter_article.Callout("note") if b.callout is not None else None
    return inter_article.write_article(inter_article.Article({}, [inter_article.Rubric("x", "x", 2, [], [x])]))


def _reads_as(b: inter_article.Block) -> Callable[[str], bool]:
    """A test: does this text, alone in an article, read as the same block and print the same?"""
    drafts: list[tuple[str, inter_article.Article]] = []  # with its marks accepted, and rejected

    def good(text: str) -> bool:
        if not drafts:  # read once, and only for a block that is tested
            body = _alone(b, b.raw)
            ways = ("accept", "reject") if inter_critic.count_marks(b.raw) else ("",)
            drafts.extend((how, inter_article.parse_article(inter_critic.resolve(body, how) if how else body)) for how in ways)
        try:
            source = _alone(b, text)
            a = parse_article(source)
            blocks = list(a.blocks())
            if len(a.rubrics) != 1 or len(blocks) != 1 or a.open_comment is not None:
                return False
            n = blocks[0]
            if n.id != b.id or n.depth or n.kind != b.kind and not (n.kind == "item" and b.kind == "para"):
                return False
            if b.kind != "table" and not same_notation(b.segments, n.segments):
                return False
            for how, draft in drafts:
                new = parse_article(resolve(source, how)) if how else a
                if any(not d.accepted for d in differences(draft, new, drop_empty=bool(how))):
                    return False
        except ValueError:
            return False
        return True

    return good


class _Body:
    """The text of an article being converted: its pieces, in the frame that the intermediate writer gives them."""

    def __init__(self, draft: inter_article.Article, plan: _Plan, scheme: Scheme):
        self.at = next((n for r in draft.rubrics if r.key == RUBRIC for n, it in enumerate(r.items) if plan.gone and it is plan.gone[0]), None)
        draft = plan.rest(draft)
        self.draft, self.plan, self.scheme = draft, plan, scheme
        self.blocks: dict[int, _Piece] = {}
        self.titles: dict[int, _Piece] = {}
        for r in draft.rubrics:
            self.titles[id(r)] = self.title(f"title {r.key}", r.title, "## {} {{#x}}\n")
        for b in draft.blocks():
            c = b.callout
            if c is not None and id(c) not in self.titles:
                self.titles[id(c)] = self.title("callout", c.title, "## x {{#x}}\n\n> [!note] {}\n> x\n")
            if b.kind == "figure" or b.is_empty_callout:
                continue
            tokens, raw = Tokens(), b.raw.rstrip(" \t")  # a blank before the id is none of the text
            if _PLAIN.fullmatch(raw):
                tokens.add(raw)
            else:
                tokens = table_tokens(raw) if b.kind == "table" else text_tokens(raw)
            self.blocks[id(b)] = _Piece(b.id or b.raw[:20], tokens, _reads_as(b))

    @staticmethod
    def title(name: str, text: str, frame: str) -> _Piece:
        def good(s: str) -> bool:
            if not text:
                return not s
            try:
                draft, new = (read(frame.format(t)) for read, t in ((inter_article.parse_article, text), (parse_article, s)))
                return len(new.rubrics) == 1 and len(list(new.blocks())) < 2 and all(d.accepted for d in differences(draft, new))
            except ValueError:
                return False

        return _Piece(name, title_tokens(text), good)

    def write(self) -> str:
        """The body with every piece in its form of now, and the measurements in their place."""
        callouts: dict[int, inter_article.Callout] = {}

        def block(b: inter_article.Block) -> inter_article.Block:
            piece = self.blocks.get(id(b))
            x = inter_article.Block(b.id, b.kind, piece.text if piece else b.raw)
            if b.callout is not None:
                x.callout = callouts.setdefault(id(b.callout), replace(b.callout, title=self.titles[id(b.callout)].text))
            return x

        # the block of a measurement has the id of the measurement: the same in a library and in a copy to which a
        # project added blocks, and none that a new block gets
        new = [inter_article.Block(m.id, "item", write_inline([m])) for m in self.plan.measures]
        rubrics = [replace(r, title=self.titles[id(r)].text, items=[
            replace(it, blocks=[block(b) for b in it.blocks]) if isinstance(it, inter_article.Div) else block(it) for it in r.items]) for r in self.draft.rubrics]
        if self.plan.kind == "published":
            next(r for r in rubrics if r.key == RUBRIC).items[self.at : self.at] = new
        elif self.plan.kind == "new":
            rubric = next((r for r in rubrics if r.key == RUBRIC), None)
            if rubric is None:
                lang = str(self.draft.meta.get("lang") or "fr")
                names = self.scheme.rubrics.get(RUBRIC) or {}
                rubric = inter_article.Rubric(RUBRIC, names.get(lang) or names.get("fr") or RUBRIC, 2)
                rubrics.insert(_place(rubrics, self.scheme), rubric)
            rubric.items += new
        return inter_article.write_article(inter_article.Article({}, rubrics))

    def fit(self) -> None:
        """Give each piece the fewest escapes with which it reads as before."""
        for piece in (*self.blocks.values(), *self.titles.values()):
            if any(t.raw != t.safe for t in piece.tokens.items) and not shortest(piece.tokens, piece.good):
                raise ConvertError(f"{piece.name}: no form in 1.0 prints the same")

    def fit_numbers(self, new: Article) -> bool:
        """Escape the sign of the first ``3. text`` that the list it now stands in gives another number, also once
        its marks are accepted or rejected, which may take an item of the list away."""
        drafts = list(self.draft.blocks())
        news = [b for b in new.blocks() if not any(isinstance(s, Measure) for s in b.segments)]
        found = list(zip(drafts, news))
        if any(inter_critic.count_marks(b.raw) for b in drafts):
            text = write_article(new)
            for how in ("accept", "reject"):
                then = {n.id: n for n in parse_article(resolve(text, how)).blocks() if n.id}
                found += [(b, then[b.id]) for b in drafts if b.id in then]
        for b, n in found:
            m = NUMBERED.match(b.raw) if b.kind == "para" and n.kind == "item" else None
            if m and n.number != int(m[1]):
                tokens = self.blocks[id(b)].tokens
                at = next(k for k, t in enumerate(tokens.items) if t.raw == m[2])
                if at in tokens.escaped:
                    return False
                tokens.escaped = tokens.escaped | {at}
                return True
        return False


def _convert(draft: inter_article.Article, scheme: Scheme, refs: dict | None) -> tuple[Article, list[Note], _Plan]:
    try:
        plan = _measure_plan(draft, scheme, refs)
        meta = convert_meta(draft.meta)
        body = _Body(draft, plan, scheme)
        head = front_matter(meta)
        text = head + "\n" + body.write()
        a = _checked(draft, text, scheme, refs)
        if a is None:
            body.fit()
            for _ in range(1 + len(body.blocks)):
                try:
                    if not body.fit_numbers(parse_article(body.write())):
                        break
                except ArticleError:
                    break
            text = head + "\n" + body.write()
            a = _checked(draft, text, scheme, refs, True)
    except ConvertError:
        raise
    except ValueError as e:
        raise ConvertError(str(e)) from None
    notes = []
    for piece in (*body.titles.values(), *body.blocks.values()):
        for kind, detail in piece.tokens.notes:
            notes.append(Note(kind, f"{piece.name}: {_cut(detail)}"))
        if piece.tokens.escaped:
            notes.append(Note("escaped", f"{piece.name}: {_changed(piece)}"))
    if meta.get("title") != draft.meta.get("title") and "title" in meta:
        notes.append(Note("script" if re.search(r"<su[bp]>", meta["title"]) else "escaped", f"title: {meta['title']}"))
    if plan.kind:
        what = "; ".join(f"{m.id} {m.unit or '-'} {m.nature or '-'}{' ' + ','.join(m.when) if m.when else ''}" for m in plan.measures)
        notes.append(Note({"published": "measure"}.get(plan.kind, f"measure-{plan.kind}"), plan.check if plan.kind == "open" else what))
    return a, notes, plan


def _checked(draft: inter_article.Article, text: str, scheme: Scheme, refs: dict | None, last: bool = False) -> Article | None:
    """The article of this text when it prints as ``draft``; None, or at the ``last`` try ``ConvertError``, when it does not."""
    try:
        a = parse_article(text)
        marks = any(inter_critic.count_marks(b.raw) for b in draft.blocks())
        found = same_print(inter_article.write_article(draft), text, scheme, refs) if marks else differences(draft, a, scheme, refs)
        bad = next((d for d in found if not d.accepted), None)
        if bad is None:
            return a
        why = f"would print otherwise ({bad.where}): {_cut(bad.before)!r} -> {_cut(bad.after)!r}"
    except ValueError as e:
        why = str(e)
    if last:
        raise ConvertError(why)
    return None


def _cut(s: str, n: int = 80) -> str:
    s = " ".join(s.split())
    return s if len(s) <= n else s[: n - 1] + "…"


def _changed(piece: _Piece) -> str:
    """The surroundings of the first escape of a piece."""
    k = min(piece.tokens.escaped)
    at = len("".join(t.raw for t in piece.tokens.items[:k]))
    return ("…" if at > 15 else "") + _cut(piece.text[max(0, at - 15) :], 50)


def convert_import(built: inter_article.Article, scheme: Scheme, refs: dict | None = None) -> tuple[str, list[tuple[str, str]], dict[str, str], str]:
    """The file of an article that an importer built, in format 1.0; its rows for ``_import.csv``; the new id of each block
    that a measurement took the place of; and why its measurement is not settled, "" when it is. The article is converted
    from the text of its draft, so that what is converted is what the draft says when written out."""
    draft = inter_article.parse_article(inter_article.write_article(built))
    a, _, plan = _convert(draft, scheme, refs)
    return write_article(a), _import_rows(draft, plan), plan.moved(), _told(draft, plan) if plan.kind == "open" else ""


def _import_rows(draft: inter_article.Article, plan: _Plan) -> list[tuple[str, str]]:
    """``(block, section)`` for ``_import.csv``: where each block of an imported article came from, under the id that the
    block has in 1.0. The blocks that one measurement took the place of carry the id of its block."""
    source = draft.meta.get("source")
    sections = source.get("sections") if isinstance(source, dict) else None
    if not isinstance(sections, dict):
        return []
    gone = plan.moved()
    return [(gone.get(k, k), str(v)) for k, v in sorted(sections.items(), key=lambda x: _block_order(x[0]))]


def _block_order(block: str) -> tuple:
    m = re.fullmatch(r"b(\d+)", block)
    return (0, int(m[1]), "") if m else (1, 0, block)


# --- what a person looks at


_CHECKS = {
    "unit": ("l'unité manque dans le texte, ou n'y est pas une seule unité reconnue",
             "de eenheid ontbreekt in de tekst, of is er niet één herkende eenheid"),
    "nature": ("la nature manque dans le texte, ou n'y est pas une seule nature reconnue",
               "de aard ontbreekt in de tekst, of is er niet één herkende aard"),
    "line": ("les variantes ou alinéas sous la ligne n'ont pas les mêmes unités, natures ou valeurs par défaut que la ligne",
             "de varianten onder de regel hebben niet dezelfde eenheden, aarden of standaard als de regel zelf"),
    "numbers": ("les numéros ne lient pas chaque unité à un mode et une nature", "de nummers koppelen niet elke eenheid aan een meetcode en een aard"),
    "unnumbered": ("plusieurs unités et natures ou modes, sans numéros qui les lient", "meerdere eenheden en aarden of meetcodes, zonder nummers die ze koppelen"),
    "crossed": ("les numéros lient ce qui se contredit : un tiret à autre chose que PM, une unité à PM, ou un mode à une autre unité",
                "de nummers koppelen wat elkaar tegenspreekt: een streepje aan iets anders dan PM, een eenheid aan PM, of een meetcode aan een andere eenheid"),
    "default": ("les valeurs par défaut publiées ne mènent pas à une seule mesure", "de gepubliceerde standaarden leiden niet tot één meting"),
    "method": ("le texte ne lie pas avec certitude le choix du mode de mesurage aux mesures", "de tekst koppelt de keuze van de meetcode niet met zekerheid aan de metingen"),
    "sel": ("ce que le projet a choisi ne mène pas à une mesure", "wat het project koos leidt niet tot een meting"),
    "notation": ("un choix, un champ à remplir ou une propriété dans le texte, qu'une mesure ne peut contenir",
                 "een keuze, een in te vullen veld of een eigenschap in de tekst, die een meting niet kan bevatten"),
    "layout": ("les lignes ne suivent pas l'ordre habituel : un titre deux fois, ou dans une partie du texte", "de regels volgen niet de gewone opbouw: een kop tweemaal, of in een deel van de tekst"),
    "words": ("la mesure perdrait des mots publiés", "de meting zou gepubliceerde woorden verliezen"),
    "marks": ("le texte contient des marques à relire", "de tekst bevat markeringen om na te lezen"),
    "list": ("converti d'après le texte, mais le métré type donne une autre unité ou nature", "omgezet volgens de tekst, maar de lijst van de uitgave geeft een andere eenheid of aard"),
    "blank": ("converti, mais le mode contient un blanc à remplir (…)", "omgezet, maar de meetcode bevat een in te vullen plaats (…)"),
}


def _told(draft: inter_article.Article, plan: _Plan) -> str:
    """What a person looks at, in the language of the article."""
    return _CHECKS[plan.check][1 if draft.meta.get("lang") == "nl" else 0]


# --- the trace of the import


def _write(path: Path, data: bytes) -> None:
    """Replace a file in one step: whatever interrupts it, the file is the one of before or the new one."""
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def write_import(path: Path, rows: dict[str, list[tuple[str, str]]]) -> None:
    """Add the trace of these articles to ``_import.csv``, in place of what it held of them."""
    if not rows:
        return
    if path.is_file():
        with open(path, encoding="utf-8-sig", newline="") as fh:
            read = csv.reader(fh, delimiter=";")
            if next(read, None) != IMPORT_HEADER:
                raise ValueError(f"{path.name}: header must be {';'.join(IMPORT_HEADER)}")
            kept: dict[str, list[tuple[str, str]]] = {}
            for p, block, section in read:
                kept.setdefault(p, []).append((block, section))
        rows = {**kept, **rows}
    out = io.StringIO()
    w = csv.writer(out, delimiter=";", lineterminator="\n")
    w.writerow(IMPORT_HEADER)
    for p in sorted(rows):
        w.writerows((p, *r) for r in rows[p])
    _write(path, out.getvalue().encode("utf-8-sig"))
