// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs docx`: a project, or folders and files of articles, to one Word file.
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import type { Gap } from 'openspecs-core/render/types';
import { buildDocument, checkTemplate, openMarks, projectDocument, writeDocx, type Entry, type ExportDoc, type Image, type TemplateIssue } from 'openspecs-export';
import neutral from 'openspecs-export-template';
import { outputOf, text, type Command, type Values } from './command.ts';
import { markdownFiles, Refused, writeWhole } from './files.ts';
import { commonFolder, image, levels, primary, readArticles, references, schemeCodes, schemeOrder } from './folder.ts';
import { isProject, loadProject, refuseMarks, refuseProjectMarks } from './project.ts';

/** Refuses a file to write that is one of `sources` under whatever name. */
function checkOutput(out: string, sources: readonly string[]): void {
  const file = (path: string): string | undefined => {
    const stat = statSync(path, { throwIfNoEntry: false, bigint: true });
    return stat && `${stat.dev}:${stat.ino}`;
  };
  const target = file(out);
  if (target && sources.some((s) => file(s) === target)) throw new Refused(`will not write ${out}: it is an article or the template that is read`);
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
  ['gap', code, article, ...Object.entries(detail).map(([k, v]) => `${k}=${JSON.stringify(v)}`)].filter(Boolean).join(' ');

/** What is printed: the document, the folder that its figures are found from, and gaps found before it was made. */
interface Source { doc: ExportDoc; root: string; gaps: Gap[] }

function ofProject(root: string, values: Values): Source {
  const p = loadProject(root);
  refuseProjectMarks(p);
  const { outline, files } = p;
  const lang = text(values, 'lang');
  const doc = projectDocument({
    outline: { ...outline, code: text(values, 'code') ?? outline.code, title: text(values, 'title') ?? outline.title }, files,
    lang: lang ? primary(lang) : outline.languages[0] ?? 'fr', refs: new Map(references(root)), codes: schemeCodes([root]),
  });
  return { doc, root, gaps: [] };
}

function ofArticles(paths: readonly string[], out: string, values: Values): Source {
  const inputs = paths.map((p) => {
    const path = resolve(p);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat) throw new Refused(`${p}: file or folder does not exist`);
    const given = !stat.isDirectory();
    return { folder: given ? dirname(path) : path, files: given ? [path] : markdownFiles(path), given };
  });
  const lang = primary(text(values, 'lang') ?? 'fr');
  const folders = [...new Set(inputs.map((i) => i.folder))];
  const root = commonFolder(folders);
  checkOutput(out, inputs.flatMap((i) => i.files));
  const refs = new Map(folders.flatMap(references));
  const codes = schemeCodes(folders);
  const { articles, others, missing } = readArticles(inputs, root, lang, schemeOrder(folders));
  if (!articles.length) {
    throw new Refused(`no article in ${lang}${others.length ? `; there are articles in ${others.join(', ')} (--lang)` : ''}`);
  }
  refuseMarks(openMarks(new Map(articles.map((a) => [a.path, a.text]))), paths.length === 1 ? paths[0]! : root);
  const depth = levels(articles);
  const entries: Entry[] = articles.map((a, i) => ({ kind: 'article', level: depth[i]!, path: a.path, text: a.text }));
  const doc = buildDocument({ code: text(values, 'code') ?? '', title: text(values, 'title') ?? basename(inputs[0]!.folder), lang, entries, refs, codes });
  return { doc, root, gaps: missing };
}

export const docx: Command = {
  usage: '<project | folder or files of articles…> -o out.docx',
  about: 'write a project, or articles, as a Word file',
  help: `  -o, --out       the Word file to write
      --lang      language of the document (default: the first of the project; fr for articles)
      --title     title on the cover (default: that of the project; the name of the folder for articles)
      --code      code on the cover and in the footer (default: that of the project)
      --template  Word template with {{content}} (default: the neutral template)

A folder with a _project.yaml is printed as that project: its lots, sections and articles in order, with
their numbers. Another folder, or files, are printed by the codes of the articles. What is missing or
undecided follows as a line "gap"; so does, once for each article, what prints as proposed though nobody
confirmed it (UNCONFIRMED). An article that cannot be read is an error in the text. Review marks that are
open refuse it.`,
  options: {
    out: { type: 'string', short: 'o' }, lang: { type: 'string' }, title: { type: 'string' }, code: { type: 'string' }, template: { type: 'string' },
  },
  takes: [1, Infinity],
  async run(paths, values) {
    const out = outputOf(values, '.docx');
    const project = paths.find(isProject);
    if (project !== undefined && paths.length > 1) throw new Refused(`${project} is a project: it is printed alone`);
    const given = text(values, 'template');
    if (given) checkOutput(out, [given]);
    const template = given ? readFileSync(given) : neutral;
    const issues = checkTemplate(template);
    const blocking = issues.filter((i) => i.blocking);
    if (blocking.length) throw new Refused(`the template cannot be used: ${blocking.map((i) => `${i.code} ${i.detail}`.trimEnd()).join('; ')}`);

    const { doc, root, gaps } = project === undefined ? ofArticles(paths, out, values) : ofProject(project, values);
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
    writeWhole(out, written.bytes);

    const all = [
      ...missingStyles(doc, issues),
      ...gaps,
      ...doc.gaps,
      ...written.gaps.map((g) => {
        const reason = g.code === 'FIGURE_MISSING' && reasons.get(g.detail.src!);
        return reason ? { ...g, detail: { ...g.detail, reason } } : g;
      }),
    ];
    for (const gap of all) console.log(printed(gap));
    console.log(`${out} written, ${all.length} gaps`);
    return all.some((g) => g.code === 'UNREADABLE') ? 1 : 0;
  },
};
