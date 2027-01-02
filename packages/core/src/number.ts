// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// How a value of a construct is read as a number (format, section 6.6), as openspecs-import `number_text`.
import { pyTrim } from './render/runs.ts';

/** The digits, points and commas of a number, as the source of a pattern. */
export const NUMBER = '\\d+(?:[.,]\\d+)*';

/** Digits with the groups of three that blanks part off behind them. */
const BLANKED = /\d+(?:[ \u00a0\u2009\u202f]\d{3}(?!\d))+/g;
const BLANK = /([ \u00a0\u2009\u202f])/;

/** Whether digits can be the first group of thousands: one to three, not beginning with `0`. */
const isFirst = (digits: string): boolean => digits.length <= 3 && !digits.startsWith('0');

/**
 * The text without the blanks that part thousands; `&nbsp;` is a blank. Such a blank stands behind a first group of one
 * to three digits that does not begin with `0`, or behind the groups of three that follow it. No letter leads the first
 * group (`EI1 120`), and it is not behind a point or a comma of a number (`2,5 000`).
 */
export const joinThousands = (text: string): string =>
  text.replaceAll('&nbsp;', '\u00a0').replace(BLANKED, (match, at: number, all: string) => {
    // no look-behind, which old devices cannot read
    const before = all.slice(Math.max(at - 2, 0), at);
    // digits and blanks, in turn
    const [out = '', ...rest] = match.split(BLANK);
    let grouped = isFirst(out) && !/\p{L}$/u.test(before) && !/\d[.,]$/.test(before);
    let joined = out;
    for (let i = 0; i < rest.length; i += 2) {
      const [blank, digits] = [rest[i]!, rest[i + 1]!];
      joined += grouped ? digits : blank + digits;
      // a group that was not joined may itself be the first one
      grouped ||= isFirst(digits);
    }
    return joined;
  });

/** What stands before a dot that parts thousands: groups, the first of one to three digits that does not begin with `0`. */
const GROUPS = /^(?!0)\d{1,3}(?:\.\d{3})*$/;

/**
 * The parts of a `NUMBER`, its blanks joined: whole and decimals. A dot before exactly three digits parts thousands
 * and is left out when only groups of thousands stand before it: `1234.567` and `0.035` are decimals. More than two
 * parts are no number, as in a date.
 */
export function numberParts(token: string): string[] {
  const grouped = token.replace(/\.(?=\d{3}(?!\d))/g, (dot, at: number, all: string) => (GROUPS.test(all.slice(0, at)) ? '' : dot));
  return grouped.replaceAll(',', '.').split('.');
}

export interface WrittenNumber { sign: '' | '-'; whole: string; decimals: string }

const WHOLE = new RegExp(`^(-?)(${NUMBER})$`);

/** The number that a text wholly is, its digits as written; null where it is none. */
export function readNumber(text: string): WrittenNumber | null {
  const m = WHOLE.exec(joinThousands(pyTrim(text)));
  if (!m) return null;
  const [whole, decimals = '', ...more] = numberParts(m[2]!);
  return more.length ? null : { sign: m[1] as WrittenNumber['sign'], whole: whole!, decimals };
}
