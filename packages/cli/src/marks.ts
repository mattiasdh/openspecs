// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs marks` and `openspecs resolve`: the review marks of articles, in their text and in their title.
import { findBroken, findCritic, resolveCritic, type CriticMeta, type CriticSpan } from 'openspecs-core/critic';
import { splitFrontMatter } from 'openspecs-core/frontmatter';
import { readFrontMatter } from 'openspecs-core/meta';
import { setTitle } from 'openspecs-project';
import { text, type Command } from './command.ts';
import { articleFiles, readText, Refused, writeAll, type Change } from './files.ts';
import { holding, WHO, WHO_HELP, whoIs } from './locking.ts';
import { brokenLabel, reviewLabel } from './project.ts';

/** `head`, the front matter through its closing line, and `body`, the rest; their line ends as they are. */
function parts(source: string): { head: string; body: string } {
  const front = splitFrontMatter(source.replace(/\r\n/g, '\n')).fm.replace(/\n\n$/, '\n');
  let at = 0;
  for (let n = front.split('\n').length - 1; n > 0; n -= 1) at = source.indexOf('\n', at) + 1;
  if (front && !front.endsWith('\n')) at = source.length;
  return { head: source.slice(0, at), body: source.slice(at) };
}

/** The title in the front matter, when it is a text; '' else. */
function titleOf(source: string): string {
  try {
    const title = readFrontMatter(source)?.title;
    return typeof title === 'string' ? title : '';
  } catch {
    return '';
  }
}

const metaOf = (meta: CriticMeta, key: string): string => Object.entries(meta).find(([k]) => k.toLowerCase() === key)?.[1] ?? '';

/** What `marks` says of the marks of a text, by offset. */
function rows(t: string): { at: number; row: string }[] {
  const oneLine = (s: string): string => s.replace(/\r/g, '').replaceAll('\n', ' ');
  const said = (m: CriticSpan): string => t.slice(m.openEnd, m.partEnd)
    + (m.kind === 'sub' ? ` -> ${t.slice(m.midEnd, m.closeStart)}` : '')
    + (m.rationale ? ` (${t.slice(m.rationale.openEnd, m.rationale.partEnd)})` : '');
  return [
    ...findCritic(t).map((m) => ({ at: m.start, row: `${m.kind} ${metaOf(m.meta, 'author') || '-'} ${metaOf(m.meta, 'date') || '-'} ${oneLine(said(m))}` })),
    ...findBroken(t).map(({ at, reason }) => ({ at, row: `broken ${reason}` })),
  ].sort((a, b) => a.at - b.at);
}

export const marks: Command = {
  usage: '<article file or folder>',
  about: 'list the review marks of articles',
  help: `A line for each mark: file:line, its kind (ins, del, sub, comment, hl, ai), author, date and text; for a
broken one, why it is broken. Ends with 1 when a mark is broken: it has to be repaired by hand.`,
  options: {},
  takes: [1, 1],
  run([path]) {
    let [open, broken] = [0, 0];
    for (const file of articleFiles(path!)) {
      const source = readText(file);
      const { head, body } = parts(source);
      const count = (t: string): number => t.split('\n').length - 1;
      const titleLine = head.split('\n').findIndex((l) => /^(?:title|'title'|"title")\s*:/.test(l)) + 1;
      const found = [
        ...rows(titleOf(source)).map(({ row }) => ({ line: titleLine || 1, row })),
        ...rows(body).map(({ at, row }) => ({ line: count(head) + 1 + count(body.slice(0, at)), row })),
      ];
      for (const { line, row } of found) {
        console.log(`${file}:${line} ${row}`);
        if (row.startsWith('broken ')) broken += 1;
        else open += 1;
      }
    }
    console.log(reviewLabel(open) + (broken ? ` and ${brokenLabel(broken)}` : ''));
    return broken ? 1 : 0;
  },
};

export const resolve: Command = {
  usage: '<article file or folder> --accept | --reject',
  about: 'accept or reject the review marks of articles',
  help: `      --accept    keep what is inserted and the new text, drop what is deleted
      --reject    the reverse. Remarks go and highlights lose their signs in both
      --author    only the marks with this author; the others stay as they are written
${WHO_HELP}

A broken mark stays: it has to be repaired by hand.`,
  options: { accept: { type: 'boolean' }, reject: { type: 'boolean' }, author: { type: 'string' }, ...WHO },
  takes: [1, 1],
  run([path], values) {
    if (!!values.accept === !!values.reject) throw new Refused('give --accept or --reject');
    const who = whoIs(values);
    const mode = values.accept ? 'accept' : 'reject';
    const author = text(values, 'author');
    const chosen = (m: CriticSpan): boolean => author === undefined || metaOf(m.meta, 'author') === author;
    const done: (Change & { count: number })[] = [];
    for (const file of articleFiles(path!)) {
      const was = readText(file);
      const title = titleOf(was);
      const { head, body } = parts(was);
      const count = [title, body].reduce((n, t) => n + findCritic(t).filter(chosen).length, 0);
      if (!count) continue;
      const settled = resolveCritic(title, mode, chosen).trim();
      const front = settled === title || !findCritic(title).some(chosen) ? head : setTitle(head, settled);
      done.push({ path: file, was, now: front + resolveCritic(body, mode, chosen), count });
    }
    holding(done.map((d) => d.path), who, () => writeAll(done));
    for (const { path: file, count } of done) console.log(`${file}: ${count} ${count === 1 ? 'mark' : 'marks'} resolved`);
    if (!done.length) console.log('0 marks resolved');
    return 0;
  },
};
