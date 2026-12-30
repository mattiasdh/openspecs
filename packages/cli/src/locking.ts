// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Who we are for the locks of a shared folder, and holding files while they are written.
import { randomUUID } from 'node:crypto';
import { userInfo } from 'node:os';
import { acquire, LockHeld, lockPaths, readLock, release, type Lock } from 'openspecs-project/locks';
import { finishFirst, Refused } from './files.ts';

export interface Who {
  user: string;
  /** Of the locks that `lock` takes. */
  session: string;
}

/** The options of every command that takes a lock or meets one. */
export const WHO = { user: { type: 'string' }, session: { type: 'string' } } as const;
export const WHO_HELP = `      --user      your name, which a lock shows to others (default: that of the account)
      --session   tells two programs of one person apart, such as two conversations with an assistant; without
                  it OPENSPECS_SESSION, else none. Give the same one to lock, to the commands
                  between, and to unlock`;

function accountName(): string {
  try {
    return userInfo().username;
  } catch {
    return '';
  }
}

/**
 * A lock belongs to a session. That of this program is made of a fixed prefix, the user and the session given, so
 * that a later process has the same one, and no other program for these projects has it.
 */
export function whoIs(values: { user?: string; session?: string }): Who {
  const user = values.user || process.env.USER || process.env.USERNAME || accountName();
  if (!user) throw new Refused('no user name: give --user');
  const session = values.session || process.env.OPENSPECS_SESSION;
  return { user, session: ['openspecs', user, ...(session ? [session] : [])].join(':') };
}

/** `locked by Ann until …`; when it is the same person, that another program or session has it. */
export const heldBy = ({ user, expires }: Lock, who: Who): string =>
  `locked by ${user}${user === who.user ? ' in another program or session' : ''} until ${expires}`;

/** Refuses when somebody else holds one of `paths`. */
export function refuseHeld(paths: readonly string[], who: Who, files = lockPaths(paths)): void {
  for (const path of paths) {
    const held = readLock(path, undefined, files.get(path));
    if (held && held.session !== who.session) throw new Refused(`${path}: ${heldBy(held, who)}; nothing written`);
  }
}

/** Seconds: long enough for one write, short when the program is stopped in the middle. */
const WRITE_TTL = 300;

/** Does `work` while we hold `paths`, or refuses when somebody else holds one. A lock that is ours already stays. */
export function holding<T>(paths: readonly string[], who: Who, work: () => T): T {
  const files = lockPaths(paths);
  refuseHeld(paths, who, files);
  if (paths.length) finishFirst();
  const session = `${who.session}:${randomUUID()}`; // of this run: a second one waits its turn
  const taken: { path: string; file: string }[] = [];
  try {
    for (const [file, path] of new Map(paths.map((p) => [files.get(p)!, p]))) {
      if (readLock(path, undefined, file)?.session === who.session) continue;
      try {
        acquire(path, who.user, { session, ttl: WRITE_TTL, file });
      } catch (e) {
        throw e instanceof LockHeld ? new Refused(`${path}: ${heldBy(e.holder, who)}; nothing written`) : e;
      }
      taken.push({ path, file });
    }
    return work();
  } finally {
    for (const { path, file } of taken) {
      try {
        release(path, who.user, { session, file });
      } catch { /* it ends by itself */ }
    }
  }
}
