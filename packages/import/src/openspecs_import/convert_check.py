# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Whether an article prints the same in format 1.0 as its draft in the intermediate model.

``same_print`` reads the draft with the reader of ``intermediate`` and the article with that of format 1.0, prints both
in base and project mode, every rubric included (also those that are not printed), and compares pair by pair and run by
run. It returns every difference; nothing is left out in silence. The kinds in ``ACCEPTED`` are those that the format
asks for; any other means that the text would change. The notation (ids, options, selections, parts) is compared too.
"""
from __future__ import annotations

import re
from dataclasses import replace
from typing import NamedTuple

from .article import Article, parse_article
from .critic import resolve_body
from .inline import Measure, Raw, Text, write_inline
from .intermediate import article as inter_article
from .intermediate import critic as inter_critic
from .intermediate import inline as inter_inline
from .intermediate import render as inter_render
from .intermediate.callouts import label as inter_label
from .measures import RUBRIC
from .render import md_plain, render_article_runs
from .runs import Run, merge_runs
from .scan import CONSTRUCT
from .scheme import Scheme, office_scheme
from .convert_text import has_literal_stars, new_link, new_value

__all__ = ["ACCEPTED", "Difference", "NUMBERED", "differences", "lost_words", "draft_runs", "same_notation", "same_print"]

ACCEPTED = {
    "numbered": "4.3: a paragraph '1. text' is an item that prints with the same number",
    "numbered-label": "4.6: the same, its number stands once, before the label of its variant (base mode only)",
    "callout-title": "4.4: a callout prints its title, or the label of its kind",
    "table-notation": "4.2: notation in a table is read, it was printed as typed",
    "table-stars": "5.2: stars that are signs of the text, '(*) ... (**)', print; half of them was taken for emphasis",
    "address-stars": "5.2: a star within a web address is a sign of it, it was taken for emphasis",
    "label-address": "4.6: a web address in the label of a variant is text, no link",
    "measure": "7: the published lines, choices and variants for unit, method and nature are measurements, which print every word of them",
    "lump-sum": "7: a published lump sum (fft) is a global price (PG) in EUR, or has the other nature that the text prints beside it",
    "measure-new": "7: the measurement of the front matter prints, where no published line tells one",
}
_ADDRESS = re.compile(r"https?://\S+")
NUMBERED = re.compile(r"(\d{1,9})([.)]) ")


class Difference(NamedTuple):
    kind: str
    where: str  # mode and place
    before: str
    after: str

    @property
    def accepted(self) -> bool:
        return self.kind in ACCEPTED


def _runs(runs) -> list[Run]:
    """Runs of the intermediate printer as those of format 1.0."""
    return merge_runs([Run(t, b, i, script, address=address) for t, b, i, script, address in runs])


def _text(runs: list[Run]) -> str:
    return "".join(r.text for r in runs)


def _trim(runs: list[Run]) -> list[Run]:
    """The runs without the blanks at both ends, which no reader shows and Markdown drops: an accepted or rejected
    mark leaves one, ``Béton {--x--}``."""
    runs = merge_runs(runs)
    while runs and not (text := runs[0].text.lstrip(" \t\n")):
        runs = runs[1:]
    if runs:
        runs = [runs[0]._replace(text=text), *runs[1:]]
    while runs and not (text := runs[-1].text.rstrip(" \t\n")):
        runs = runs[:-1]
    return [*runs[:-1], runs[-1]._replace(text=text)] if runs else []


def _without(runs: list[Run], start: str) -> list[Run] | None:
    """The runs after ``start``, None when they do not start with it, plain."""
    if not runs or runs[0][1:] != Run("")[1:] or not runs[0].text.startswith(start):
        return None
    return merge_runs([runs[0]._replace(text=runs[0].text[len(start) :]), *runs[1:]])


def _draft_cells(line: str) -> list[str]:
    """The cells of a row of the draft: ``\\|`` is a literal pipe."""
    line = line.strip().removeprefix("|")
    if line.endswith("|") and not line.endswith("\\|"):
        line = line[:-1]
    return [m.strip() for m in re.sub(r"(\\.)|\|", lambda m: m[1] or "\n", line).split("\n")]


def _draft_rows(raw: str) -> list[list[str]]:
    return [_draft_cells(ln) for ln in raw.split("\n") if ln.strip() and not set(ln.strip()) <= set("|-: ")]


def draft_runs(raw: str, mode: str, scheme=None, refs: dict | None = None) -> list[Run]:
    """What the text of a paragraph of the draft prints; links between articles, properties of others as their id."""
    ctx = inter_render.RenderContext(mode, "fr", scheme, refs or {})
    return _runs(inter_render.md_link_runs(inter_render._inline_md(inter_inline.parse_inline(raw), ctx)))


# --- one table, one pair


def _table(draft: str, new: list[list[list[Run]]]) -> list[tuple[str, str, str]]:
    rows = _draft_rows(draft)
    if len(rows) != len(new):
        return [("text", draft, "\n".join(" | ".join(map(_text, r)) for r in new))]
    out = []
    signs = any(has_literal_stars(c) for row in rows for c in row)
    for source, row, cells in zip([ln for ln in draft.split("\n") if ln.strip() and not set(ln.strip()) <= set("|-: ")], rows, new):
        if CONSTRUCT.search(source) or "[[" in source:
            out.append(("table-notation", source, " | ".join(map(_text, cells))))
            continue
        was = [_runs(inter_render.md_link_runs(c)) for c in row]
        for a, b in zip(was, cells):
            if _trim(a) != _trim(b):
                stars = signs and _text(a).replace("*", "") == _text(b).replace("*", "")
                out.append(("table-stars" if stars else "text", _shown(a), _shown(b)))
        if len(was) != len(cells):
            out.append(("text", _shown(was), _shown(cells)))
    return out


def _shown(runs) -> str:
    """Runs for a person: ``⟨bold:…⟩`` around what has a style."""
    if runs and isinstance(runs[0], list):
        return " | ".join(map(_shown, runs))
    out = []
    for r in runs:
        styles = [k for k in ("bold", "italic", "strike", "highlight", "code") if getattr(r, k)] + [x for x in (r.script, r.address) if x]
        out.append(f"⟨{','.join(styles)}:{r.text}⟩" if styles else r.text)
    return "".join(out)


def _pair(draft: tuple[str, object], new, lang: str) -> list[tuple[str, str, str]]:
    style, was = draft
    now_style, now = new
    kind, now_kind = style.rpartition("-")[2], now_style.rpartition("-")[2]
    if new.depth or any(q.kind is None for q in new.quote):
        shown = was if kind in ("table", "figure") else _shown(_runs(was))
        return [("text", f"{style}: {shown}", f"{now_style} within another block")]
    if kind == "table" and now_style == style:
        return _table(was, now)
    if kind == "figure" and now_style == style:
        return [] if was == now else [("text", was, now)]
    if kind in ("table", "figure") or now_kind in ("table", "figure", "rule"):
        return [("text", f"{style}: {was}", f"{now_style}: {now}")]
    was, now = _trim(_runs(was)), _trim(now)
    if style == "callout" and now_style == style:
        head = inter_label(new.quote[-1].kind, lang)
        title = _without(was, f"{head}{inter_render.NBSP if lang == 'fr' else ''}: ") or was
        return [("callout-title" if title == now and was != now else "text", _shown(was), _shown(now))] if was != now else []
    if kind == "para" and now_kind == "item" and new.marker and new.task is None and style[:-4] == now_style[:-4]:
        if merge_runs([Run(f"{new.marker} "), *now]) == was:
            return [("numbered", _text(was), f"{new.marker} {_text(now)}")]
        # base mode puts the label of a variant between the number of its first block and its text; a label that starts
        # with that number, "1. fft : 1. fft" before, gives it once: "1. fft : fft"
        for m in re.finditer(r": ", now[0].text if now else ""):
            label = now[0].text[: m.end()]
            rest = _without(now, label)
            if rest is not None and not label.startswith(f"{new.marker} ") and any(merge_runs([Run(f"{x}{label}{new.marker} "), *rest]) == was for x in ("", f"{new.marker} ")):
                return [("numbered-label", _text(was), f"{new.marker} {_text(now)}")]
        return [("text", _shown(was), f"{new.marker} {_shown(now)}")]
    if style != now_style or new.marker or new.task is not None:
        return [("text", f"{style}: {_shown(was)}", f"{now_style}: {new.marker} {_shown(now)}")]
    if was == now:
        return []
    shown = _text(now)
    if "*" in shown and _text(was).replace("*", "") == shown.replace("*", "") and "*" not in _ADDRESS.sub("", shown):
        return [("address-stars", _shown(was), _shown(now))]
    if shown.startswith(f"[{inter_render._UNSELECTED.get(lang, inter_render._UNSELECTED['en'])} : ") and "http" in shown and (
            _runs(inter_render.md_link_runs(inter_render._lit(shown))) == was):
        return [("label-address", _shown(was), _shown(now))]
    for m in re.finditer(r": ", now[0].text if now else ""):
        label = now[0].text[: m.end()]
        rest = _without(now, label)
        if rest is not None and "http" in label and merge_runs(
                [*_runs(inter_render.md_link_runs(inter_render._lit(label))), *rest]) == was:
            return [("label-address", _shown(was), _shown(now))]
    return [("text", _shown(was), _shown(now))]


# --- notation


def _plain(x):
    """Notation as data, whichever of the two modules read it, its values in the form of format 1.0."""
    if isinstance(x, (list, tuple)):
        return [_plain(y) for y in x if not isinstance(y, (Text, inter_inline.Text))]
    if isinstance(x, (inter_inline.Link,)):
        return "Link", new_link(x.target).split("|")[0]
    if type(x).__name__ == "Link":
        return "Link", x.target.split("|")[0]
    if hasattr(x, "__dataclass_fields__"):
        return type(x).__name__, {k: _plain(getattr(x, k)) for k in x.__dataclass_fields__}
    return x


def _values(x):
    """``_plain`` data of the intermediate reader with its scripts as tags."""
    if isinstance(x, tuple) and len(x) == 2 and isinstance(x[1], dict):
        printed = {"Option": ("label",), "Prop": ("name", "value", "attrs"), "Fill": ("hint", "value", "attrs")}.get(x[0], ())
        return x[0], {k: ({a: new_value(b) if a == "value" else b for a, b in v.items()} if k == "attrs" else new_value(v))
                      if k in printed and v is not None else _values(v) for k, v in x[1].items()}
    if isinstance(x, list):
        return [_values(y) for y in x]
    return x


def same_notation(draft: list, new: list) -> bool:
    """Whether two lists of segments hold the same constructs, links and marks."""
    if any(isinstance(s, Raw) for s in new):
        return False
    return _values(_plain(draft)) == _plain(new)


# --- an article


def _outline(rubrics) -> list:
    out = []
    for r in rubrics:
        out.append((r.key, r.level, list(r.classes)))
        for it in r.items:
            if hasattr(it, "blocks"):
                out.append((it.kind, it.id, dict(it.attrs), [b.id for b in it.blocks]))
            else:
                out.append(it.id)
    return out


_LABEL = re.compile(r"\A\s*(?:unité de mesure|meeteenheid|code de mesurage|meetcode|nature du marché|aard van (?:de )?overeenkomst)\b\s*[:,]?\s*", re.I)
_BY_NUMBER = re.compile(r"\A\s*(?:\d\s*\.\s*\d\s+(?=(?-i:[A-Z])|[a-z]{1,3}\Z)|\d{1,2}\s*(?:\.\s*,\s*|[.,](?!\d+\s*(?:m|cm|kg))\s*|(?:et|ou|en|of)\s+(?=\d)|(?=\s[A-Z]{2}\b))(?:(?:et|ou|en|of)\s+(?=\d))?)+")
_OPTION = re.compile(r"\boption\s*\d\b(?:\s*\(\s*par défaut\s*\))?", re.I)  # the number of an alternative, "OPTION 2 : …"
_BESIDE = frozenset("par per défaut standaard choix opéré of ou et".split())  # words of the lists, not of what they say
_IN_OPTION = frozenset("a à au aux d de des du en l la le les".split())  # "au volume net" on the line, "Volume net : …" below it


def _bare(text: str) -> list[str]:
    """The words of a text in order, whatever stands between them."""
    return re.findall(r"[^\W_]+", text.casefold().replace("²", "2").replace("³", "3"))


def lost_words(rubric: inter_article.Rubric, kept: list[list[Run]], made: list[Measure], scheme, refs: dict | None = None) -> list[str]:
    """The published words of a rubric ``measure`` that neither the texts that stay (``kept``) nor the measurements print, and
    each line of four words or more that is broken up. Left aside: labels, the numbers of alternatives, and how a unit
    or a nature is written when a measurement has it. It reads the text on its own, not through ``published``."""
    from .importers import bbw, doca  # which import the module that uses this
    from .measures import method_text

    scheme = scheme or office_scheme()
    now = [_bare(_text(x)) for x in (*kept, *(method_text(m.method) for m in made))]
    has = {w for x in now for w in x}
    whole = " | ".join(" ".join(x) for x in now)
    units = {m.unit for m in made} | ({"m", "lm"} if {m.unit for m in made} & {"m", "lm"} else set())
    natures = {m.nature for m in made}
    spelled = {w for t in (bbw._UNITS, doca._UNITS) for name, key in t.items() if key in units or key == "fft" and "EUR" in units for w in _bare(name)}
    spelled |= {w for key in natures for name in (key, *scheme.natures.get(key, {}).values(), *(a for a, k in scheme.nature_aliases.items() if k == key)) for w in _bare(name)}
    if "lm" in units:
        spelled |= {"lopende", "meter", "mct"}
    if "PG" in natures:
        spelled |= {"som", "over", "het", "geheel"}
    out: list[str] = []
    for it in rubric.items:
        for b in it.blocks if isinstance(it, inter_article.Div) else [it]:
            choice = any(isinstance(s, inter_inline.Choice) for s in b.segments)
            for line in _text(draft_runs(b.raw, "base", scheme, refs)).split("\n"):
                words = _bare(_BY_NUMBER.sub("", _LABEL.sub("", _OPTION.sub("", line), count=1), count=1))
                lost = [w for w in words if w not in has and w not in spelled and w not in _BESIDE and not (choice and (w.isdigit() or w in _IN_OPTION))]
                while words and words[0] in spelled:  # the nature, before what else its line says
                    words.pop(0)
                if not lost and len(words) > 3 and not choice and " ".join(words) not in whole:
                    lost = [" ".join(words)]
                out += lost
    return out


def _measurements(draft: inter_article.Article, new: Article, scheme, refs: dict | None = None) -> tuple[list[Difference], object, object]:
    """The differences that measurements make, and both articles without them."""
    held = [b for b in new.blocks() if any(isinstance(s, Measure) for s in b.segments)]
    now = {b.id: b for b in new.blocks() if not any(b is x for x in held)}
    was = next((r for r in draft.rubrics if r.key == RUBRIC), None)
    rubrics, gone = [], []
    for r in draft.rubrics:
        items = []
        for it in r.items if r is was and held else []:
            blocks = it.blocks if isinstance(it, inter_article.Div) else [it]
            if any(b.id is not None and b.id not in now for b in blocks):
                gone += blocks
            elif it is blocks[0] and (m := _LABEL.match(it.raw)) and not _LABEL.match(now[it.id].raw if it.id in now else it.raw):
                items.append(replace(it, raw=(raw := it.raw[m.end() :]), segments=inter_inline.parse_inline(raw)))  # about all alternatives, each of which prints the label
            else:
                items.append(it)
        rubrics.append(replace(r, classes=[], items=items if r is was and held else r.items))
    drop = {id(b) for b in held}
    after = [replace(r, classes=[], items=[it for it in r.items if id(it) not in drop]) for r in new.rubrics]
    if was is None:
        after = [r for r in after if r.items or r.key != RUBRIC]
    before = inter_article.Article(draft.meta, rubrics)
    out: list[Difference] = []
    if held:
        made = [s for b in held for s in b.segments if isinstance(s, Measure)]
        shown = "\n".join(write_inline([m]) for m in made)
        source = "\n".join(_text(draft_runs(b.raw, "base", scheme, refs)) for b in gone)
        if gone:
            rest = [draft_runs(b.raw, "base", scheme, refs) for r in rubrics if r.key == RUBRIC for it in r.items for b in getattr(it, "blocks", [it])]
            lost = lost_words(was, rest, made, scheme, refs)
            out.append(Difference("text" if lost else "measure", f"rubric {RUBRIC}", f"lost: {', '.join(lost)}" if lost else source, shown))
            if re.search(r"\bfft\b", source, re.I) and (sums := [write_inline([m]) for m in made if m.unit == "EUR"]):
                said = [x for x in source.split("\n") if re.search(r"\b(?:fft|PG|QF|PM)\b", x, re.I)]
                out.append(Difference("lump-sum", f"rubric {RUBRIC}", " / ".join(said), "\n".join(sums)))
        else:
            entries = [(e.get("unit"), e.get("nature"), _words(new_value(e.get("code") or ""))) for e in draft.meta.get("measure") or []]
            good = entries == [(m.unit, m.nature, m.method) for m in made]
            out.append(Difference("measure-new" if good else "text", f"rubric {RUBRIC}", "\n".join(map(str, entries)), shown))
    return out, before, Article(new.meta, after)


def _has_ids(a: Article) -> bool:
    return any(b.id is not None for b in a.blocks()) or any(r.id for r in a.rubrics)


def _drop_ids(a: inter_article.Article) -> None:
    """A library without block ids, as a new import writes it: the ids of the draft are no difference."""
    for r in a.rubrics:
        for it in r.items:
            for b in getattr(it, "blocks", [it]):
                b.id = None


def _words(s: str) -> str:
    return " ".join(s.split())


def differences(draft: inter_article.Article, new: Article, scheme: Scheme | None = None, refs: dict | None = None,
                drop_empty: bool = False) -> list[Difference]:
    """``same_print`` of two articles that are read and hold no marks. ``drop_empty``: the blocks that the two ways of
    rejecting a mark leave empty are no difference."""
    out, before, after = _measurements(draft, new, scheme, refs)
    lang = draft.meta.get("lang") or "fr"
    if not _has_ids(new):
        _drop_ids(before)
    if not drop_empty and _outline(before.rubrics) != _outline(after.rubrics):
        return [*out, Difference("text", "outline", str(_outline(before.rubrics)), str(_outline(after.rubrics)))]
    if [r.classes for r in draft.rubrics] != [r.classes for r in new.rubrics if any(r.key == x.key for x in draft.rubrics)]:
        out.append(Difference("text", "rubrics", "classes", "classes"))
    if not drop_empty:
        for b, n in zip(before.blocks(), after.blocks()):
            if b.kind != "table" and not same_notation(b.segments, n.segments):
                out.append(Difference("text", f"notation {b.id}", str(b.segments), str(n.segments)))
    if new.open_comment is not None:
        out.append(Difference("text", "comment", "", "a comment that is never closed"))
    a, b = str(draft.meta.get("title", "")), str(new.meta.get("title", ""))
    if inter_render.md_plain(a) != md_plain(b):
        out.append(Difference("text", "title", inter_render.md_plain(a), md_plain(b)))
    every = replace(scheme, rubrics={}) if scheme is not None else None
    for mode in ("base", "project"):
        was = inter_render.render_article_runs(before, every, refs or {}, mode, lang)
        now = render_article_runs(after, every, refs or {}, mode, lang)
        was = [x for x in was if x[0].rpartition("-")[2] != "table" or _draft_rows(x[1])]  # a table without text did not print
        if drop_empty:
            was, now = [x for x in was if x[1]], [x for x in now if x[1]]
        if len(was) != len(now):
            out.append(Difference("text", mode, f"{len(was)} blocks", f"{len(now)} blocks"))
        for n, (x, y) in enumerate(zip(was, now)):
            out += [Difference(kind, f"{mode} {n}", p, q) for kind, p, q in _pair(x, y, lang)]
    return out


def same_print(draft_text: str, text: str, scheme: Scheme | None = None, refs: dict | None = None) -> list[Difference]:
    """Every difference between what a draft prints and what the article of format 1.0 prints. An article with marks to
    review is compared twice, with all of them accepted and with all of them rejected."""
    draft, new = inter_article.parse_article(draft_text), parse_article(text)
    if not inter_critic.count_marks(inter_critic.split_front(draft_text)[1]):
        return differences(draft, new, scheme, refs)
    out, before, after = _measurements(draft, new, scheme, refs)
    if _outline(before.rubrics) != _outline(after.rubrics):
        out.append(Difference("text", "outline", str(_outline(before.rubrics)), str(_outline(after.rubrics))))
    for b, n in zip(before.blocks(), after.blocks()):
        if b.kind != "table" and not same_notation(b.segments, n.segments):
            out.append(Difference("text", f"notation {b.id}", str(b.segments), str(n.segments)))
    for how in ("accept", "reject"):
        x = inter_article.parse_article(inter_critic.resolve_body(draft_text, how)[0])
        y = parse_article(resolve_body(text, how)[0])
        out += [d._replace(where=f"{how}, {d.where}") for d in differences(x, y, scheme, refs, True)
                if not (d.kind.startswith("measure") and d in out)]
    return out
