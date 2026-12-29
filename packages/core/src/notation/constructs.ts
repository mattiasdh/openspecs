// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Inline constructs (counterpart of the parsers of openspecs_import/inline.py): the source of one construct to its
// model, for editors and renderers.
import {
  NotationError, checkId, escField, isOptionField, parseAttr, parseOption, parseSel, splitFields, splitHead, unescapeField, writeAttrs, type OptionModel,
} from './notation.ts';
import { constructAt } from './scan.ts';

// {choice#ID[ multi][ sel=a,b]: o1=label[*] | o2+=label}

export interface ChoiceModel extends Record<string, unknown> {
  id: string;
  multi: boolean;
  sel: string[] | null;
  options: OptionModel[];
}

export function parseChoice(raw: string): ChoiceModel {
  const [head, body, hasBody] = splitHead(raw.slice('{choice#'.length, -1));
  if (!hasBody) throw new NotationError('choice needs ": options"');
  const toks = head.split(' ');
  const id = checkId(toks[0]!);
  let multi = false;
  let sel: string[] | null = null;
  for (const t of toks.slice(1)) {
    if (t === 'multi' && !multi) multi = true;
    else if (t.startsWith('sel=') && sel === null) sel = parseSel(t);
    else throw new NotationError(`bad choice head token ${t}`);
  }
  return { id, multi, sel, options: splitFields(body).map(parseOption) };
}

// {fill#ID[=VALUE]: hint[ | k=v]*}

export interface FillModel extends Record<string, unknown> {
  id: string;
  value: string | null;
  hint: string;
  attrs: [string, string][];
}

export function parseFill(raw: string): FillModel {
  const [head, body, hasBody] = splitHead(raw.slice('{fill#'.length, -1));
  if (!hasBody) throw new NotationError('fill needs ": hint"');
  const eq = head.indexOf('=');
  const id = checkId(eq >= 0 ? head.slice(0, eq) : head);
  const fields = splitFields(body);
  return {
    id,
    value: eq >= 0 ? unescapeField(head.slice(eq + 1)) : null,
    hint: unescapeField(fields[0]!),
    attrs: fields.slice(1).map(parseAttr),
  };
}

// {prop#ID[=VALUE][ sel=a,b]: Name[ | k=v | oN[+]=label[*] | fill]*}
// (the bodiless {prop#ID} reference is PropRefModel)

export interface PropModel extends Record<string, unknown> {
  id: string;
  name: string;
  attrs: [string, string][];
  options: OptionModel[];
  fill: boolean;
  value: string | null;
  sel: string[] | null;
}

function findUnescapedSel(head: string): number {
  for (let i = 0; i < head.length; i += 1) {
    if (head[i] === '\\') { i += 1; continue; }
    if (head.startsWith(' sel=', i)) return i;
  }
  return -1;
}

export function parseProp(raw: string): PropModel {
  let [head, body, hasBody] = splitHead(raw.slice('{prop#'.length, -1));
  if (!hasBody) throw new NotationError('prop definition needs ": name"');
  let sel: string[] | null = null;
  const k = findUnescapedSel(head);
  if (k >= 0) {
    const token = head.slice(k + 1);
    if (token.includes(' ')) throw new NotationError('bad prop head');
    sel = parseSel(token);
    head = head.slice(0, k);
  }
  const eq = head.indexOf('=');
  const fields = splitFields(body);
  const m: PropModel = {
    id: checkId(eq >= 0 ? head.slice(0, eq) : head),
    name: unescapeField(fields[0]!),
    attrs: [],
    options: [],
    fill: false,
    value: eq >= 0 ? unescapeField(head.slice(eq + 1)) : null,
    sel,
  };
  for (const f of fields.slice(1)) {
    if (f === 'fill') m.fill = true;
    else if (isOptionField(f)) m.options.push(parseOption(f));
    else m.attrs.push(parseAttr(f));
  }
  return m;
}

// {measure#ID[ sel]: METHOD[ | unit=KEY][ | nature=KEY][ | when=ID,ID][ | default][ | k=v]*}

export interface MeasureModel extends Record<string, unknown> {
  id: string;
  /** The measurement in use in a project. */
  sel: boolean;
  /** `<br>` is a line break in it (core/measure.ts). */
  method: string;
  unit: string | null;
  nature: string | null;
  /** Variants or options it goes with. */
  when: string[];
  isDefault: boolean;
  /** The other `k=v` fields. */
  attrs: [string, string][];
}

export function parseMeasurement(raw: string): MeasureModel {
  const [head, body, hasBody] = splitHead(raw.slice('{measure#'.length, -1));
  if (!hasBody) throw new NotationError('measure needs ": method"');
  const [id, ...flags] = head.split(' ');
  if (flags.length > 1 || (flags.length && flags[0] !== 'sel')) throw new NotationError(`bad measure head ${JSON.stringify(head)}`);
  // without a method the fields start right after the colon: `{measure#m1: | unit=st}`
  const fields = body.startsWith('| ') ? ['', ...splitFields(body.slice(2))] : splitFields(body);
  const m: MeasureModel = {
    id: checkId(id!), sel: flags.length > 0, method: unescapeField(fields[0]!), unit: null, nature: null, when: [], isDefault: false, attrs: [],
  };
  const seen = new Set<string>();
  for (const f of fields.slice(1)) {
    const [k, v] = f === 'default' ? [f, ''] : parseAttr(f);
    if (seen.has(k)) throw new NotationError(`measure field ${k} twice`);
    seen.add(k);
    if (f === 'default') m.isDefault = true;
    else if (k === 'unit' || k === 'nature') m[k] = v;
    else if (k === 'when') m.when = v.split(',').map(checkId);
    else m.attrs.push([k, v]);
  }
  return m;
}

/** The source of a measurement, its fields in the order of the rules. */
export function writeMeasurement(m: MeasureModel): string {
  const fields = [
    ...(m.unit === null ? [] : [`unit=${escField(m.unit)}`]), ...(m.nature === null ? [] : [`nature=${escField(m.nature)}`]),
    ...(m.when.length ? [`when=${m.when.join(',')}`] : []), ...(m.isDefault ? ['default'] : []), ...writeAttrs(m.attrs),
  ];
  const body = [escField(m.method.replace(/[ \t\r\n]+/g, ' ').replace(/^ | $/g, '')), ...fields].join(' | ').trimStart();
  return `{measure#${m.id}${m.sel ? ' sel' : ''}:${body && ` ${body}`}}`;
}

// {prop#ID}, {ref#KEY}, [[target]]
export interface PropRefModel extends Record<string, unknown> { id: string }
export interface RefModel extends Record<string, unknown> { key: string }
export interface LinkModel extends Record<string, unknown> { target: string }

export function parsePropRef(raw: string): PropRefModel {
  const rest = raw.slice('{prop#'.length, -1);
  if (splitHead(rest)[2]) throw new NotationError('not a reference');
  return { id: checkId(rest) };
}

export function parseRef(raw: string): RefModel {
  return { key: checkId(raw.slice('{ref#'.length, -1)) };
}

export function parseLink(raw: string): LinkModel {
  let out = '';
  const s = raw.slice(2, -2);
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '\\' && i + 1 < s.length && '\\]'.includes(s[i + 1]!)) { out += s[i + 1]; i += 1; }
    else out += s[i];
  }
  return { target: out };
}

/** A construct and what it says. */
export type Construct =
  | { type: 'choice'; model: ChoiceModel }
  | { type: 'fill'; model: FillModel }
  | { type: 'prop'; model: PropModel }
  | { type: 'propref'; model: PropRefModel }
  | { type: 'ref'; model: RefModel }
  | { type: 'measure'; model: MeasureModel };

/** The model of one whole construct, braces included; throws NotationError when it is malformed. */
export function parseConstruct(raw: string): Construct {
  switch (constructAt(raw, 0)) {
    case 'choice': return { type: 'choice', model: parseChoice(raw) };
    case 'fill': return { type: 'fill', model: parseFill(raw) };
    case 'prop': return splitHead(raw.slice('{prop#'.length, -1))[2]
      ? { type: 'prop', model: parseProp(raw) }
      : { type: 'propref', model: parsePropRef(raw) };
    case 'ref': return { type: 'ref', model: parseRef(raw) };
    case 'measure': return { type: 'measure', model: parseMeasurement(raw) };
    default: throw new NotationError(`unknown construct ${JSON.stringify(raw)}`);
  }
}
