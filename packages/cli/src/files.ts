// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Reading and writing files. What is written is written whole or not at all, all files of a command together.
import { randomUUID } from 'node:crypto';
import { accessSync, chmodSync, constants, closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isMissing } from 'openspecs-project/locks';

/** Nothing is done; the message says why. */
export class Refused extends Error {}

export const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
export const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The text of a file, with its byte order mark and line ends. */
export function readText(path: string): string {
  if (isFolder(path)) throw new Refused(`${path}: a folder, not a file`);
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(path);
  } catch (e) {
    if (isMissing(e)) throw new Refused(`${path}: file does not exist`);
    throw e;
  }
  try {
    return UTF8.decode(bytes);
  } catch {
    throw new Refused(`${path}: not valid UTF-8`);
  }
}

/** As `readText`; null without a file. */
export const readIfThere = (path: string): string | null => (statSync(path, { throwIfNoEntry: false }) ? readText(path) : null);

/** The `.md` files of `folder` and its subfolders, without those that start with `_` or `.`; links are not followed to folders. */
export function markdownFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return /^[_.]/.test(entry.name) ? [] : markdownFiles(path);
    return entry.name.endsWith('.md') ? [path] : [];
  }).sort();
}

/** The article file, or those in a folder. */
export function articleFiles(path: string): string[] {
  if (isFolder(path)) return markdownFiles(path).filter((f) => !/^(?:README|\.)/.test(basename(f)));
  if (!isFile(path)) throw new Refused(`${path}: file or folder does not exist`);
  return [path];
}

export interface Change {
  path: string;
  /** What the file held when it was read; null for a new one. */
  was: string | null;
  now: string | Uint8Array;
}

let isWriting = false;
/**
 * From here on a signal to stop does not end the program: what is written is finished and what was made for it cleared, and
 * then there is nothing left to do. A write takes no more than moments.
 */
export function finishFirst(): void {
  if (isWriting) return;
  isWriting = true;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => {});
}

/** The files that `staged` makes. */
const OURS = /^\..+\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.openspecs\.tmp$/;
/** Longer than any write takes, also on a computer whose clock differs somewhat. */
const DEAD_MS = 3_600_000;

/** Removes what a run that was killed left behind in `folder`. */
function sweep(folder: string): void {
  try {
    for (const path of readdirSync(folder).filter((name) => OURS.test(name)).map((name) => join(folder, name))) {
      if (Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > DEAD_MS) rmSync(path, { force: true });
    }
  } catch { /* the next run tries again */ }
}

/** A file beside `path`, with the content on the disk and the mode `mode`. */
function staged(path: string, content: string | Uint8Array, mode?: number): string {
  const next = join(dirname(path), `.${basename(path)}.${randomUUID()}.openspecs.tmp`);
  const fd = openSync(next, 'wx');
  try {
    writeFileSync(fd, content);
    fsyncSync(fd);
    closeSync(fd);
    if (mode !== undefined) chmodSync(next, mode);
  } catch (e) {
    try {
      closeSync(fd);
    } catch { /* it was */ }
    rmSync(next, { force: true });
    throw e;
  }
  return next;
}

/** The file that a link leads to, so that the link stays. */
const target = (path: string): string => (statSync(path, { throwIfNoEntry: false }) ? realpathSync(path) : path);

/** The mode of a file that is there. Refused for one that is read-only: a rename would go over it. */
function modeOf(path: string): number | undefined {
  const mode = statSync(path, { throwIfNoEntry: false })?.mode;
  if (mode === undefined) return undefined;
  const refuse = (): never => {
    throw new Refused(`${path}: read-only; nothing written`);
  };
  if (!(mode & 0o222)) refuse();
  try {
    accessSync(path, constants.W_OK);
  } catch {
    refuse();
  }
  return mode;
}

function replace(path: string, content: string | Uint8Array, mode: number | undefined): void {
  const to = target(path);
  const next = staged(to, content, mode);
  try {
    renameSync(next, to);
  } catch (e) {
    rmSync(next, { force: true });
    throw e;
  }
}

/** Writes one file, over what is there. */
export function writeWhole(path: string, content: string | Uint8Array): void {
  const mode = modeOf(path);
  finishFirst();
  replace(path, content, mode);
  sweep(dirname(target(path)));
}

/**
 * Writes the files whose content changes, all or none. Refused when one of them no longer holds what was read; when a
 * file cannot be put in its place, those before it are put back.
 */
export function writeAll(changes: readonly Change[]): void {
  const todo = changes.filter((c) => c.now !== c.was);
  for (const { path, was } of todo) {
    if (readIfThere(path) !== was) throw new Refused(`${path}: ${was === null ? 'exists by now' : 'changed meanwhile'}; nothing written`);
  }
  const modes = todo.map(({ path }) => modeOf(path));
  if (todo.length) finishFirst();
  const next: string[] = [];
  let done = 0;
  try {
    todo.forEach(({ path, now }, i) => next.push(staged(target(path), now, modes[i])));
    for (; done < todo.length; done += 1) renameSync(next[done]!, target(todo[done]!.path));
  } catch (e) {
    for (const file of next.slice(done)) rmSync(file, { force: true });
    todo.slice(0, done).forEach(({ path, was }, i) => {
      if (was === null) rmSync(path, { force: true });
      else replace(path, was, modes[i]);
    });
    throw e;
  }
  for (const folder of new Set(todo.map((c) => dirname(target(c.path))))) sweep(folder);
}

/** Makes `folders` with those above them and does `work`; when that fails, the new ones go again. */
export function withFolders<T>(folders: readonly string[], work: () => T): T {
  finishFirst();
  const made: string[] = [];
  const make = (folder: string): void => {
    if (isFolder(folder)) return;
    make(dirname(folder));
    mkdirSync(folder);
    made.push(folder);
  };
  try {
    folders.forEach(make);
    return work();
  } catch (e) {
    for (const folder of made.reverse()) {
      try {
        rmdirSync(folder);
      } catch { /* somebody put something in it */ }
    }
    throw e;
  }
}
