// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a choice, a value to fill in and a property print, without the article around them.
import type { FillModel, PropModel } from 'openspecs-core/notation/constructs';
import type { OptionModel } from 'openspecs-core/notation/notation';
import { UNITS } from 'openspecs-core/office';
import { formatNumber } from 'openspecs-core/render/format';
import { plainRun, valueText } from 'openspecs-core/render/runs';
import type { Run } from 'openspecs-core/render/types';

export type UiLang = 'fr' | 'nl' | 'en';
export const uiLangOf = (lang: string): UiLang => (lang === 'fr' || lang === 'nl' ? lang : 'en');

export const ELLIPSIS = '…';
// French for a language that has no word here
export const DEFAULT_MARK = { fr: 'par défaut', nl: 'standaard', en: 'par défaut' };
const OPS: Record<string, string> = { '<=': '≤', '>=': '≥', '&lt;=': '≤', '&gt;=': '≥' };

export const joined = (parts: Run[][], sign: string): Run[] => parts.flatMap((p, i) => [...(i ? [plainRun(sign)] : []), ...p]);

/** `base`: every option, as a library shows them; else what was chosen. `blank`: what stands for something undecided. */
export function constructPrinter({ lang, base, blank }: { lang: string; base: boolean; blank: (kind: 'choice' | 'fill' | 'prop', id: string) => Run[] }) {
  const chosen = (kind: 'choice' | 'prop', m: { id: string; sel: string[] | null; options: OptionModel[] }): Run[] => {
    if (base) return joined(m.options.map((o) => [...valueText(o.label), ...(o.isDefault ? [plainRun(` (${DEFAULT_MARK[uiLangOf(lang)]})`)] : [])]), ' / ');
    const on = m.sel?.length ? m.options.filter((o) => m.sel!.includes(o.key)) : m.options.filter((o) => o.isDefault);
    return on.length ? joined(on.map((o) => valueText(o.label)), ', ') : blank(kind, m.id);
  };
  /** A value with its unit; null or '' = undecided. */
  const quantity = (kind: 'fill' | 'prop', id: string, raw: string | null | undefined, at: ReadonlyMap<string, string>): Run[] => {
    const unit = at.get('unit');
    const text = raw ? valueText(unit || at.get('type') === 'number' ? formatNumber(raw) : raw) : blank(kind, id);
    if (!unit) return text;
    const def = lang === 'fr' || lang === 'nl' ? UNITS.find((u) => u.key === unit)?.[lang] : undefined;
    return [...text, plainRun(` ${def || unit}`)];
  };
  const fill = (m: FillModel): Run[] => quantity('fill', m.id, base ? null : m.value, new Map(m.attrs));
  const prop = (m: PropModel, withName: boolean): Run[] => {
    const at = new Map(m.attrs);
    const op = at.get('op');
    const std = at.get('std');
    return joined([
      ...(withName ? [valueText(m.name)] : []),
      ...(op && !m.options.length ? [[plainRun(OPS[op] ?? op)]] : []),
      m.options.length ? chosen('prop', m) : quantity('prop', m.id, m.value ?? at.get('value'), at),
      ...(std ? [[plainRun(`(${std})`)]] : []),
    ], ' ');
  };
  return { chosen, fill, prop };
}
