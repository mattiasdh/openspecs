// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A project, its outline with the article files beside it, to one list of blocks: lots, sections and
// articles in the order of the outline, with their numbers, those set by hand included. An article prints as in
// `document.ts`. What belongs to a project stands here: missing translations, and two files for one article.
import type { Codes } from 'openspecs-core/office';
import { frontText } from 'openspecs-core/meta';
import { plainRun } from 'openspecs-core/render/runs';
import type { Gap, Run } from 'openspecs-core/render/types';
import { articleFileLang, computeNumbers, flatNodes, indexArticles, manualNumbers, type ArticleEntry, type Outline } from 'openspecs-project';
import type { TitleOwner } from './article.ts';
import { articleBlocks, documentTitle, headingBlock, openMarks, settled, titled, unreadable, type DocBlock, type ExportDoc, type OpenMarks } from './document.ts';

export interface ProjectInput {
  outline: Outline;
  /** Path in the project, with `/`, to text, of the article files of every language. Another `.md` file of a lot (`isMisnamed`) is the gap `ARTICLE_FILE`; its text may be ''. */
  files: ReadonlyMap<string, string>;
  /** The language to print; what lacks it is printed in the first language of the project, and marked. */
  lang: string;
  /** Reference key to the code printed for it. */
  refs?: ReadonlyMap<string, string>;
  /** Lot key to the label printed before its title, in place of its code. */
  lotLabels?: ReadonlyMap<string, string>;
  codes?: Codes;
}

const MARKER: Record<string, string> = { fr: 'traduction manquante', nl: 'vertaling ontbreekt', en: 'translation missing' };
const marker = (used: string, lang: string): string => `[${used.toUpperCase()} – ${MARKER[lang] ?? MARKER.en}] `;

/** The article files of a project that hold open or broken marks, whether its outline has them or not; other files do not count. */
export const projectMarks = (files: ReadonlyMap<string, string>): OpenMarks[] =>
  openMarks(new Map([...files].filter(([rel]) => articleFileLang(rel) !== null)));

/**
 * The document of a project. Throws OpenMarkError for a mark in an article or in a title it prints
 * (`projectMarks` finds those of the article files beforehand).
 */
export function projectDocument(input: ProjectInput): ExportDoc {
  const steps = projectDocumentSteps(input);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** `projectDocument` in steps: it stops after each node (lot, section, article) with their count so far. */
export function* projectDocumentSteps({ outline, files, lang, refs, lotLabels, codes }: ProjectInput): Generator<number, ExportDoc, void> {
  const index = indexArticles([...files].map(([rel, text]) => ({ rel, text })));
  const otherFormat = new Set(index.warnings.flatMap((w) => (w.kind === 'format-file' ? [w.rel] : [])));
  const numbers = computeNumbers(outline, manualNumbers(index));
  const main = outline.languages[0] ?? 'fr';
  const blocks: DocBlock[] = [];
  const gaps: Gap[] = [];

  for (const w of index.warnings) if (w.kind === 'misnamed-file') gaps.push({ code: 'ARTICLE_FILE', article: '', detail: { file: w.rel } });

  /** The title of a node in `lang`; one in another language only is marked and reported. */
  const nodeTitle = (title: Record<string, string>, owner: TitleOwner, what: Record<string, string>): Run[] => {
    if (title[lang]) return titled(settled(title[lang], owner));
    const filled = Object.keys(title).filter((k) => title[k]);
    if (!filled.length) return [];
    const used = filled.includes(main) ? main : filled[0]!;
    gaps.push({ code: 'LANG_MISSING', article: '', detail: { ...what, used } });
    return [plainRun(marker(used, lang)), ...titled(settled(title[used]!, owner))];
  };

  /**
   * The article of `entry`: its file in `lang`, else the main one, marked as a missing translation
   * (`used`: its language); null when neither can be read. `bad`: the file of `lang` that cannot be.
   */
  const printed = (entry: ArticleEntry | undefined, id: string, level: number, head?: readonly Run[]) => {
    const own = entry?.files.find((f) => f.lang === lang)?.rel;
    let bad: string | undefined;
    for (const rel of new Set([own, entry?.mainRel])) {
      if (!rel) continue;
      const text = files.get(rel)!;
      const used = rel === own ? null : frontText(text, 'lang') || main;
      const a = otherFormat.has(rel) ? null
        : articleBlocks({ text, path: rel, level, lang, id, number: numbers.get(id)!, mark: used === null ? '' : marker(used, lang), heading: head, refs, codes });
      if (a) return { rel, used, bad, ...a };
      bad = rel;
    }
    return null;
  };

  /** The article `id` at `level`: its heading (`head`, else number and title), then its text. */
  const article = (id: string, level: number, head?: readonly Run[]): void => {
    const a = printed(index.byId.get(id), id, level, head);
    /** The files left out beside those looked at for this text. */
    const duplicates = index.warnings.flatMap((w): Gap[] =>
      (w.kind === 'duplicate-file' && w.id === id && (!a || w.kept === a.rel || w.kept === a.bad)
        ? [{ code: 'DUPLICATE_FILE', article: id, detail: { file: w.kept, other: w.rel } }] : []));
    if (!a) {
      const number = numbers.get(id)!;
      const none = unreadable(id, number);
      if (head) blocks.push(headingBlock(level, head, { article: id, number: number || null }));
      blocks.push(...none.blocks);
      gaps.push(...none.gaps, ...duplicates);
      return;
    }
    gaps.push(...duplicates);
    if (a.used !== null) gaps.push({ code: 'LANG_MISSING', article: id, detail: { used: a.used, ...(a.bad && { unreadable: a.bad }) } });
    gaps.push(...a.gaps);
    blocks.push(...a.blocks);
  };

  let done = 0;
  for (const { node, lot, level, number } of flatNodes(outline)) {
    if (node === lot) {
      const code = lotLabels?.get(lot.key) || lot.code || (node.article ? numbers.get(node.article)! : number);
      const head = [...(code ? [plainRun(`${code} `)] : []), ...nodeTitle(lot.title, { kind: 'lot', key: lot.key }, { lot: lot.key })];
      if (node.article) article(node.article, level, head);
      else blocks.push(headingBlock(level, head));
    } else if (node.article) article(node.article, level);
    else blocks.push(headingBlock(level, [plainRun(`${node.code || number} `), ...nodeTitle(node.title ?? {}, { kind: 'node', number }, { node: number })]));
    yield (done += 1);
  }
  return { code: outline.code, title: documentTitle(outline.title, outline.code), lang, blocks, gaps };
}
