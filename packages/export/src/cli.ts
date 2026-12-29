#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The program `openspecs-export`: folders or files of articles to one Word file.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Gap } from 'openspecs-core/render/types';
import { writeDocx, type Image } from './export/docx.ts';
import { commonFolder, image, levels, markdownFiles, primary, readArticles, references, Refused, schemeCodes, schemeOrder } from './folder.ts';
import { OpenMarkError } from './render/article.ts';
import { buildDocument, openMarks, type Entry, type ExportDoc } from './render/document.ts';
import { checkTemplate, type TemplateIssue } from './template/check.ts';

const USAGE = `usage: openspecs-export <folder or files…> -o out.docx [--lang fr] [--title …] [--code …] [--template file.docx]

  -o, --out       the Word file to write
      --lang      language of the document and of the articles (default: fr)
      --title     title on the cover (default: the name of the folder)
      --code      code on the cover and in the footer
      --template  Word template with {{content}} (default: the neutral template)`;

/** Refuses a file to write that is no `.docx`, or is one of `sources` under whatever name. */
function checkOutput(out: string, sources: readonly (string | URL)[]): void {
  if (!/\.docx$/i.test(out)) throw new Refused(`will not write ${out}: the name of the Word file has to end in .docx`);
  const file = (path: string | URL): string | undefined => {
    const stat = statSync(path, { throwIfNoEntry: false, bigint: true });
    return stat && `${stat.dev}:${stat.ino}`;
  };
  const target = file(out);
  const source = target && sources.find((s) => file(s) === target);
  if (source) throw new Refused(`will not write ${out}: it is an article or the template that is read`);
}

/** The styles the text uses that the template lacks, in one gap. */
function missingStyles(d: ExportDoc, issues: readonly TemplateIssue[]): Gap[] {
  const used = new Set(d.blocks.map((b) => {
    if (b.kind === 'heading') return `heading ${b.level}`;
    return { item: 'list bullet', figure: 'caption', table: 'table grid' }[b.kind as string] ?? 'normal';
  }));
  const lacking = issues.filter((i) => i.code === 'STYLE_MISSING' && used.has(i.detail.toLowerCase())).map((i) => i.detail);
  return lacking.length ? [{ code: 'STYLE_MISSING', article: '', detail: { styles: lacking.join(', ') } }] : [];
}

const printed = ({ code, article, detail }: Gap): string =>
  [code, article, ...Object.entries(detail).map(([k, v]) => `${k}=${JSON.stringify(v)}`)].filter(Boolean).join(' ');

async function main(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' }, lang: { type: 'string', default: 'fr' }, title: { type: 'string' },
      code: { type: 'string', default: '' }, template: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const { out, code } = values;
  const lang = primary(values.lang);
  if (!out || !positionals.length) throw new Refused(USAGE);

  const inputs = positionals.map((p) => {
    const path = resolve(p);
    const given = !statSync(path).isDirectory();
    return { folder: given ? dirname(path) : path, files: given ? [path] : markdownFiles(path), given };
  });
  const folders = [...new Set(inputs.map((i) => i.folder))];
  const root = commonFolder(folders);
  const templatePath = values.template ?? new URL('../templates/Neutral.docx', import.meta.url);
  checkOutput(out, [templatePath, ...inputs.flatMap((i) => i.files)]);
  const refs = new Map(folders.flatMap(references));
  const codes = schemeCodes(folders);
  const template = readFileSync(templatePath);

  const issues = checkTemplate(template);
  const blocking = issues.filter((i) => i.blocking);
  if (blocking.length) throw new Refused(['the template cannot be used:', ...blocking.map((i) => `  ${i.code} ${i.detail}`.trimEnd())].join('\n'));

  const { articles, others, missing } = readArticles(inputs, root, lang, schemeOrder(folders));
  if (!articles.length) {
    throw new Refused(`no article in ${lang}${others.length ? `; there are articles in ${others.join(', ')} (--lang)` : ''}`);
  }

  const marks = openMarks(new Map(articles.map((a) => [a.path, a.text])));
  if (marks.length) throw new Refused(['review marks are open:', ...marks.map((m) => `  ${m.rel}: ${m.open} open, ${m.broken} broken`)].join('\n'));

  const depth = levels(articles);
  const entries: Entry[] = articles.map((a, i) => ({ kind: 'article', level: depth[i]!, path: a.path, text: a.text }));
  const doc = buildDocument({ code, title: values.title ?? basename(inputs[0]!.folder), lang, entries, refs, codes });

  const images = new Map<string, Image>();
  const reasons = new Map<string, string>();
  for (const src of new Set(doc.blocks.flatMap((b) => (b.kind === 'figure' && b.src ? [b.src] : [])))) {
    const found = image(root, src);
    if (typeof found === 'string') reasons.set(src, found);
    else images.set(src, found);
  }

  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const written = await writeDocx(doc, template, images, { date, askUpdate: true });
  writeFileSync(out, written.bytes);

  const gaps = [
    ...missingStyles(doc, issues),
    ...missing,
    ...doc.gaps,
    ...written.gaps.map((g) => {
      const reason = g.code === 'FIGURE_MISSING' && reasons.get(g.detail.src!);
      return reason ? { ...g, detail: { ...g.detail, reason } } : g;
    }),
  ];
  for (const gap of gaps) console.error(printed(gap));
  console.log(`${out}: ${articles.length} article(s), ${gaps.length} gap(s)`);
}

try {
  await main(process.argv.slice(2));
} catch (e) {
  // a refusal and an error of the file system or of the arguments say enough by their message
  const known = e instanceof Refused || e instanceof OpenMarkError || (e as NodeJS.ErrnoException).code !== undefined;
  console.error(known ? (e as Error).message : (e as Error).stack);
  process.exitCode = 1;
}
