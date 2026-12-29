// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The bill of quantities as the e-Procurement platform of the Belgian government reads it from Excel: one sheet with
// 11 columns, a row for each lot, section and article, in French and Dutch side by side. The layout, the codes
// of units and those of natures follow the manual of the platform of 2009 (« Manuel pour l'établissement des métrés »).
import { NATURES, UNITS, type TableEntry } from 'openspecs-core/office';
import type { BillRow } from '../bill.ts';
import { writeSheet } from './xlsx.ts';

export const EPROCUREMENT_HEADER = [
  'Article', 'Référence', 'Récapitulatif NL', 'Descriptif NL', 'Récapitulatif FR', 'Descriptif FR', 'TVA', 'Nature', 'Unité', 'Quantité', 'Prix unitaire',
] as const;

/** A code that is in no table is shown as written; the bill has an issue for it. */
const label = (table: readonly TableEntry[], key: string | null, lang: 'fr' | 'nl'): string | null => key && (table.find((e) => e.key === key)?.[lang] ?? key);

/** The cells, header included. `lang`: that of the codes of natures and units. What is for memory (PM) has dashes. */
export function eprocurementRows({ rows }: { rows: readonly BillRow[] }, lang: 'fr' | 'nl'): (string | number | null)[][] {
  return [[...EPROCUREMENT_HEADER], ...rows.map((r) => [
    r.number, r.code || null, r.title.nl || null, r.description.nl || null, r.title.fr || null, r.description.fr || null, null, label(NATURES, r.nature, lang),
    ...(r.nature === 'PM' ? ['-', '-', '-'] : [label(UNITS, r.unit, lang), r.quantity, r.unitPrice]),
  ])];
}

/** The Excel file of a bill. Throws RangeError for a text that no cell holds, which is one of more than 32767 characters. */
export const eprocurementXlsx = (bill: { rows: readonly BillRow[] }, lang: 'fr' | 'nl'): Uint8Array => writeSheet('Métré', eprocurementRows(bill, lang), { numberFormat: '0.0000' });
