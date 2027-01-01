#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The program `openspecs`: one command for each thing that is done with articles and projects.
import { parseArgs } from 'node:util';
import { CellTooLong, OpenMarkError } from 'openspecs-export';
import { version } from '../package.json';
import { safe, type Command, type Values } from './command.ts';
import { compare } from './compare.ts';
import { copy } from './copy.ts';
import { docx } from './docx.ts';
import { elements } from './elements.ts';
import { eprocurement } from './eprocurement.ts';
import { Refused } from './files.ts';
import { ids } from './ids.ts';
import { lock, unlock } from './lock.ts';
import { marks, resolve } from './marks.ts';
import { outline } from './outline.ts';
import { quantities } from './quantities.ts';
import { renumber } from './renumber.ts';

const COMMANDS: Record<string, Command> = { docx, eprocurement, outline, copy, renumber, quantities, elements, compare, marks, resolve, ids, lock, unlock };

const USAGE = `usage: openspecs <command> …

${Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(13)} ${c.about}`).join('\n')}

openspecs <command> --help says more; openspecs --version is the version.

A project is a folder with a _project.yaml. Exit codes: 0 done; 1 done, but there are errors in the text;
2 refused, and nothing is written: the last line of stderr says why.`;

async function main([name, ...rest]: string[]): Promise<number> {
  if (name === '--help' || name === '-h' || name === 'help') {
    console.log(USAGE);
    return 0;
  }
  if (name === '--version') {
    console.log(version);
    return 0;
  }
  if (name === undefined) throw new Refused('give a command; openspecs --help lists them');
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name]! : null;
  if (!command) throw new Refused(`no command '${name}'; openspecs --help lists them`);
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { ...command.options, help: { type: 'boolean', short: 'h' } } });
  if (values.help) {
    console.log(`usage: openspecs ${name} ${command.usage}\n\n${command.about}\n\n${command.help}`);
    return 0;
  }
  const [least, most] = command.takes;
  if (positionals.length < least || positionals.length > most) throw new Refused(`usage: openspecs ${name} ${command.usage}`);
  return command.run(positionals, values as Values);
}

/** Why it is refused, on one line. */
function reason(e: unknown): string {
  if (e instanceof OpenMarkError) {
    const of = e.title;
    if (of) return `a review mark in the title of ${of.kind === 'lot' ? `the lot ${of.key}` : of.kind === 'node' ? `the node ${of.number}` : 'the project'}: decide on it in _project.yaml first`;
    return `a review mark in ${e.article}: resolve it first`;
  }
  const { name, message, code } = e as NodeJS.ErrnoException;
  const known = e instanceof Refused || e instanceof CellTooLong || code !== undefined;
  return `${known ? '' : `${name}: `}${message.replace(/\s*\n\s*/g, ' ')}`;
}

process.stdout.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code !== 'EPIPE') throw e; // who reads the lines has enough of them
});
try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  if (process.env.OPENSPECS_DEBUG) console.error(e);
  console.error(`error: ${safe(reason(e))}`);
  process.exitCode = 2;
}
