// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The placeholders of a Word template, typed as {{name}}, and what each is filled with.
import type { ExportDoc } from '../render/document.ts';

export const FIELDS = ['content', 'project.code', 'project.title', 'document.title', 'date', 'lang'] as const;

const TITLES: Record<string, string> = { fr: 'Cahier des charges', nl: 'Bestek', en: 'Specification' };

/** The ISO date `date` written in `lang`: 23 décembre 2026, 23 december 2026, 23 December 2026. */
function longDate(date: string, lang: string): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const name = new Intl.DateTimeFormat(lang, { month: 'long', timeZone: 'UTC' }).format(Date.UTC(year, month - 1, day));
  return `${day}${lang === 'fr' && day === 1 ? 'er' : ''} ${name} ${year}`;
}

/** The text of every field but `content`, which is the specification itself. `date`: ISO. */
export function fieldValues(d: ExportDoc, date: string): Record<string, string> {
  const known = d.lang in TITLES ? d.lang : 'en';
  return {
    'project.code': d.code,
    'project.title': d.title,
    'document.title': TITLES[known]!,
    date: longDate(date, known),
    lang: d.lang,
  };
}
