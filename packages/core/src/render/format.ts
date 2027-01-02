// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { readNumber, type WrittenNumber } from '../number.ts';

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

/** A JavaScript number keeps its exact value: its point is the decimal sign. */
function ofNumber(x: number): WrittenNumber | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(withoutExponent(String(x)));
  return m && { sign: m[1] as WrittenNumber['sign'], whole: m[2]!, decimals: m[3] ?? '' };
}

/** Belgian format, 1.000 and 0,25 (openspecs-import `fmt_number`); a text that is no number is returned unchanged. */
export function formatNumber(x: string | number): string {
  const n = typeof x === 'number' ? ofNumber(x) : readNumber(x);
  if (!n) return String(x);
  const whole = n.whole.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+$)/g, '.');
  return `${n.sign}${whole}${/[^0]/.test(n.decimals) ? `,${n.decimals}` : ''}`;
}
