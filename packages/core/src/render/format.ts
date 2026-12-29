// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { pyTrim } from './runs.ts';

/** Digits of a number JavaScript writes with an exponent (`1e-7`). */
function withoutExponent(s: string): string {
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (!m) return s;
  const [, sign, first, rest = '', exp] = m;
  const digits = first! + rest;
  const point = 1 + Number(exp);
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
  return `${sign}${digits.slice(0, point).padEnd(point, '0')}${digits.length > point ? `.${digits.slice(point)}` : ''}`;
}

/** Belgian format, 1.000 and 0,25 (openspecs-import `fmt_number`); a text that is no number is returned unchanged. */
export function formatNumber(x: string | number): string {
  const m = /^(-?)0*(\d+)(?:\.(\d+))?$/.exec(typeof x === 'number' ? withoutExponent(String(x)) : pyTrim(x));
  if (!m) return String(x);
  const [, sign, whole, frac = ''] = m;
  return `${sign}${whole!.replace(/\B(?=(\d{3})+$)/g, '.')}${/[^0]/.test(frac) ? `,${frac}` : ''}`;
}
