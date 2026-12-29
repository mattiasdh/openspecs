// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs quantities`: the quantity files of a project against its articles.
import { projectChecks } from 'openspecs-project';
import type { Command } from './command.ts';
import { schemeCodes } from './folder.ts';
import { loadProject, loadQuantities, printIssues } from './project.ts';

export const quantities: Command = {
  usage: '<project>',
  about: 'check the measurements of a project and its quantity files',
  help: `Reads quantities/<YYYY-MM-DD>_<source>.csv; of each source the latest file counts.`,
  options: {},
  takes: [1, 1],
  run([root]) {
    const { outline, files, index } = loadProject(root!);
    const lines = loadQuantities(root!);
    const issues = projectChecks(outline, index, (rel) => files.get(rel) ?? null, lines, schemeCodes([root!]));
    console.log(`${lines.length} quantity lines`);
    return printIssues(root!, issues);
  },
};
