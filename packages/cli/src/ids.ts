// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs ids`: an id for the blocks of an article that have none.
import { ArticleMetaError } from 'openspecs-core/meta';
import { ArticleError } from 'openspecs-core/model/blocks';
import { ensureBlockIds, parseDoc, writeDoc } from 'openspecs-core/model/doc';
import { assertReadFormat } from 'openspecs-project';
import type { Command } from './command.ts';
import { readText, Refused, writeAll, type Change } from './files.ts';
import { holding, WHO, WHO_HELP, whoIs } from './locking.ts';

function named(path: string): Change & { count: number } {
  const was = readText(path);
  const bom = was.startsWith('\uFEFF') ? '\uFEFF' : '';
  const lf = was.slice(bom.length).replace(/\r\n/g, '\n');
  try {
    assertReadFormat(lf);
    const doc = parseDoc(lf);
    const count = ensureBlockIds(doc).length;
    if (!count) return { path, was, now: was, count };
    const now = writeDoc(doc);
    return { path, was, now: bom + (was.includes('\r\n') ? now.replace(/\n/g, '\r\n') : now), count };
  } catch (e) {
    throw e instanceof ArticleError || e instanceof ArticleMetaError ? new Refused(`${path}: ${e.message}`) : e;
  }
}

export const ids: Command = {
  usage: '<article files…>',
  about: 'give the blocks of articles an id each, as before a translation',
  help: `${WHO_HELP}

An article and its translation, block for block the same, get the same ids. Ids that are there stay.`,
  options: WHO,
  takes: [1, Infinity],
  run(paths, values) {
    const who = whoIs(values);
    const done = [...new Set(paths)].map(named);
    const changed = done.filter((d) => d.count);
    holding(changed.map((d) => d.path), who, () => writeAll(changed));
    for (const { path, count } of done) console.log(`${path}: ${count} ${count === 1 ? 'id' : 'ids'} given`);
    return 0;
  },
};
