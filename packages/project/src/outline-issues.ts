// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The warnings of `projectWarnings` as issues, for a program that prints them.
import { projectWarnings, type ArticleIndex, type ProjectWarning } from './index-articles.ts';
import { issue, type Issue } from './issues.ts';
import type { Tree } from './outline.ts';

function told(w: ProjectWarning, index: ArticleIndex): Issue {
  switch (w.kind) {
    case 'missing-file': return issue('E-ARTICLE-MISSING', `${w.id}: no article file in the project`, { article: w.id, file: '_project.yaml' });
    case 'no-main': return issue('E-ARTICLE-MISSING', `${w.id}: no article file in its main language`, { article: w.id, file: index.byId.get(w.id)!.files[0]!.rel });
    case 'unlisted-file': {
      const id = [...index.byId.values()].find((e) => e.files.some((f) => f.rel === w.rel))?.id;
      return issue('W-ARTICLE-UNLISTED', `${id}: not in the outline`, { article: id, file: w.rel });
    }
    case 'unreadable-file': return issue('E-FRONT', w.reason.trim().split('\n')[0]!.replace(/:$/, ''), { file: w.rel });
    case 'misnamed-file': return issue('W-ARTICLE-FILE', 'the name is not <name>.<lang>.md: the file is not read as an article', { file: w.rel });
    case 'no-id-file': return issue('E-FRONT', "no 'id' in the front matter: the file belongs to no article", { file: w.rel });
    case 'format-file': return issue('E-FORMAT', 'the front matter is not that of format 1.x', { file: w.rel });
    case 'duplicate-file': return issue('W-ARTICLE-DUPLICATE', `${w.id}: the same article and language as ${w.kept}, which is used`, { article: w.id, file: w.rel });
  }
}

/** What does not fit between an outline and the files beside it. */
export const outlineIssues = (p: Tree, index: ArticleIndex): Issue[] => projectWarnings(p, index).map((w) => told(w, index));
