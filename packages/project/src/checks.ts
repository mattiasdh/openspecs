// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What does not fit between an outline, its articles and its quantities: what each article says of its
// measurements in this project, and the quantity lines (`quantities.ts`). Whether a clause is complete, and
// whether its text contradicts its measurement, is the work of `openspecs-import validate`.
import { keysOf } from 'openspecs-core/measure';
import { ArticleError } from 'openspecs-core/model/blocks';
import { OFFICE_CODES, type Codes } from 'openspecs-core/office';
import { readableError } from 'openspecs-core/readable';
import type { ArticleIndex } from './index-articles.ts';
import { issue } from './issues.ts';
import { compareAnswers, type AnswerDiff } from './languages.ts';
import { ArticleFormatError } from './meta.ts';
import { lotArticles } from './nodes.ts';
import type { Tree } from './outline.ts';
import { checkQuantities, measureReader, type ProjectIssue, type QtyLine } from './quantities.ts';

/** A heading with notation: what `readableError` looks at closer. */
const HELD = String.raw`\{(?:choice|fill|prop|ref|measure)#`;
const HEADING = new RegExp(`^ {0,3}#{1,6}[ \\t].*${HELD}|^.*${HELD}.*\\r?\\n {0,3}(?:-+|=+)[ \\t]*$`, 'm');

/** What `compareAnswers` finds; nothing for a file that is not read, which is reported elsewhere. */
function answerDiffs(main: string, translation: string): AnswerDiff[] {
  try {
    return compareAnswers(main, translation);
  } catch (e) {
    if (e instanceof ArticleError || e instanceof ArticleFormatError) return [];
    throw e;
  }
}

/**
 * The issues of a project. A measurement in the text of a level 1 node (E-PROJECT-LEVEL1); notation in the title
 * of a rubric (E-RUBRIC); several measurements to which the selections lead (E-MEASURE), or of which nothing says
 * which counts, so that the first does (W-MEASURE-OPEN); languages that
 * lead to different ones (E-MEASURE-LANG); languages that give different answers (W-ANSWER-LANG); and
 * `checkQuantities`. `read` gives the text of an article
 * file, null when it cannot be read.
 */
export function projectChecks(p: Tree, index: ArticleIndex, read: (rel: string) => string | null, lines: readonly QtyLine[], codes: Codes = OFFICE_CODES): ProjectIssue[] {
  const out: ProjectIssue[] = [];
  const measured = measureReader(read);
  const level1 = new Map(p.lots.flatMap((l) => (l.article ? [[l.article, l.key] as const] : [])));
  for (const article of new Set(p.lots.flatMap(lotArticles))) {
    const entry = index.byId.get(article);
    if (!entry) continue;
    for (const { rel: file } of entry.files) {
      const text = read(file) ?? '';
      const error = HEADING.test(text) ? readableError(text) : null;
      if (error?.code === 'E-RUBRIC') out.push({ ...issue('E-RUBRIC', error.message, { article, file }), line: error.line });
    }
    const { mainRel } = entry;
    const main = mainRel && entry.files.length > 1 ? read(mainRel) : null;
    if (main !== null) {
      const answers = entry.files.filter(({ rel }) => rel !== mainRel).flatMap(({ rel, lang }) => {
        const text = read(rel);
        const diffs = text === null ? [] : answerDiffs(main, text);
        return diffs.length ? [{ lang, diffs }] : [];
      });
      if (answers.length) {
        const said = answers.map(({ lang, diffs }) => `${lang}: ${diffs.map((d) => `${d.kind} ${d.id}`).join(', ')}`).join('; ');
        out.push({ ...issue('W-ANSWER-LANG', `${article}: the languages do not give the same answers (${said})`, { article, file: mainRel! }), answers });
      }
    }
    const lot = level1.get(article);
    if (lot !== undefined) {
      // once, for the main file when it has one
      const file = [entry.mainRel, ...entry.files.map((f) => f.rel)].find((rel) => measured(rel).all.length);
      if (file) out.push(issue('E-PROJECT-LEVEL1', `${article}: the text of a level 1 node (${lot}) has a measurement; measurements start at level 2`, { article, file, lot }));
      continue;
    }
    const { clash, open, used: first, list } = measured(entry.mainRel);
    if (clash.length) {
      const measures = [...new Map(clash.map((m) => [m.id, m])).values()];
      out.push({ ...issue('E-MEASURE', `${article}: what is selected leads to several measurements, ${measures.map((m) => m.id).join(', ')}: none is in use`, { article, file: entry.mainRel! }), measures });
    } else if (open && first) {
      const others = list.filter((m) => m.id !== first.id).map((m) => m.id).join(', ');
      out.push({ ...issue('W-MEASURE-OPEN', `${article}: nothing says which measurement counts: '${first.id}', the first, and not ${others}`, { article, file: entry.mainRel! }), measures: list });
    }
    const used = entry.files.map(({ rel, lang }) => ({ lang, measure: measured(rel).used }));
    const said = used.map(({ measure: m }) => (m ? [m.id, ...Object.values(keysOf(m, codes)).filter(Boolean)].join(' ') : 'none'));
    if (new Set(said).size > 1) {
      const languages = used.map(({ lang }, i) => `${lang}: ${said[i]}`).join('; ');
      out.push({ ...issue('E-MEASURE-LANG', `${article}: the languages lead to different measurements in use (${languages})`, { article, file: entry.mainRel ?? entry.files[0]!.rel }), used });
    }
  }
  return [...out, ...checkQuantities(p, index, read, lines, codes, measured)];
}
