// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The units and natures of the Belgian practice with their aliases, as openspecs-import has them in
// data/profiles/be.yaml (xcheck compares the two; the rubric list is in rubrics.ts). Keys are what
// the files store, fr/nl are labels.

export interface TableEntry { key: string; fr: string; nl: string; fr_label: string; nl_label: string }

export const UNITS: readonly TableEntry[] = [
  {"key": "bu", "fr": "tu", "nl": "bu", "fr_label": "Tuyau", "nl_label": "Buis"},
  {"key": "cm", "fr": "cm", "nl": "cm", "fr_label": "Centimètre", "nl_label": "Centimeter"},
  {"key": "d", "fr": "j", "nl": "d", "fr_label": "Jour", "nl_label": "Dag"},
  {"key": "dm", "fr": "dm", "nl": "dm", "fr_label": "Décimètre", "nl_label": "Decimeter"},
  {"key": "dm2", "fr": "dm²", "nl": "dm²", "fr_label": "Décimètre carré", "nl_label": "Vierkante decimeter"},
  {"key": "dm3", "fr": "dm³", "nl": "dm³", "fr_label": "Décimètre cube", "nl_label": "Kubieke decimeter"},
  {"key": "EUR", "fr": "EUR", "nl": "EUR", "fr_label": "Euro", "nl_label": "Euro"},
  {"key": "gr", "fr": "gr", "nl": "gr", "fr_label": "Gramme", "nl_label": "Gram"},
  {"key": "u", "fr": "h", "nl": "u", "fr_label": "Heure", "nl_label": "Uur"},
  {"key": "ha", "fr": "ha", "nl": "ha", "fr_label": "Hectare", "nl_label": "Hectare"},
  {"key": "hl", "fr": "hl", "nl": "hl", "fr_label": "Hectolitre", "nl_label": "Hectoliter"},
  {"key": "kg", "fr": "kg", "nl": "kg", "fr_label": "Kilogramme", "nl_label": "Kilogram"},
  {"key": "km", "fr": "km", "nl": "km", "fr_label": "Kilomètre", "nl_label": "Kilometer"},
  {"key": "l", "fr": "l", "nl": "l", "fr_label": "Litre", "nl_label": "Liter"},
  {"key": "lm", "fr": "mc", "nl": "lm", "fr_label": "Mètre courant", "nl_label": "Lopende meter"},
  {"key": "ma", "fr": "mo", "nl": "ma", "fr_label": "Mois", "nl_label": "Maand"},
  {"key": "m", "fr": "m", "nl": "m", "fr_label": "Mètre", "nl_label": "Meter"},
  {"key": "m/week", "fr": "m/semaine", "nl": "m/week", "fr_label": "Mètre par semaine", "nl_label": "Meter per week"},
  {"key": "m/maand", "fr": "m/mois", "nl": "m/maand", "fr_label": "Mètre par mois", "nl_label": "Meter per maand"},
  {"key": "m2", "fr": "m²", "nl": "m²", "fr_label": "Mètre carré", "nl_label": "Vierkante meter"},
  {"key": "m2/cm", "fr": "m²/cm", "nl": "m²/cm", "fr_label": "Mètre carré par centimètre", "nl_label": "Vierkante meter per centimeter"},
  {"key": "m2/week", "fr": "m²/semaine", "nl": "m²/week", "fr_label": "Mètre carré par semaine", "nl_label": "Vierkante meter per week"},
  {"key": "m2/maand", "fr": "m²/mois", "nl": "m²/maand", "fr_label": "Mètre carré par mois", "nl_label": "Vierkante meter per maand"},
  {"key": "m3", "fr": "m³", "nl": "m³", "fr_label": "Mètre cube", "nl_label": "Kubieke meter"},
  {"key": "st", "fr": "p", "nl": "st", "fr_label": "Pièce", "nl_label": "Stuk"},
  {"key": "st/week", "fr": "p/semaine", "nl": "st/week", "fr_label": "Pièce par semaine", "nl_label": "Stuk per week"},
  {"key": "st/maand", "fr": "p/mois", "nl": "st/maand", "fr_label": "Pièce par mois", "nl_label": "Stuk per maand"},
  {"key": "t", "fr": "t", "nl": "t", "fr_label": "Tonne", "nl_label": "Ton"},
  {"key": "Wa", "fr": "Wa", "nl": "Wa", "fr_label": "Watt", "nl_label": "Watt"},
  {"key": "w", "fr": "s", "nl": "w", "fr_label": "Semaine", "nl_label": "Week"},
];

export const NATURES: readonly TableEntry[] = [
  {"key": "QF", "fr": "QF", "nl": "FH", "fr_label": "Quantité forfaitaire", "nl_label": "Forfaitaire hoeveelheid"},
  {"key": "PG", "fr": "PG", "nl": "GP", "fr_label": "Prix Global", "nl_label": "Globale prijs"},
  {"key": "PM", "fr": "PM", "nl": "PM", "fr_label": "Pour mémoire", "nl_label": "Pro memorie"},
  {"key": "QP", "fr": "QP", "nl": "VH", "fr_label": "Quantité présumée", "nl_label": "Vermoedelijke hoeveelheid"},
  {"key": "SAJ", "fr": "SAJ", "nl": "TVS", "fr_label": "Somme à justifier", "nl_label": "Te verantwoorden som"},
];

/** What stands before the lines that a measurement prints. */
export const MEASURE_LABELS = {
  unit: { fr: 'Unité de mesure', nl: 'Meeteenheid', en: 'Unit' },
  method: { fr: 'Code de mesurage', nl: 'Meetcode', en: 'Method' },
  nature: { fr: 'Nature du marché', nl: 'Aard van de overeenkomst', en: 'Contract type' },
};

/** Other codes of a unit, as the libraries write them and as they print in French. */
const UNIT_ALIASES: Record<string, string> = {
  'm²': 'm2', 'm³': 'm3', 'dm²': 'dm2', 'dm³': 'dm3', p: 'st', pc: 'st', pce: 'st', mc: 'lm', ml: 'lm', h: 'u', j: 'd', mo: 'ma', s: 'w', tu: 'bu', ton: 't',
};
/** Other codes of a nature, as the libraries and the e-Procurement forms write them. */
export const NATURE_ALIASES: Record<string, string> = { FH: 'QF', GP: 'PG', SOG: 'PG', VH: 'QP', TVS: 'SAJ' };

const finder = (table: readonly TableEntry[], aliases: Record<string, string>): ((code: string) => string) => {
  const keys = new Map([...Object.entries(aliases), ...table.map((e) => [e.key, e.key])].map(([code, key]) => [code!.toUpperCase(), key!]));
  return (code) => keys.get(code.toUpperCase()) ?? code;
};
/** The key of a unit written as its key or as an alias, in any case; the code itself when it is neither. */
export const unitKey = finder(UNITS, UNIT_ALIASES);
export const natureKey = finder(NATURES, NATURE_ALIASES);

/** The codes of units and natures that a project reads: those of the built-in tables and the project's own aliases. */
export interface Codes { unit: (code: string) => string; nature: (code: string) => string }
export const OFFICE_CODES: Codes = { unit: unitKey, nature: natureKey };
/** `units`, `natures`: alias → key, as in `unit_aliases` and `nature_aliases` of a `_scheme.yaml`. */
export const codesWith = (units: Record<string, string>, natures: Record<string, string>): Codes => ({
  unit: finder(UNITS, { ...UNIT_ALIASES, ...units }), nature: finder(NATURES, { ...NATURE_ALIASES, ...natures }),
});
