// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs eprocurement`: the bill of quantities of a project as Excel.
import { join } from 'node:path';
import { billOfQuantities, eprocurementXlsx } from 'openspecs-export';
import { outputOf, text, type Command } from './command.ts';
import { Refused, writeWhole } from './files.ts';
import { schemeCodes } from './folder.ts';
import { loadProject, loadQuantities, printIssues, refuseProjectMarks } from './project.ts';

export const eprocurement: Command = {
  usage: '<project> -o out.xlsx',
  about: 'write the bill of quantities of a project as Excel, in the e-Procurement layout',
  help: `  -o, --out    the Excel file to write
      --lang   fr or nl: the language of units and natures (default: the first of the project that is
               one of the two, else fr). The titles are always in both

The issues of the project follow, each once. With an error the file is written all the same: a cell is
then empty, such as the quantity of an article of which one quantity line has an error. Review marks that are open refuse it, and so\ndo two quantity files of one source (E-QTY-SOURCE).`,
  options: { out: { type: 'string', short: 'o' }, lang: { type: 'string' } },
  takes: [1, 1],
  run([root], values) {
    const out = outputOf(values, '.xlsx');
    const p = loadProject(root!);
    const lang = text(values, 'lang') ?? p.outline.languages.find((l) => l === 'fr' || l === 'nl') ?? 'fr';
    if (lang !== 'fr' && lang !== 'nl') throw new Refused(`--lang is fr or nl, not ${lang}`);
    refuseProjectMarks(p);
    const { lines, issues } = loadQuantities(root!);
    const twice = issues.filter((i) => i.code === 'E-QTY-SOURCE');
    if (twice.length) throw new Refused(`E-QTY-SOURCE ${join(root!, 'quantities')}: ${twice.map((i) => i.message).join('. ')}`);
    const bill = billOfQuantities(p.outline, p.index, (rel) => p.files.get(rel) ?? null, lines, schemeCodes([root!]));
    writeWhole(out, eprocurementXlsx(bill, lang));
    console.log(`${out} written`);
    return printIssues(root!, [...issues, ...bill.issues]);
  },
};
