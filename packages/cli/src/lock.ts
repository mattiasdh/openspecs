// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `openspecs lock` and `openspecs unlock`: the lock of an article in a shared folder.
import { existsSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { acquire, LOCK_TTL, LockHeld, lockPath, release } from 'openspecs-project/locks';
import { text, type Command } from './command.ts';
import { finishFirst, isFile, isFolder, Refused } from './files.ts';
import { heldBy, WHO, WHO_HELP, whoIs } from './locking.ts';

const SESSIONS = `${WHO_HELP}

The lock is the file <main-language file>.lock and counts for all languages of the article. It belongs to
a session, openspecs:<user>[:<session>], written in it: a later openspecs of the same user and session
renews or releases it, any other program does not, and a lock that another program holds for
the same person is refused like that of somebody else.`;

export const lock: Command = {
  usage: '<article file>',
  about: 'take or renew the lock of an article',
  help: `      --ttl       seconds that it lasts (default ${LOCK_TTL})
${SESSIONS}`,
  options: { ttl: { type: 'string' }, ...WHO },
  takes: [1, 1],
  run([path], values) {
    if (!isFile(path!)) throw new Refused(`${path}: file does not exist`);
    const who = whoIs(values);
    const ttl = Number(text(values, 'ttl') ?? LOCK_TTL);
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > 86_400) throw new Refused('--ttl is a number of seconds, at most 86400');
    finishFirst();
    try {
      const { user, expires } = acquire(path!, who.user, { session: who.session, ttl });
      console.log(`locked by ${user} until ${expires} (${basename(lockPath(path!))})`);
    } catch (e) {
      throw e instanceof LockHeld ? new Refused(`${path}: ${heldBy(e.holder, who)}`) : e;
    }
    return 0;
  },
};

export const unlock: Command = {
  usage: '<article file>',
  about: 'release the lock that lock took',
  help: SESSIONS,
  options: WHO,
  takes: [1, 1],
  run([path], values) {
    if (!isFolder(dirname(path!))) throw new Refused(`${path}: file does not exist`);
    const who = whoIs(values);
    const file = lockPath(path!);
    const isThere = existsSync(file);
    try {
      release(path!, who.user, { session: who.session });
    } catch (e) {
      throw e instanceof LockHeld ? new Refused(`${path}: ${heldBy(e.holder, who)}; not released`) : e;
    }
    console.log(isThere ? `released ${basename(file)}` : `not locked: no ${basename(file)}`);
    return 0;
  },
};
