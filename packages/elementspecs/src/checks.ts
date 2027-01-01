// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The articles of a project as ElementSpecs reads them, and what is wrong in `_elements.yaml` against them.
import { ArticleError } from 'openspecs-core/model/blocks';
import type { Doc } from 'openspecs-core/model/doc';
import { answerOf, articleDoc } from './article.ts';
import type { Elements } from './file.ts';

/** An article in the main language of its project; `text` is null where it cannot be read. */
export interface ProjectArticle { id: string; code: string; title: string; file: string; text: string | null }

/** `link` is left out for a key that stands in no link, `article` for a warning. */
export interface ElementIssue {
  code: 'E-ELEM-ARTICLE' | 'E-ELEM-CHECK' | 'W-ELEM-KEY'; level: 'error' | 'warning'; file: '_elements.yaml'; message: string; link?: string; article?: string;
}

/** The article as it is compared; null where it cannot be read. */
function docOf({ text }: ProjectArticle): Doc | null {
  if (text === null) return null;
  try {
    return articleDoc(text);
  } catch (e) {
    if (e instanceof ArticleError) return null;
    throw e;
  }
}

/** Each article is parsed once, when it is first asked for. */
export function docReader(articles: readonly ProjectArticle[]): (id: string) => Doc | null {
  const byId = new Map(articles.map((a) => [a.id, a]));
  const docs = new Map<string, Doc | null>();
  return (id) => {
    let doc = docs.get(id);
    if (doc === undefined) {
      const article = byId.get(id);
      docs.set(id, (doc = article ? docOf(article) : null));
    }
    return doc;
  };
}

export function checkElements(file: Elements, articles: readonly ProjectArticle[]): ElementIssue[] {
  const ids = new Set(articles.map((a) => a.id));
  const doc = docReader(articles);
  const out: ElementIssue[] = [];
  const add = (code: ElementIssue['code'], link: string, article: string, message: string): void => {
    out.push({ code, level: 'error', file: '_elements.yaml', message, link, article });
  };
  for (const { where, key, link } of file.unread) {
    const place = link === undefined ? where : `link '${link}'`;
    const message = `${place ? `${place}: ` : ''}key '${key}' is not read`;
    out.push({ code: 'W-ELEM-KEY', level: 'warning', file: '_elements.yaml', message, ...(link !== undefined && { link }) });
  }
  for (const link of file.links) {
    for (const article of new Set(link.articles)) if (!ids.has(article)) add('E-ELEM-ARTICLE', link.key, article, `link '${link.key}': ${article} is not in the project`);
    // the file is not read with `check` on a link of several articles
    const article = link.articles[0]!;
    const d = link.check.size ? doc(article) : null;
    if (!d) continue;
    for (const [property, construct] of link.check) {
      if (answerOf(d, construct)) continue;
      add('E-ELEM-CHECK', link.key, article, `link '${link.key}', check.${property}: ${article} has no choice, fill or property '${construct}' that can be read`);
    }
  }
  return out;
}
