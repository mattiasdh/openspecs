// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Rubrics: the list of the `be` profile (openspecs_import data/profiles/be.yaml `rubrics`, in its list order) and the
// default rubrics. Data only.
export interface RubricDef { key: string; fr: string; nl: string; parent?: string; print?: false }
export type Lang = 'fr' | 'nl';

// Order: that of the profile, with `environment` after `maintenance` and
// `special.misc` under `special`.
export const RUBRICS: readonly RubricDef[] = [
  {"key": "scope", "fr": "Description – Définition / Comprend", "nl": "Omschrijving"},
  {"key": "scope.remarks", "fr": "Remarques importantes", "nl": "Belangrijke opmerkingen", "parent": "scope"},
  {"key": "location", "fr": "Localisation", "nl": "Toepassing"},
  {"key": "materials", "fr": "Matériaux", "nl": "Materiaal"},
  {"key": "materials.general", "fr": "Caractéristiques générales", "nl": "Specificaties", "parent": "materials"},
  {"key": "materials.finish", "fr": "Finitions", "nl": "Afwerking", "parent": "materials"},
  {"key": "materials.extra", "fr": "Prescriptions complémentaires", "nl": "Aanvullende specificaties", "parent": "materials"},
  {"key": "materials.performance", "fr": "Critères de performance", "nl": "Prestatiecriteria", "parent": "materials"},
  {"key": "execution", "fr": "Exécution / mise en œuvre", "nl": "Uitvoering"},
  {"key": "execution.general", "fr": "Prescriptions générales", "nl": "Algemene voorschriften", "parent": "execution"},
  {"key": "execution.extra", "fr": "Notes d'exécution complémentaires", "nl": "Aanvullende uitvoeringsvoorschriften", "parent": "execution"},
  {"key": "execution.samples", "fr": "Échantillons", "nl": "Stalen", "parent": "execution"},
  {"key": "controls", "fr": "Contrôles particuliers", "nl": "Keuring"},
  {"key": "maintenance", "fr": "Entretien", "nl": "Onderhoud"},
  {"key": "environment", "fr": "Environnement et circularité", "nl": "Milieu en circulariteit"},
  {"key": "references", "fr": "Documents de référence complémentaires", "nl": "Referentiedocumenten"},
  {"key": "references.materials", "fr": "Matériau", "nl": "Materiaal", "parent": "references"},
  {"key": "references.execution", "fr": "Exécution", "nl": "Uitvoering", "parent": "references"},
  {"key": "special", "fr": "Prescriptions spéciales", "nl": "Bijzondere voorschriften"},
  {"key": "special.misc", "fr": "Divers", "nl": "Varia", "parent": "special"},
  {"key": "measure", "fr": "Mesurage", "nl": "Meting"},
  {"key": "help", "fr": "Aide (non imprimée)", "nl": "Hulp (niet afgedrukt)", "print": false},
];

/** Rubrics that every article is expected to have. */
export const DEFAULT_RUBRICS: readonly string[] = ['scope', 'materials', 'execution', 'measure'];

const INDEX = new Map(RUBRICS.map((r, i) => [r.key, i]));
export const rubricIndex = (key: string): number => INDEX.get(key) ?? -1;
export const rubricDef = (key: string): RubricDef | undefined => RUBRICS[rubricIndex(key)];
export const rubricTitle = (key: string, lang: Lang): string => rubricDef(key)?.[lang] ?? key;

/** `x-<slug>` from a free title, unique among `existing`. */
export function projectKey(title: string, existing: Iterable<string>): string {
  const slug = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'rubrique';
  const taken = new Set(existing);
  let key = `x-${slug}`;
  for (let n = 2; taken.has(key); n += 1) key = `x-${slug}-${n}`;
  return key;
}
