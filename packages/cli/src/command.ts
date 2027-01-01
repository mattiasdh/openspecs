// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a command of the program is.
import type { ParseArgsConfig } from 'node:util';
import { Refused } from './files.ts';

/** 0: done; 1: done, but there are errors in the text. A refusal, 2, is thrown (`Refused`). */
export type ExitCode = 0 | 1;
export type Values = Record<string, string | boolean | undefined>;

export interface Command {
  /** What follows the name, as `<project> -o out.xlsx`. */
  usage: string;
  /** One line. */
  about: string;
  /** The options and what else there is to know. */
  help: string;
  options: NonNullable<ParseArgsConfig['options']>;
  /** The number of arguments that are no options. */
  takes: readonly [least: number, most: number];
  run(args: string[], values: Values): ExitCode | Promise<ExitCode>;
}

/**
 * A line as it goes to a terminal: nothing that a file holds may break it, move the cursor or turn the direction of the text.
 */
export const safe = (line: string): string =>
  line.replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, ' ').replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, '\uFFFD');

/** The value of an option that takes a text. */
export const text = (values: Values, name: string): string | undefined => values[name] as string | undefined;

/** The file of `-o`, which has to end in `type`. */
export function outputOf(values: Values, type: string): string {
  const out = text(values, 'out');
  if (!out) throw new Refused('give the file to write with -o');
  if (!out.toLowerCase().endsWith(type)) throw new Refused(`will not write ${out}: the name of the file has to end in ${type}`);
  return out;
}
