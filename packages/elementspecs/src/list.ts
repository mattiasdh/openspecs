// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The JSON list of model elements, which a program that reads a model writes. Keys that the format does not name are passed over.
import { unknownMajor } from 'openspecs-core/meta';
import { ElementListError } from './errors.ts';
import type { Elements } from './file.ts';
import { BUILT_IN, KINDS, RENOVATION, SIZES, type Kind } from './values.ts';

export interface Part { material: string | null; thickness: number | null }

export interface ModelElement {
  guid: string;
  /** A key of `models`; '' when the list names none. */
  model: string;
  kind: Kind;
  /** Null: empty. A property that is not here is not readable. */
  values: ReadonlyMap<string, string | number | boolean | null>;
  notApplicable: ReadonlySet<string>;
  /** The layers of the build-up; null where they are not readable. */
  parts: readonly Part[] | null;
}

/** What is wrong at a place, until it is known which element that is of. */
class Fault {
  constructor(readonly where: string, readonly what: string) {}
}

function fail(where: string, what: string): never {
  throw new Fault(where, what);
}

/** The error of the list; `element` tells which one a person has to look for, once its guid is read. */
const refusal = (e: unknown, element = ''): unknown => (e instanceof Fault ? new ElementListError(`element list: ${e.where}${element} ${e.what}`) : e);

type Data = Record<string, unknown>;

const object = (v: unknown, where: string): Data => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Data) : fail(where, 'must be an object'));

const array = (v: unknown, where: string): unknown[] => (Array.isArray(v) ? v : fail(where, 'must be a list'));

const string = (v: unknown, where: string): string => (typeof v === 'string' ? v : fail(where, 'must be a text'));

/** A finite number, or null where there is none: JSON reads 1e999 as infinity. */
const numberOrNull = (v: unknown, where: string): number | null =>
  v === null || v === undefined ? null : Number.isFinite(v) ? (v as number) : fail(where, 'must be a number');

function readValues(file: Elements, v: unknown, where: string): ModelElement['values'] {
  const out = new Map<string, string | number | boolean | null>();
  for (const [name, x] of Object.entries(object(v ?? {}, where))) {
    const at = `${where}.${name}`;
    // any other status would match no rule, and nothing would say so
    if (name === 'renovation' && x !== null && !RENOVATION.includes(x as string)) fail(at, "must be new, existing, demolish, '' or null");
    if (SIZES.includes(name)) out.set(name, numberOrNull(x, at));
    else if (x === null || typeof x === 'string' || typeof x === 'boolean' || Number.isFinite(x)) out.set(name, x as string | number | boolean | null);
    // a property that this file does not declare may hold anything
    else if (BUILT_IN.includes(name) || file.properties.has(name)) fail(at, 'must be a text, a number, true, false or null');
  }
  return out;
}

function readPart(v: unknown, where: string): Part {
  const part = object(v, where);
  return {
    material: part.material === null || part.material === undefined ? null : string(part.material, `${where}.material`),
    thickness: numberOrNull(part.thickness, `${where}.thickness`),
  };
}

function readElement(file: Elements, v: unknown, where: string): ModelElement {
  const e = object(v, where);
  const guid = string(e.guid, `${where}.guid`);
  if (!guid) fail(`${where}.guid`, 'must be given');
  try {
    return readNamed(file, e, guid, where);
  } catch (f) {
    const model = typeof e.model === 'string' && e.model ? `, model ${e.model}` : '';
    throw refusal(f, ` (guid ${guid}${model})`);
  }
}

function readNamed(file: Elements, e: Data, guid: string, where: string): ModelElement {
  const model = string(e.model ?? '', `${where}.model`);
  if (model && !file.models.some((m) => m.key === model)) fail(`${where}.model`, `is model '${model}', which is not a key of 'models' in _elements.yaml`);
  const kind = string(e.kind, `${where}.kind`);
  if (!(KINDS as readonly string[]).includes(kind)) fail(`${where}.kind`, `must be a kind (${KINDS.join(', ')}), not '${kind}'`);
  const notApplicable = array(e.not_applicable ?? [], `${where}.not_applicable`).map((p, i) => string(p, `${where}.not_applicable[${i}]`));
  const parts = e.parts ?? null;
  return {
    guid,
    model,
    kind: kind as Kind,
    values: readValues(file, e.values, `${where}.values`),
    notApplicable: new Set(notApplicable),
    parts: parts === null ? null : array(parts, `${where}.parts`).map((p, i) => readPart(p, `${where}.parts[${i}]`)),
  };
}

function parse(json: string): unknown {
  try {
    return JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new ElementListError(`element list: not valid JSON (${(e as Error).message})`);
  }
}

/** Throws ElementListError, with the place, for a list that is not read. A guid may stand in two models, not twice in one. */
export function readElementList(json: string, file: Elements): ModelElement[] {
  try {
    return readList(json, file);
  } catch (e) {
    throw refusal(e);
  }
}

function readList(json: string, file: Elements): ModelElement[] {
  const top = object(parse(json), 'the list');
  if (typeof top.spec_format !== 'string' || unknownMajor(top)) fail('spec_format', 'must be given as a text 1.x');
  const seen = new Set<string>();
  return array(top.elements, 'elements').map((v, i) => {
    const e = readElement(file, v, `elements[${i}]`);
    const key = JSON.stringify([e.model, e.guid]);
    if (seen.has(key)) fail(`elements[${i}].guid`, `(guid ${e.guid}${e.model ? `, model ${e.model}` : ''}) stands twice in one model`);
    seen.add(key);
    return e;
  });
}
