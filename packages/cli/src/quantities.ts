// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs quantities`: the quantity files of a project against its articles.
import { ArticleError } from 'openspecs-core/model/blocks';
import { parseDoc } from 'openspecs-core/model/doc';
import { issue, outlineIssues, projectChecks, type Issue } from 'openspecs-project';
import type { Command } from './command.ts';
import { schemeCodes } from './folder.ts';
import { loadProject, loadQuantities, printIssues, type Project } from './project.ts';

/** The articles of the outline that are not there, and the files that are not or cannot be read: nothing is known of their measurements. */
function unread({ outline, files, index }: Project): Issue[] {
  const issues = outlineIssues(outline, index).filter((i) => i.level === 'error' || i.code === 'W-ARTICLE-FILE');
  const told = new Set(issues.map((i) => i.file));
  for (const { id, files: own } of index.byId.values()) {
    for (const { rel } of own.filter((f) => !told.has(f.rel))) {
      try {
        parseDoc(files.get(rel)!);
      } catch (e) {
        if (!(e instanceof ArticleError)) throw e;
        issues.push(issue('E-ARTICLE-MISSING', `${id}: the article cannot be read, ${e.message}`, { article: id, file: rel }));
      }
    }
  }
  return issues;
}

export const quantities: Command = {
  usage: '<project>',
  about: 'check the measurements of a project and its quantity files',
  help: `Reads quantities/<YYYY-MM-DD>_<source>.csv; of each source the latest file\ncounts, whole. A CSV file with another name does not count, and is told. Two files that hold lines of one source would count twice: E-QTY-SOURCE.`,
  options: {},
  takes: [1, 1],
  run([root]) {
    const p = loadProject(root!);
    const { outline, files, index } = p;
    const { lines, issues: other } = loadQuantities(root!);
    const issues = projectChecks(outline, index, (rel) => files.get(rel) ?? null, lines, schemeCodes([root!]));
    console.log(`${lines.length} quantity lines`);
    return printIssues(root!, [...other, ...unread(p), ...issues]);
  },
};
