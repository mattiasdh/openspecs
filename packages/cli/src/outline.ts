// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs outline`: the tree of a project with its numbers, and what does not fit between it and its files.
import { computeNumbers, flatNodes, manualNumbers, outlineIssues, projectChecks, type ProjectNode } from 'openspecs-project';
import { text, type Command } from './command.ts';
import { loadProject, printIssues } from './project.ts';

export const outline: Command = {
  usage: '<project>',
  about: 'print the outline of a project with its numbers, and its issues',
  help: `      --lang   language of the titles (default: the first of the project); a node without a title
               in it shows another

A line is the number, the own code of the node in [ ], the title, and in ( ) the key of a lot and the
id of an article.`,
  options: { lang: { type: 'string' } },
  takes: [1, 1],
  run([root], values) {
    const { outline: o, files, index } = loadProject(root!);
    const lang = text(values, 'lang') ?? o.languages[0] ?? 'fr';
    const numbers = computeNumbers(o, manualNumbers(index));
    const pick = (title: Record<string, string> = {}): string => (title[lang] || Object.values(title).find(Boolean) || '').replace(/\s+/g, ' ');
    const titleOf = (n: ProjectNode): string => pick(n.title) || pick(n.article ? index.byId.get(n.article)?.title : {}) || '-';

    console.log([o.code || '-', ...(o.title ? [o.title] : []), ...(o.languages.length ? [`(${o.languages.join(', ')})`] : [])].join(' '));
    for (const { node, lot, level, number } of flatNodes(o)) {
      const names = [...(node === lot ? [lot.key] : []), ...(node.article ? [node.article] : []), ...(index.byId.get(node.article ?? '')?.numberManual ? ['numbered by hand'] : [])];
      console.log(`${'  '.repeat(level - 1)}${(node.article && numbers.get(node.article)) || number} ${node.code ? `[${node.code}] ` : ''}${titleOf(node)}${names.length ? ` (${names.join(', ')})` : ''}`);
    }
    // of the lots alone: only their own text is held against the outline
    const lots = { lots: o.lots.map((l) => ({ ...l, children: [] })) };
    const level1 = projectChecks(lots, index, (rel) => files.get(rel) ?? null, []).filter((i) => i.code === 'E-PROJECT-LEVEL1');
    return printIssues(root!, [...outlineIssues(o, index), ...level1]);
  },
};
