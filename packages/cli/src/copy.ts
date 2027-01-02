// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs copy`: an article of a library, in all its languages, into a project, with the references that it
// cites, the images that it links to, and the rules of ElementSpecs that name it.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { bringRules, ElementsError, type Brought } from 'elementspecs';
import { ArticleMetaError, frontText } from 'openspecs-core/meta';
import { ArticleError } from 'openspecs-core/model/blocks';
import {
  addReferences, appendArticle, articleCopy, citedReferences, imageName, imagePath, issue, languageFile, linksLeft, locate, projectFileName, ReferencesError, relinkImages, writeOutline, type Issue, type Outline,
} from 'openspecs-project';
import { safe, text, type Command } from './command.ts';
import { isFile, isFolder, readIfThere, readText, Refused, withFolders, writeAll, type Change } from './files.ts';
import { leadsOutside } from './folder.ts';
import { holding, refuseHeld, WHO, WHO_HELP, whoIs } from './locking.ts';
import { isProject, loadProject, printIssues, PROJECT, readOutline } from './project.ts';

const REFERENCES = '_references.yaml';
const ELEMENTS = '_elements.yaml';

/** The files of an article in each language, by name. */
function languageFiles(path: string): string[] {
  const stem = languageFile(basename(path))?.stem;
  if (!stem) return [path];
  return readdirSync(dirname(path)).filter((f) => languageFile(f)?.stem === stem).sort().map((f) => join(dirname(path), f));
}

/** The folder of the library: the nearest one, from that of the article up, with a `_scheme.yaml`; without one, with a `_references.yaml`; else that of the article. */
function libraryOf(folder: string): string {
  for (const name of ['_scheme.yaml', REFERENCES]) {
    for (let at = folder; ; at = dirname(at)) {
      if (isFile(join(at, name))) return at;
      if (dirname(at) === at) break;
    }
  }
  return folder;
}

/** The references that count for an article: the nearest file from its folder up to that of the library. */
function referencesOf(folder: string, library: string): string | null {
  for (let at = folder; ; at = dirname(at)) {
    const found = readIfThere(join(at, REFERENCES));
    if (found !== null || at === library || dirname(at) === at) return found;
  }
}

/** The rules of a mother for an article: the nearest file from its folder up, also above that of the library. */
function motherOf(folder: string): string {
  for (let at = folder; ; at = dirname(at)) {
    if (isFile(join(at, ELEMENTS))) return join(at, ELEMENTS);
    if (dirname(at) === at) return join(folder, ELEMENTS);
  }
}

/** The rules that come along with the article `id`; `lines` is what is told. A file that is not read keeps the rules away, not the article. */
function rulesOf(folder: string, root: string, id: string): { change: Change | null; lines: string[] } {
  const paths = { mother: motherOf(folder), project: join(root, ELEMENTS) };
  let was: string | null;
  let brought: Brought;
  try {
    const mother = readIfThere(paths.mother);
    if (mother === null) return { change: null, lines: [] };
    was = readIfThere(paths.project);
    brought = bringRules(mother, was, [id]);
  } catch (e) {
    if (e instanceof Refused) return { change: null, lines: [`no rules: ${e.message}`] };
    if (!(e instanceof ElementsError)) throw e;
    return { change: null, lines: [`no rules: ${e.code} ${paths[e.of ?? 'mother']}${e.line === null ? '' : `:${e.line}`}: ${e.message.replace(`${ELEMENTS}: `, '')}`] };
  }
  const { text: now, links, kept } = brought;
  return {
    change: now === null ? null : { path: paths.project, was, now },
    lines: [...(links.length ? [`rules: ${links.join(', ')}`] : []), ...kept.map(({ what, key, without }) => {
      const other = without ? `; it names no article copied here${without.length ? `, so ${without.join(', ')} has no rule` : ''}` : '';
      return `kept as it is in the project: ${what} ${key}${other}`;
    })],
  };
}

/** The commit that a folder is at, '' when it is in no repository of git. */
function commitOf(folder: string): string {
  const { status, stdout } = spawnSync('git', ['-C', folder, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', timeout: 10_000 });
  return status === 0 ? stdout.trim() : '';
}

/** Brings the images of an article along, each once. */
class Images {
  readonly files: { path: string; was: null; now: Uint8Array }[] = [];
  readonly issues: Issue[] = [];
  private readonly done = new Map<string, string | null>();
  private readonly told = new Set<string>();
  constructor(private readonly library: string, private readonly folder: string, private readonly media: string) {}

  /** The link in the project of the image `link`; as it was when it cannot come along, which is told. */
  readonly bring = (link: string, file: string): string => {
    const from = relative(this.library, this.folder).split(sep).join('/');
    const path = imagePath(from, link);
    if (path === undefined) return link;
    const key = path ?? link;
    if (!this.done.has(key)) this.done.set(key, this.take(path, link, file));
    return this.done.get(key) ?? link;
  };

  /** Tells of the files that `source`, the text of `file`, links to in a form that is not rewritten. */
  left(source: string, file: string): void {
    for (const link of linksLeft(source).filter((l) => !this.told.has(l))) {
      this.told.add(link);
      this.issues.push(issue('W-FIGURE-MISSING', `the file ${link} is not copied: only an image that is linked as ![...](...) comes along`, { file }));
    }
  }

  private take(path: string | null, link: string, file: string): string | null {
    const lost = (why: string): null => {
      this.issues.push(issue('W-FIGURE-MISSING', `the image ${link} is not copied: ${why}`, { file }));
      return null;
    };
    if (path === null) return lost('it is outside the library');
    const source = join(this.library, path);
    if (imageName(basename(path)) === null) return lost('it is no image');
    if (!isFile(source)) return lost('the file does not exist');
    if (leadsOutside(this.library, source)) return lost('it is outside the library');
    const bytes = readFileSync(source);
    for (let n = 1; ; n += 1) {
      const name = imageName(basename(path), n)!;
      const to = join(this.media, name);
      // on Windows and macOS `A.png` and `a.png` are one file
      const queued = this.files.find((f) => f.path.toLowerCase() === to.toLowerCase());
      const there = queued?.now ?? (existsSync(to) ? readFileSync(to) : null);
      if (there && !bytes.equals(there)) continue;
      if (!there) this.files.push({ path: to, was: null, now: bytes });
      return `../_media/${name}`;
    }
  }
}

export const copy: Command = {
  usage: '<library article file> <project> --lot <key>',
  about: 'copy an article of a library, in all its languages, into a lot of a project',
  help: `      --lot       key of the lot, as lot-01: the article goes to its end. A lot that is not there is made
      --code      code of a new project, which is made in the folder
      --commit    version of the library, written as base_commit (default: the commit of git that the
                  library is at, else empty)
${WHO_HELP}

The copies are <project>/<lot>/<scheme>-<name>.<lang>.md. The documents that the article cites go to the
_references.yaml of the project, where an entry that is there stays, and its images to _media/. The rules
that name the article, in the nearest _elements.yaml from its folder upwards, go to that of the
project. An article that the project has is not copied again. Its number comes with renumber.`,
  options: { lot: { type: 'string' }, code: { type: 'string' }, commit: { type: 'string' }, ...WHO },
  takes: [2, 2],
  run([base, root], values) {
    const lot = text(values, 'lot');
    if (!lot) throw new Refused('give the lot with --lot');
    if (!isFile(base!)) throw new Refused(`${base}: file does not exist`);
    const who = whoIs(values);
    const isNew = !isProject(root!);
    const given = text(values, 'code');
    if (isNew && !given) throw new Refused(`${root}: new project, give its code with --code`);
    if (isNew && existsSync(root!) && !isFolder(root!)) throw new Refused(`${root}: not a folder`);

    // the article, in every language
    const folder = resolve(dirname(base!));
    const library = libraryOf(folder);
    const sources = languageFiles(base!).map((path) => ({ path, text: readText(path) }));
    const wrong = (path: string, e: unknown): unknown => (e instanceof ArticleError || e instanceof ArticleMetaError ? new Refused(`${path}: ${e.message}`) : e);
    const ids = new Set(sources.map((s) => frontText(s.text, 'id')).filter(Boolean));
    if (ids.size > 1) throw new Refused(`${base}: its language files have different ids: ${[...ids].join(', ')}`);
    const id = [...ids][0] ?? '';
    const copied = (path: string, source: string, project: string, commit: string): string => {
      try {
        return articleCopy(source, { project, lot, commit });
      } catch (e) {
        throw wrong(path, e);
      }
    };
    if (!id) copied(base!, sources[0]!.text, '', ''); // says why
    const lang = frontText(sources[0]!.text, 'main_lang') || frontText(sources[0]!.text, 'lang') || 'fr';

    // its place
    const file = join(root!, PROJECT);
    const old = isNew ? null : loadProject(root!);
    const outline: Outline = old?.outline ?? { code: given!, languages: [lang], lots: [], extra: {} };
    if (given && given !== outline.code) throw new Refused(`${root}: the code of the project is ${outline.code}, not ${given}`);
    const place = locate(outline, id);
    const files = old?.index.byId.get(id)?.files ?? [];
    if (place && files.length) throw new Refused(`${id} is already in the project: ${files.map((f) => join(root!, f.rel)).join(', ')}`);
    if (place && place.lot.key !== lot) throw new Refused(`${id} has its place in the lot ${place.lot.key}, not ${lot}`);
    const next = writeOutline(place ? outline : appendArticle(outline, lot, id, outline.languages[0] ?? lang));
    readOutline(root!, next); // a key that is no folder name

    // what is written
    const images = new Images(library, folder, join(root!, '_media'));
    const cited = new Set<string>();
    const commit = text(values, 'commit') ?? commitOf(folder);
    const copies = sources.map(({ path, text: source }): Change => {
      const name = projectFileName(basename(path), frontText(source, 'scheme'));
      try {
        citedReferences(source.replace(/\r\n?/g, '\n')).forEach((key) => cited.add(key));
      } catch (e) {
        throw wrong(path, e);
      }
      const made = copied(path, source, outline.code, commit);
      const now = relinkImages(made, (link) => images.bring(link, `${lot}/${name}`));
      images.left(source, `${lot}/${name}`);
      return { path: join(root!, lot, name), was: null, now };
    });
    const there = copies.filter((c) => existsSync(c.path));
    if (there.length) throw new Refused(`project file already exists: ${there.map((c) => c.path).join(', ')}`);
    const own = readIfThere(join(root!, REFERENCES));
    let references;
    try {
      references = addReferences(own, cited.size ? referencesOf(folder, library) : null, cited);
    } catch (e) {
      throw e instanceof ReferencesError ? new Refused(e.message) : e;
    }
    const rules = rulesOf(folder, root!, id);

    // the outline last: until then nobody sees the files
    const changes: Change[] = [
      ...images.files, ...copies,
      ...(references.text === null ? [] : [{ path: join(root!, REFERENCES), was: own, now: references.text }]),
      ...(rules.change ? [rules.change] : []),
      { path: file, was: old?.text ?? null, now: old && place ? old.text : next },
    ];
    if (isFolder(join(root!, lot))) refuseHeld(copies.map((c) => c.path), who);
    const folders = [root!, join(root!, lot), ...(images.files.length ? [join(root!, '_media')] : [])];
    withFolders(folders, () => holding([file], who, () => writeAll(changes)));

    console.log(`copied to ${copies[sources.findIndex((s) => resolve(s.path) === resolve(base!))]!.path}`);
    rules.lines.forEach((line) => console.log(safe(line)));
    return printIssues(root!, [...references.issues, ...images.issues]);
  },
};
