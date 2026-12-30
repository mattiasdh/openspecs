// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The lock of an article in a shared folder, so that two people do not write it at once. The only
// module that reads and writes files (`node:fs`): it is imported by its path and is not in the index.
//
// The lock stands beside the main-language file, as `<that file>.lock`, for all languages of the
// article: JSON with `user`, `since`, `expires` (ISO 8601, UTC) and `session`, byte for byte as other
// programs for these projects write it. A missing, expired, empty or damaged lock file is free; one
// that cannot be read for another reason (a share that dropped) is an error, never free.
//
// A lock file is created exclusively, so of two processes one gets it. An expired or damaged one is
// first moved away, which also only one can do; one that turns out to be a new lock goes back. A file
// that is there but not filled yet may be a lock being written: it gets a moment. What is taken is read
// back. That leaves a gap of microseconds between three processes; locks are advisory.
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { frontText } from 'openspecs-core/meta';
import { languageFile } from './names.ts';

export interface Lock {
  user: string;
  since: string;
  expires: string;
  /** One taking of the lock: a renewal keeps it. */
  session: string;
}

/** Somebody else holds the article. */
export class LockHeld extends Error {
  override name = 'LockHeld';
  readonly holder: Lock;
  constructor(holder: Lock) {
    super(`locked by ${holder.user} until ${holder.expires}`);
    this.holder = holder;
  }
}

export interface LockOptions {
  /**
   * The session that is ours, and that a new lock gets. Without it, every lock of `user` is ours, also one that
   * another program of the same person holds.
   */
  session?: string;
  now?: Date;
  /** The lock file, when it is known (`lockPaths`): else the folder is read for it. */
  file?: string;
}

/** Seconds that a lock lasts. */
export const LOCK_TTL = 1800;

/** How long a file that is no lock may be one being written: its age, and how long we wait. */
const RECENT_MS = 120_000;
const SETTLE_MS = 2000;
const ROUNDS = 5;

// ------------------------------------------------------------------ the file

/** Whether an error of `node:fs` says that there is no such file. */
export const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT';

/** The text of a file, null when there is none. */
function contentOf(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
}

/** The lock file for a file of an article, in any language; `main_lang` of the first language file that has it says which one is the main one. */
export const lockPath = (path: string): string => lockPaths([path]).get(path)!;

/** The lock file of each of `paths`, as `lockPath` gives it, with every folder read once. */
export function lockPaths(paths: readonly string[]): Map<string, string> {
  /** By folder and stem, the names of the language files. */
  const folders = new Map<string, Map<string, string[]>>();
  const namesOf = (folder: string): Map<string, string[]> => {
    let names = folders.get(folder);
    if (!names) {
      names = new Map();
      for (const f of readdirSync(folder).sort()) {
        const stem = languageFile(f)?.stem;
        if (stem) names.set(stem, [...(names.get(stem) ?? []), f]);
      }
      folders.set(folder, names);
    }
    return names;
  };
  const lockOf = (path: string): string => {
    const [folder, name] = [dirname(path), basename(path)];
    const stem = languageFile(name)?.stem;
    if (stem) {
      for (const f of [name, ...(namesOf(folder).get(stem) ?? []).filter((x) => x !== name)]) {
        const main = frontText(contentOf(join(folder, f)) ?? '', 'main_lang');
        if (/^[a-z]{2,3}$/.test(main)) return `${join(folder, `${stem}.${main}.md`)}.lock`;
      }
    }
    return `${path}.lock`;
  };
  return new Map(paths.map((path) => [path, lockOf(path)]));
}

/** As the other programs write it: `", "` and `": "` between the parts, and nothing but ASCII. */
function written(lock: Lock): string {
  const text = (s: string): string => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `{"user": ${text(lock.user)}, "since": ${text(lock.since)}, "expires": ${text(lock.expires)}, "session": ${text(lock.session)}}`;
}

function parsed(text: string | null): Lock | null {
  let data: Partial<Record<keyof Lock, unknown>> | null;
  try {
    data = JSON.parse(text ?? '');
  } catch {
    return null;
  }
  const { user, since, expires, session } = data ?? {};
  if (typeof user !== 'string' || typeof since !== 'string' || typeof expires !== 'string' || typeof session !== 'string') return null;
  return Number.isNaN(timeOf(expires)) ? null : { user, since, expires, session };
}

const isoOf = (ms: number): string => new Date(ms).toISOString().replace(/\.\d+Z$/, '+00:00');

const ISO = /^(\d{4}-\d{2}-\d{2})(?:.(\d{2}:\d{2})(?::(\d{2})(?:[.,]\d+)?)?(?:Z|([+-])(\d{2}):?(\d{2})?)?)?$/;
/** Milliseconds of an ISO 8601 time, UTC without an offset; NaN for anything else. */
function timeOf(text: string): number {
  const m = ISO.exec(text);
  if (!m) return NaN;
  const [, day, minutes = '00:00', seconds = '00', sign, h = '0', min = '0'] = m;
  const local = `${day}T${minutes}:${seconds}`;
  const ms = Date.parse(`${local}Z`);
  // a day that does not exist is not another one
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 19) !== local) return NaN;
  return ms - (sign === '-' ? -1 : 1) * (Number(h) * 60 + Number(min)) * 60_000;
}

const isLive = (lock: Lock | null, now: Date): lock is Lock => lock !== null && timeOf(lock.expires) > now.getTime();
const isOurs = (lock: Lock, user: string, session: string | undefined): boolean => (session === undefined ? lock.user === user : lock.session === session);

// ------------------------------------------------------------------ taking it

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Whether a file was written just now, before or after our clock. */
function isRecent(file: string): boolean {
  const stat = statSync(file, { throwIfNoEntry: false });
  return !!stat && Math.abs(Date.now() - stat.mtimeMs) <= RECENT_MS;
}

/** Creates the lock file; false when there is one. */
function create(file: string, lock: Lock): boolean {
  let fd: number;
  try {
    fd = openSync(file, 'wx');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
  try {
    writeSync(fd, written(lock));
    fsyncSync(fd);
  } catch (e) {
    closeSync(fd);
    rmSync(file, { force: true });
    throw e;
  }
  closeSync(fd);
  return true;
}

const beside = (file: string): string => `${file}.${randomUUID()}.tmp`;

/** Removes a lock file that holds `content`; false when it holds something else by now. */
function clear(file: string, content: string): boolean {
  if (contentOf(file) !== content) return false;
  const aside = beside(file);
  try {
    renameSync(file, aside);
  } catch (e) {
    if (isMissing(e)) return false;
    throw e;
  }
  const isSame = readFileSync(aside, 'utf8') === content;
  if (!isSame && !existsSync(file)) renameSync(aside, file); // somebody took it meanwhile
  else rmSync(aside);
  return isSame;
}

/** Writes our lock anew, whole or not at all; false when the file no longer holds `content`. */
function renew(file: string, content: string, lock: Lock): boolean {
  const next = beside(file);
  try {
    writeFileSync(next, written(lock));
    if (contentOf(file) !== content) return false;
    renameSync(next, file);
    return true;
  } finally {
    rmSync(next, { force: true });
  }
}

/** The lock that is held on an article, null when it is free. `path`: a file of the article, in any language. */
export function readLock(path: string, now = new Date(), file = lockPath(path)): Lock | null {
  const lock = parsed(contentOf(file));
  return isLive(lock, now) ? lock : null;
}

/**
 * Takes the lock of an article, or renews it when it is ours, for `ttl` seconds. Throws LockHeld, with the
 * holder and the end, when it is not.
 */
export function acquire(path: string, user: string, { session, now, ttl = LOCK_TTL, file = lockPath(path) }: LockOptions & { ttl?: number } = {}): Lock {
  const settled = Date.now() + SETTLE_MS;
  for (let round = 0; round < ROUNDS;) {
    const content = contentOf(file);
    const found = parsed(content);
    const time = now ?? new Date();
    const live = isLive(found, time) ? found : null;
    if (live && !isOurs(live, user, session)) throw new LockHeld(live);
    if (content !== null && !found && Date.now() < settled && isRecent(file)) {
      sleep(20);
      continue;
    }
    round += 1;
    const lock: Lock = {
      user, since: live?.since ?? isoOf(time.getTime()), expires: isoOf(time.getTime() + ttl * 1000), session: live?.session ?? session ?? randomUUID().replaceAll('-', ''),
    };
    const isDone = live ? renew(file, content!, lock) : (content === null || clear(file, content)) && create(file, lock);
    if (isDone && parsed(contentOf(file))?.session === lock.session) return lock;
  }
  throw new Error(`${file}: the lock file keeps changing`);
}

/**
 * Gives an article free. Throws LockHeld when somebody else holds it. The expired lock of another and a damaged
 * file stay: they hold nobody back.
 */
export function release(path: string, user: string, { session, now = new Date(), file = lockPath(path) }: LockOptions = {}): void {
  const content = contentOf(file);
  const lock = parsed(content);
  if (!lock) return;
  if (isOurs(lock, user, session)) clear(file, content!);
  else if (isLive(lock, now)) throw new LockHeld(lock);
}
