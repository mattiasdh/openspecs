// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs compare`: an article of a project against the old and the new edition of its base.
import { basename, resolve } from 'node:path';
import { ArticleMetaError } from 'openspecs-core/meta';
import { ArticleError } from 'openspecs-core/model/blocks';
import type { Doc } from 'openspecs-core/model/doc';
import { readRejected, reportMarkdown, threeWay } from 'openspecs-project';
import { text, type Command } from './command.ts';
import { readText, Refused, writeWhole } from './files.ts';

function read(path: string): Doc {
  try {
    return readRejected(readText(path));
  } catch (e) {
    throw e instanceof ArticleError || e instanceof ArticleMetaError ? new Refused(`${path}: ${e.message}`) : e;
  }
}

export const compare: Command = {
  usage: '<old base> <new base> <project article> [-o report.md]',
  about: 'compare an article of a project with the old and the new edition of its base',
  help: `  -o, --out   write the report, in Markdown, to this file (default: print it)

The three are files of one article in one language. Review marks count as not accepted, and what a
project selects or fills in is no change.`,
  options: { out: { type: 'string', short: 'o' } },
  takes: [3, 3],
  run(paths, values) {
    const [older, newer, project] = paths.map(read) as [Doc, Doc, Doc];
    const report = reportMarkdown(threeWay(older, newer, project), `Comparison: ${basename(paths[2]!)}`);
    const out = text(values, 'out');
    if (!out) {
      process.stdout.write(report);
      return 0;
    }
    if (paths.some((p) => resolve(p) === resolve(out))) throw new Refused(`will not write ${out}: it is one of the articles that are compared`);
    writeWhole(out, report);
    console.log(`${out} written`);
    return 0;
  },
};
