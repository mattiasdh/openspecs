// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Callouts, Obsidian style: `> [!note] Titre` and the callout's blocks, each line behind `> `.
// Same kinds, labels and opening line as openspecs-import (callouts.py, article.py).
export const CALLOUT_KINDS = ['note', 'important', 'warning'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

const LABELS: Record<CalloutKind, Record<'fr' | 'nl' | 'en', string>> = {
  note: { fr: 'Note', nl: 'Opmerking', en: 'Note' },
  important: { fr: 'Important', nl: 'Belangrijk', en: 'Important' },
  warning: { fr: 'Attention', nl: 'Let op', en: 'Warning' },
};

/** The other kinds Obsidian knows, under each of their names. The printed document knows the three above only. */
const OBSIDIAN: [kinds: string, Record<'fr' | 'nl' | 'en', string>][] = [
  ['abstract summary tldr', { fr: 'Résumé', nl: 'Samenvatting', en: 'Summary' }],
  ['info', { fr: 'Information', nl: 'Informatie', en: 'Information' }],
  ['todo', { fr: 'À faire', nl: 'Te doen', en: 'To do' }],
  ['tip hint', { fr: 'Astuce', nl: 'Tip', en: 'Tip' }],
  ['success check done', { fr: 'Réussi', nl: 'Geslaagd', en: 'Success' }],
  ['question help faq', { fr: 'Question', nl: 'Vraag', en: 'Question' }],
  ['caution attention', { fr: 'Prudence', nl: 'Voorzichtig', en: 'Caution' }],
  ['failure fail missing', { fr: 'Échec', nl: 'Mislukt', en: 'Failure' }],
  ['danger', { fr: 'Danger', nl: 'Gevaar', en: 'Danger' }],
  ['error', { fr: 'Erreur', nl: 'Fout', en: 'Error' }],
  ['bug', { fr: 'Bogue', nl: 'Bug', en: 'Bug' }],
  ['example', { fr: 'Exemple', nl: 'Voorbeeld', en: 'Example' }],
  ['quote cite', { fr: 'Citation', nl: 'Citaat', en: 'Quote' }],
];
const NAMES = new Map(OBSIDIAN.flatMap(([kinds, names]) => kinds.split(' ').map((k) => [k, names] as const)));

export const isCalloutKind = (k: string): k is CalloutKind => (CALLOUT_KINDS as readonly string[]).includes(k);

/** Label printed in the document, in the article's language; an unknown kind as written. */
export function calloutLabel(kind: string, lang: 'fr' | 'nl' | 'en'): string {
  const k = kind.toLowerCase();
  return isCalloutKind(k) ? LABELS[k][lang] : kind;
}

/** The name of a kind in an editor: also that of one Obsidian alone knows; any other as written. */
export const calloutName = (kind: string, lang: 'fr' | 'nl' | 'en'): string => NAMES.get(kind.toLowerCase())?.[lang] ?? calloutLabel(kind, lang);

/** The opening line of a callout as format 1.0 has it: any kind, as written, and its fold. */
export interface QuoteHead { kind: string; fold: '+' | '-' | null; title: string }

/** Without the blanks and tabs at both ends. */
function blankless(s: string): string {
  let [from, to] = [0, s.length];
  while (from < to && ' \t'.includes(s[from]!)) from += 1;
  while (to > from && ' \t'.includes(s[to - 1]!)) to -= 1;
  return s.slice(from, to);
}

/** The opening line without its quote signs; null when it opens a plain quote. */
export function readQuoteHead(line: string): QuoteHead | null {
  const m = /^\[!([A-Za-z][A-Za-z0-9_-]*)\]([+-]?)(?:[ \t]+([^\n]*))?$/.exec(line);
  return m ? { kind: m[1]!, fold: (m[2] || null) as QuoteHead['fold'], title: blankless(m[3] ?? '') } : null;
}

export const writeQuoteHead = (q: { kind: string | null; fold: string | null; title: string }): string =>
  `[!${q.kind}]${q.fold ?? ''}${q.title ? ` ${q.title}` : ''}`;
