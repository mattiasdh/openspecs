// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs renumber`: the number of each article, by its place in the outline, in its files.
import { join } from 'node:path';
import { ArticleMetaError } from 'openspecs-core/meta';
import { computeNumbers, issue, manualNumbers, outlineIssues, setNumber, type Issue } from 'openspecs-project';
import type { Command } from './command.ts';
import { writeAll, type Change } from './files.ts';
import { holding, WHO, WHO_HELP, whoIs } from './locking.ts';
import { loadProject, printIssues } from './project.ts';

export const renumber: Command = {
  usage: '<project>',
  about: 'write the number of each article into its files',
  help: `${WHO_HELP}

An article with project_number_manual: true in one of its files keeps its number, and still counts for
its neighbours. An article whose files cannot be numbered is listed as an error; the others are done.`,
  options: WHO,
  takes: [1, 1],
  run([root], values) {
    const who = whoIs(values);
    const { outline, files, index } = loadProject(root!);
    const numbers = computeNumbers(outline, manualNumbers(index));
    const issues: Issue[] = outlineIssues(outline, index).filter((i) => i.level === 'error');
    const refused = new Set(issues.filter((i) => i.code === 'E-FORMAT').map((i) => i.file));
    const changes: Change[] = [];
    for (const [id, number] of numbers) {
      const entry = index.byId.get(id);
      if (!entry || entry.numberManual) continue;
      for (const { rel } of entry.files) {
        const was = files.get(rel)!;
        if (refused.has(rel)) continue;
        try {
          changes.push({ path: join(root!, rel), was, now: setNumber(was, number, null) });
        } catch (e) {
          if (!(e instanceof ArticleMetaError)) throw e;
          issues.push(issue('E-FRONT', e.message, { article: id, file: rel }));
        }
      }
    }
    const todo = changes.filter((c) => c.now !== c.was);
    holding(todo.map((c) => c.path), who, () => writeAll(todo));
    for (const [id, number] of numbers) console.log(`${number}\t${id}`);
    console.log(`${numbers.size} articles numbered`);
    return issues.length ? printIssues(root!, issues) : 0;
  },
};
