# SPDX-License-Identifier: MPL-2.0
# Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""CriticMarkup marks beyond the shared cases."""
import time

import pytest

from openspecs_import.critic import KINDS, broken_marks, count_marks, find_marks, has_opener, resolve


def test_reads_the_six_marks_with_and_without_prefix():
    assert KINDS == ("ins", "del", "sub", "comment", "hl", "ai")
    m = find_marks("{++a++}")[0]
    assert (m.kind, m.prefix, m.end) == ("ins", "", 7)
    assert find_marks("{--a--}")[0].kind == "del"
    s = find_marks("{~~a~>b~~}")[0]
    assert (s.kind, s.open_end, s.part_end, s.mid_end, s.close_start) == ("sub", 3, 4, 6, 7)
    assert find_marks("{>>a<<}")[0].kind == "comment"
    assert find_marks("{==a==}")[0].kind == "hl"
    assert find_marks("{=+a+=}")[0].kind == "ai"
    p = find_marks('{author="Editor" date="2026-06-14"++x++}')[0]
    assert p.meta == {"author": "Editor", "date": "2026-06-14"}
    assert p.prefix == 'author="Editor" date="2026-06-14"'
    assert find_marks('{author="Editor"~~old~>new~~}')[0].meta["author"] == "Editor"


@pytest.mark.parametrize("bad", [
    '{ ++a++}', '{author="Editor ++a++}', '{author=Editor++a++}', '{author="a{b"++x++}', '{++a\\++}', '{~~a~~}', '{++a', '\\{++a++}',
])
def test_malformed_marks_give_nothing(bad):
    assert find_marks(bad) == []


def test_prefixes_as_the_plugin_reads_them():
    for text, meta in (('{author="Editor" ++a++}', {"author": "Editor"}), ('{ Author="x"\t++a++}', {"Author": "x"}),
                       ('{author="a"  date="b"++x++}', {"author": "a", "date": "b"}), ('{a="1" a="2"++x++}', {"a": "1"})):
        m, = find_marks(text)
        assert m.meta == meta and m.end == len(text)
    assert find_marks('{Author="x"++a++}')[0].get("author") == "x"
    assert resolve('{Author="x"++a++}{++b++}', "reject", "x") == "{++b++}"


def test_a_mark_in_a_mark_is_text_of_the_outer_one():
    assert [(m.start, m.end) for m in find_marks("{++a {++b++} c++}")] == [(0, 12)]


def test_a_mark_over_lines_and_blocks():
    t = "a {++b\n\n- c++} d {--e\nf--}\n"
    assert [m.kind for m in find_marks(t)] == ["ins", "del"]
    assert resolve(t, "accept") == "a b\n\n- c d \n" and resolve(t, "reject") == "a  d e\nf\n"


def test_marks_in_code_and_comments_are_text():
    t = "`{++a++}` %%{++b++}%% <!-- {++c --> \\{++d++}\n\n```\n{++e++}\n```\n\n    {++f++}\n\n> ~~~\n> {++g\n\n{++`++}`h++}\n"
    for text in (t, t.replace("\n", "\r\n")):
        marks = find_marks(text)
        assert [text[m.open_end : m.part_end] for m in marks] == ["`++}`h"]
        assert broken_openers(text) == []
        assert has_opener(text) and not has_opener(text[: marks[0].start])


def test_a_backtick_does_not_pair_with_one_in_another_paragraph():
    assert count_marks("a ` b\n\n{++c++} ` d") == 1
    assert count_marks("a ` b\n{++c++} ` d") == 0


def test_rationale_counts_and_resolution():
    t = "A {~~x~>y~~}{>>why<<} B {++c++}. {>>alone<<} {==h==}\n{>>next<<} {=+z+=} \t{>>reason<<}."
    marks = find_marks(t)
    assert [(m.kind, m.rationale is not None) for m in marks] == [
        ("sub", True), ("ins", False), ("comment", False), ("hl", False), ("comment", False), ("ai", True)]
    assert count_marks(t) == 6
    assert resolve(t, "accept") == "A y B c.  h\n z."
    assert resolve(t, "reject") == "A x B .  h\n ."


@pytest.mark.parametrize("s,reason", [
    ("{++a", "no closing '++}'"),
    ("{~~a~~}", "a substitution needs '~>'"),
    ("{++a\\", "no closing '++}'"),
    ("{=+a++}", "no closing '+=}'"),
])
def test_a_broken_mark_has_a_reason(s, reason):
    assert broken_marks(s) == [(0, reason)]


def test_comment_after_comment_is_no_rationale():
    marks = find_marks("{>>a<<}{>>b<<}")
    assert len(marks) == 2
    assert [m.rationale for m in marks] == [None, None]


def test_resolve_removes_paragraph_emptied_to_its_block_id():
    assert resolve("a\n\n{>>c<<} ^b3\n", "accept") == "a\n"
    assert resolve("a\n\n{>>c<<} ^b3\n", "reject") == "a\n"


def test_resolve_keeps_cr_of_crlf_lines():
    assert resolve("{++a++}\r\nb", "accept") == "a\r\nb"
    assert resolve("{++a++}\r\nb", "reject") == "b"


def test_resolve_author_filter_and_count():
    from openspecs_import.critic import resolve, resolve_counting
    t = '{author="A"++a++}{>>why<<} {author="B"--b--} {==h==}'
    assert resolve_counting(t, "accept", "A") == ('a {author="B"--b--} {==h==}', 1)
    assert resolve(t, "reject") == " b h"
    assert resolve_counting("plain", "accept")[1] == 0


def test_resolve_body_leaves_front_matter_alone():
    from openspecs_import.critic import resolve_body, review_label, split_front
    t = '﻿---\nx-note: "{++keep++}"\n---\n\nA {++b++}\n'
    assert resolve_body(t, "accept") == ('﻿---\nx-note: "{++keep++}"\n---\n\nA b\n', 1)
    assert "".join(split_front(t)) == t and split_front("a\nb") == ("", "a\nb")
    assert review_label(1) == "1 mark to review" and review_label(0) == "0 marks to review"


def broken_openers(text):
    return [i for i, _ in broken_marks(text)]


# --- an emptied line inside a paragraph ------------

@pytest.mark.parametrize("text,mode,out", [
    # a line inserted as the first line of a paragraph: rejecting it keeps the blank line
    ("T. ^b6\n\n{author=\"Editor\"++Le mesurage suit les règles du marché.++}\nSuite. ^b7\n", "reject",
     "T. ^b6\n\nSuite. ^b7\n"),
    ("T. ^b6\n\n{++L.++}\nSuite. ^b7\n", "accept", "T. ^b6\n\nL.\nSuite. ^b7\n"),
    # a middle line: dropped, the paragraph stays one
    ("a\n{++x++}\nb ^b2", "reject", "a\nb ^b2"),
    ("a\n{--x--}\nb ^b2", "accept", "a\nb ^b2"),
    # a last line without id
    ("a ^b1\n\nb\n{++x++}\n\nc ^b3", "reject", "a ^b1\n\nb\n\nc ^b3"),
    # the last line left with its id alone: the id goes to the line before
    ("a\n{++x++} ^b2", "reject", "a ^b2"),
    ("a\n{--x--} ^b2\n", "accept", "a ^b2\n"),
    ("- a\n{++x++} ^b2", "reject", "- a ^b2"),
    # a whole paragraph emptied, one line or several: removed with the blank line before
    ("a ^b1\n\n{++x++}\n\nc", "reject", "a ^b1\n\nc"),
    ("a ^b1\n\n{++x++}\n{++y++} ^b2\n\nc ^b3", "reject", "a ^b1\n\nc ^b3"),
    ("a ^b1\n\n{++x++}\n{++y++}", "reject", "a ^b1"),
    ("a ^b1\n\n{>>c<<} ^b3\n", "accept", "a ^b1\n"),
])
def test_resolve_an_emptied_line_keeps_the_paragraphs(text, mode, out):
    assert resolve(text, mode) == out


def test_resolve_leaves_no_id_alone():
    # an emptied block goes with its id, wherever it stands
    assert resolve("## T {#k}\n{++x++} ^b1\n", "reject") == "## T {#k}\n"
    assert resolve("| a |\n{++x++} ^b1\n", "reject") == "| a |\n"
    assert resolve("a ^b1\n{++x++} ^b2\n", "reject") == "a ^b1\n"
    assert resolve(":::variant#v1\n{++x++} ^b1\n:::\n", "reject") == ":::variant#v1\n:::\n"
    assert resolve("{++x++} ^b1", "reject") == "" and resolve("{++x++}^b1\n\nb", "reject") == "b"
    assert resolve("```\nx\n```\n{++y++} ^b1\n", "reject") == "```\nx\n```\n"


@pytest.mark.parametrize("text,out", [
    # what an emptied block parted stays apart
    ("a ^b1\n### {++T++}\nb ^b2", "a ^b1\n\nb ^b2"),
    ("> a\n>\n> ### {++T++}\n> b", "> a\n>\n> b"),
    ("> a\n### {++T++}\n> b", "> a\n\n> b"),
    ("- a\n- {++b++}\n- c", "- a\n- c"),
    ("a\n- {++b++}\n2. c", "a\n\n2. c"),
    # one of the blank lines around it goes, that of the inner quote if there is a choice
    ("> a\n\n> {++x++}\n>\n> b", "> a\n\n> b"),
    ("a\n\n> - {++x++}\n\nb", "a\n\nb"),
    # items in one line, and an item kept for what stands in it
    ("- - {++a++}\n  - b", "- \n  - b"),
    ("- - {++a++}\n- b", "- b"),
    ("- #### {++a++}\n    - {++b++}\n  > c", "- \n  > c"),
    ("- {++a++}\n    - {++b++}\n- c", "- c"),
    ("- [x] {++a++} ^b1\n\n  ```\n  b\n  ```", "- [x] \n  ```\n  b\n  ```"),
    ("1. {++a++}\n   b", "1. b"),
    # a marker or number that is text, and a mark behind text
    ("a\n2. {++b++} ^b1", "a\n2.  ^b1"),
    ("[x] {++b++} ^b1", "[x]  ^b1"),
    # an underlined heading, the id of a table that stays
    ("{++T++}\n===\n\na", "a"),
    ("| t |\n\n{++x++}\n\n^b4\n", "| t |\n\n^b4\n"),
])
def test_resolve_what_an_emptied_block_leaves(text, out):
    assert resolve(text, "reject") == out
    assert resolve(text.replace("\n", "\r\n"), "reject") == out.replace("\n", "\r\n")


def test_a_code_block_protects_a_closing_sign_and_a_comment_does_not():
    text = "{++a\n\n~~~\nb ++} c\n~~~\n\nd++} e {++f %%g++}%%"
    for t in (text, text.replace("\n", "\r\n")):
        assert [t[m.start : m.end].split()[-1] for m in find_marks(t)] == ["d++}", "%%g++}"]
    assert broken_openers("{++a\n\n    b ++} c") == [0]


@pytest.mark.parametrize("front", ["Un {++mot++}", "- {++a++}", "# {++a++}"])
def test_two_rules_around_text_are_no_front_matter(front):
    from openspecs_import.critic import split_front
    text = f"---\n{front}\n---\nb"
    assert split_front(text) == ("", text) and split_front("\ufeff" + text) == ("\ufeff", text)
    assert split_front("---\r\na: b\r\n---\r\nc") == ("---\r\na: b\r\n---\r\n", "c")
    assert split_front("---\na: [\n---\nc") == ("---\na: [\n---\n", "c")  # a mapping that is not well formed


# --- broken openers --------------------------------------------------------------------

@pytest.mark.parametrize("text,offsets", [
    ('{author="Editor"++et ses joints++. ^b1', [0]),
    ("a {++b++} {--c", [10]),
    ("{#key} {choice#c1: o1=a | o2=b} {fill#x: y} {prop#p1}", []),
    ("\\{++a and {++b++}", []),
    ("{++a {++b++} c++}", []),
    ("{++a\nb++}", []),
    ("x {~~a~~} y {==ok==}", [2]),
    ("ok\n{++a", [3]),
    ("| {++a | b |\n### T {==x {#k}", [2, 19]),
    ("", []),
])
def test_broken_openers(text, offsets):
    assert broken_openers(text) == offsets


@pytest.mark.parametrize("unit", ["{++", "{++a ", "{++a++} ", "{~~", "{~~a~>b", "{>>", "{=+", "`", "`` ` ", "%%", '{a="b" ', '{a="',
                                  "\n", "```\n{++a++}\n", "    {++a++}\n", "> {++a++}\n", "{++`", "- {++a++}\n",
                                  "- {++a++}\n    - b\n", "{++x++}\n\n^b1\n\n", "```\n{++\n```\n{++", "### {++a++}\n"])
def test_time_grows_with_the_length_only(unit):
    for tail in ("", "~~}++}<<}"):
        text = "{++x++}\n\n" + unit * (100_000 // len(unit)) + tail
        start = time.perf_counter()
        broken_marks(text), resolve(text, "accept"), has_opener(text[8:])
        assert time.perf_counter() - start < 5
