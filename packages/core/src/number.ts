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

/** Digits, and a blank that may part thousands behind them: three digits follow. */
const BLANK = /(\d+)[ \u00a0\u2009\u202f](?=\d{3}(?!\d))/g;

/**
 * The text without the blanks that part thousands; `&nbsp;` is a blank. Such a blank stands behind a group of one to
 * three digits, which no letter leads (`EI1 120`) and which is not behind a point or a comma of a number (`2,5 000`).
 */
export const joinThousands = (text: string): string =>
  text.replaceAll('&nbsp;', '\u00a0').replace(BLANK, (match, digits: string, at: number, all: string) => {
    // no look-behind, which old devices cannot read
    const before = all.slice(Math.max(at - 2, 0), at);
    return digits.length > 3 || /\p{L}$/u.test(before) || /\d[.,]$/.test(before) ? match : digits;
  });

/** What stands before a dot that parts thousands: groups, the first of one to three digits and not a lone `0`. */
const GROUPS = /^(?!0(?:\.|$))\d{1,3}(?:\.\d{3})*$/;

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
