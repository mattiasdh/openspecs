// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// `_elements.yaml` as text to a model (design of ElementSpecs, section 4). Keys that the format does not name are passed over,
// and collected.
import { unknownMajor } from 'openspecs-core/meta';
import { setOwn } from 'openspecs-project/keys';
import { YamlReader } from 'openspecs-project/yaml';
import { ElementsError, type ElementsCode } from './errors.ts';
import { BUILT_IN, fold, KINDS, meansEmpty, RENOVATION, SIZES, spelled } from './values.ts';

/** Property to texts, any of which will do; '' stands for "has no value". */
export type Conditions = ReadonlyMap<string, readonly string[]>;

export interface Model { key: string; title: string }

export interface Property {
  title: Record<string, string>;
  /** The name of the property in each program: `archicad`, `ifc`, and any other key that holds a text. */
  programs: Record<string, string>;
  /** Each accepted value with its other spellings; null where every value is accepted. */
  values: ReadonlyMap<string, readonly string[]> | null;
  /** The texts that mean "no value". */
  empty: readonly string[];
  unit: string | null;
  /** `data_type`, the IFC type of the value, for an IDS. */
  dataType: string | null;
}

export interface Limit { exclude: Conditions; reason: Record<string, string> }

export interface Link {
  key: string;
  group: string | null;
  articles: readonly string[];
  elements: Conditions;
  /** Conditions on a layer of the build-up; null where the element is linked as a whole. */
  part: Conditions | null;
  split: readonly string[];
  /** Property to the id of a choice, fill or property in the article. */
  check: ReadonlyMap<string, string>;
  quantity: string | null;
  /** The article comes on top of the one that describes the element, and does not describe it. */
  supplement: boolean;
}

/** A key that the format does not name: where it stands, '' at the top, and the key of its link. */
export interface UnreadKey { where: string; key: string; link?: string }

export interface Elements {
  models: readonly Model[];
  properties: ReadonlyMap<string, Property>;
  limits: readonly Limit[];
  /** Conditions of every link that does not name the property itself. */
  defaults: Conditions;
  links: readonly Link[];
  withoutModel: readonly ({ article: string } | { code: string })[];
  /** Passed over, which may change the result: `parts` for `part` links the whole element. */
  unread: readonly UnreadKey[];
}

export const QUANTITIES = ['count', 'length', 'area', 'volume', 'perimeter', 'wall_area', 'tile_area'] as const;

/** The keys of a property that are not the name of it in a program. */
const PROPERTY_KEYS: readonly string[] = ['title', 'values', 'empty', 'unit', 'data_type'];

export const TOP_KEYS: readonly string[] = ['spec_format', 'models', 'properties', 'limits', 'defaults', 'links', 'without_model'];

/** The keys that are read in the entries of each list. A property may hold any other, for a program. */
const ENTRY_KEYS: readonly (readonly [string, readonly string[]])[] = [
  ['models', ['key', 'title']],
  ['limits', ['exclude', 'reason']],
  ['links', ['key', 'group', 'article', 'elements', 'part', 'split', 'check', 'quantity', 'supplement']],
  ['without_model', ['article', 'code']],
];

/** What a condition may name. */
type Declared = Pick<Elements, 'models' | 'properties'>;

const textAt = (r: YamlReader, n: unknown, where: string): string | null => (r.isNull(n) ? null : r.text(n, where));

/** The text of a key that must be there, and not empty. */
function needed(r: YamlReader, items: Map<string, unknown>, key: string, where: string): string {
  const text = textAt(r, items.get(key), `${where}.${key}`);
  if (!text) r.fail(`${where}.${key}`, 'must be given');
  return text;
}

const texts = (r: YamlReader, n: unknown, where: string): string[] => r.list(n, where).map((t, i) => r.text(t, `${where}[${i}]`));

/** One text, or a list of them; none for an empty value. */
const oneOrMore = (r: YamlReader, n: unknown, where: string): string[] => {
  const d = r.data(n);
  return Array.isArray(d) ? texts(r, n, where) : d === null ? [] : [r.text(n, where)];
};

function readModels(r: YamlReader, n: unknown): Model[] {
  const seen = new Set<string>();
  return r.list(n, 'models').map((m, i) => {
    const where = `models[${i}]`;
    const items = r.map(m, where);
    const key = needed(r, items, 'key', where);
    if (seen.has(key)) r.fail(`${where}.key`, `stands twice: ${key}`);
    seen.add(key);
    return { key, title: textAt(r, items.get('title'), `${where}.title`) ?? '' };
  });
}

function readValues(r: YamlReader, n: unknown, where: string): Property['values'] {
  const out = new Map<string, string[]>();
  /** The value of each spelling so far. */
  const seen = new Map<string, string>();
  for (const [value, others] of r.map(n, where)) {
    const spellings = texts(r, others, `${where}.${value}`);
    for (const s of [value, ...spellings]) {
      const first = seen.get(fold(s));
      if (first !== undefined && first !== value) r.fail(where, `has the spelling '${s}' under two values: ${first} and ${value}`);
      seen.set(fold(s), value);
    }
    out.set(value, spellings);
  }
  return out.size ? out : null;
}

function readProperty(r: YamlReader, n: unknown, where: string): Property {
  const items = r.map(n, where);
  const programs: Record<string, string> = {};
  for (const [key, v] of items) {
    if (PROPERTY_KEYS.includes(key)) continue;
    const d = r.data(v);
    // a key of a program that the format does not name may hold anything
    if (d !== null && (typeof d !== 'object' || key === 'archicad' || key === 'ifc')) setOwn(programs, key, r.text(v, `${where}.${key}`));
  }
  const dataType = textAt(r, items.get('data_type'), `${where}.data_type`);
  if (dataType !== null && !/^IFC[A-Z]+$/.test(dataType)) r.fail(`${where}.data_type`, `must be an IFC type in capitals, as IFCLABEL (found ${dataType})`);
  return {
    title: r.texts(items.get('title'), `${where}.title`),
    programs,
    values: readValues(r, items.get('values'), `${where}.values`),
    empty: texts(r, items.get('empty'), `${where}.empty`),
    unit: textAt(r, items.get('unit'), `${where}.unit`),
    dataType,
  };
}

function readProperties(r: YamlReader, n: unknown): Map<string, Property> {
  return new Map([...r.map(n, 'properties')].map(([name, p]) => {
    if (BUILT_IN.includes(name)) r.fail(`properties.${name}`, 'is built in and cannot be declared');
    return [name, readProperty(r, p, `properties.${name}`)];
  }));
}

/** A property that a rule names: built in or declared. `material` belongs to a layer, so only `part` names it. */
function knownProperty(r: YamlReader, file: Declared, name: string, where: string): void {
  if (name === 'material') r.fail(where, "names 'material', which only 'part' can name");
  if (!BUILT_IN.includes(name) && !file.properties.has(name)) r.fail(where, `names '${name}', which is not a property`);
}

/** Refuses a text without `*` that could never match. */
function couldMatch(r: YamlReader, file: Declared, property: string, text: string, where: string): void {
  if (text.includes('*')) return;
  const never = (list: string): never => r.fail(where, `is '${text}', which is not ${list}`);
  // a size is compared as the number in mm that it is, rounded to 0.1
  if (text !== '' && SIZES.includes(property) && String(Math.round(Number(fold(text)) * 10) / 10) !== fold(text)) never('a size as the model has it: mm without unit, as 930');
  if (property === 'renovation' && !RENOVATION.includes(fold(text))) never("new, existing, demolish or ''");
  if (property === 'kind' && !(KINDS as readonly string[]).includes(fold(text))) never(`a kind (${KINDS.join(', ')})`);
  if (property === 'model' && text !== '' && !file.models.some((m) => fold(m.key) === fold(text))) never("a key of 'models'");
  const p = file.properties.get(property);
  if (text !== '' && !meansEmpty(p, text) && !spelled(p, text).known) never(`a value of ${property}`);
}

/** The conditions of `exclude`, `defaults`, `elements` and `part`. */
function readConditions(r: YamlReader, file: Declared, n: unknown, where: string, inPart = false): Conditions {
  return new Map([...r.map(n, where)].map(([property, v]) => {
    const at = `${where}.${property}`;
    if (!inPart) knownProperty(r, file, property, at);
    else if (property !== 'material') r.fail(at, "cannot be named: 'part' takes 'material' only");
    const wanted = oneOrMore(r, v, at);
    if (!wanted.length) r.fail(at, "needs a text; '' stands for no value");
    for (const text of wanted) couldMatch(r, file, property, text, at);
    return [property, wanted];
  }));
}

/** As `readConditions`, for a rule that would take everything without one. */
function someConditions(r: YamlReader, file: Declared, n: unknown, where: string, inPart = false): Conditions {
  const out = readConditions(r, file, n, where, inPart);
  if (!out.size) r.fail(where, 'needs at least one condition');
  return out;
}

function readLimits(r: YamlReader, file: Declared, n: unknown): Limit[] {
  return r.list(n, 'limits').map((l, i) => {
    const items = r.map(l, `limits[${i}]`);
    return {
      exclude: someConditions(r, file, items.get('exclude'), `limits[${i}].exclude`),
      reason: r.texts(items.get('reason'), `limits[${i}].reason`),
    };
  });
}

function readLink(r: YamlReader, file: Declared, n: unknown, where: string): Link {
  const items = r.map(n, where);
  const key = needed(r, items, 'key', where);
  const articles = oneOrMore(r, items.get('article'), `${where}.article`);
  if (!articles.length || articles.includes('')) r.fail(`${where}.article`, 'must name an article');
  const split = texts(r, items.get('split'), `${where}.split`);
  split.forEach((name, i) => knownProperty(r, file, name, `${where}.split[${i}]`));
  const pairs = r.map(items.get('check'), `${where}.check`);
  if (pairs.size && articles.length > 1) r.fail(`${where}.check`, 'needs a link with one article');
  const check = new Map([...pairs.keys()].map((name) => {
    knownProperty(r, file, name, `${where}.check.${name}`);
    return [name, needed(r, pairs, name, `${where}.check`)];
  }));
  const quantity = textAt(r, items.get('quantity'), `${where}.quantity`);
  if (quantity !== null && !(QUANTITIES as readonly string[]).includes(quantity)) r.fail(`${where}.quantity`, `must be one of ${QUANTITIES.join(', ')}`);
  // `supplement:` with nothing after it is refused: taken as `false`, it would keep an element from being left over
  const supplement = items.has('supplement') ? r.text(items.get('supplement'), `${where}.supplement`) : 'false';
  if (supplement !== 'true' && supplement !== 'false') r.fail(`${where}.supplement`, `must be true or false (found ${supplement})`);
  return {
    key,
    group: textAt(r, items.get('group'), `${where}.group`) || null,
    articles,
    elements: someConditions(r, file, items.get('elements'), `${where}.elements`),
    // `part:` with nothing after it is a condition left out, not an element as a whole
    part: items.has('part') ? someConditions(r, file, items.get('part'), `${where}.part`, true) : null,
    split,
    check,
    quantity,
    supplement: supplement === 'true',
  };
}

function readLinks(r: YamlReader, file: Declared, n: unknown): Link[] {
  const seen = new Set<string>();
  /** Whether the first link of each group is a supplement. */
  const groups = new Map<string, boolean>();
  return r.list(n, 'links').map((l, i) => {
    const link = readLink(r, file, l, `links[${i}]`);
    if (seen.has(link.key)) r.fail(`links[${i}].key`, `stands twice: ${link.key}`);
    seen.add(link.key);
    if (link.group !== null) {
      // a supplement that takes an element in a group would keep its main article away in silence
      if ((groups.get(link.group) ?? link.supplement) !== link.supplement) r.fail(`links[${i}].group`, 'holds supplements and other links');
      groups.set(link.group, link.supplement);
    }
    return link;
  });
}

function readWithoutModel(r: YamlReader, n: unknown): Elements['withoutModel'] {
  return r.list(n, 'without_model').map((entry, i) => {
    const where = `without_model[${i}]`;
    const items = r.map(entry, where);
    const article = textAt(r, items.get('article'), `${where}.article`);
    const code = textAt(r, items.get('code'), `${where}.code`);
    if (article && !code) return { article };
    if (code && !article) return { code };
    return r.fail(where, "needs an 'article' or a 'code', one of the two");
  });
}

/** The keys that are passed over, of a file that is read. */
function unreadKeys(r: YamlReader, top: Map<string, unknown>): UnreadKey[] {
  const of = (items: Map<string, unknown>, known: readonly string[], where: string, link?: string): UnreadKey[] =>
    [...items.keys()].filter((key) => !known.includes(key)).map((key) => ({ where, key, ...(link !== undefined && { link }) }));
  const entries = ENTRY_KEYS.flatMap(([name, known]) => r.list(top.get(name), name).flatMap((entry, i) => {
    const items = r.map(entry, name);
    return of(items, known, `${name}[${i}]`, name === 'links' ? r.text(items.get('key'), name) : undefined);
  }));
  return [...of(top, TOP_KEYS, ''), ...entries];
}

/** The error of a refused file, with the line and the key of the link behind the place, as far as they can be told. */
function refusal(r: YamlReader | null, code: ElementsCode, where: string, what: string): ElementsError {
  // without a reader, the text is no YAML, and the place is its line
  const line = r ? r.find(where).line : Number(/^line (\d+)$/.exec(where)?.[1]) || null;
  const link = /^links\[\d+\]/.exec(where)?.[0];
  const found = r && link ? r.find(`${link}.key`) : null;
  const key = found && !found.rest ? r!.data(found.node) : null;
  const named = typeof key === 'string' || typeof key === 'number' ? String(key) : '';
  return new ElementsError(code, where, what, line, named ? where.replace(link!, `${link} (${named})`) : where);
}

/** Throws ElementsError, with the code and the place, for a file that is not read. */
export function parseElements(text: string): Elements {
  let reader: YamlReader | null = null;
  const refuse = (code: ElementsCode, where: string, what: string): never => {
    throw refusal(reader, code, where, what);
  };
  const r = new YamlReader(text.replace(/^\uFEFF/, ''), (where, what) => refuse('E-ELEM', where, what));
  reader = r;
  const top = r.isNull(r.root) ? new Map<string, unknown>() : r.map(r.root, '');
  // before anything else: a file of another version may hold what this one would refuse
  if (r.isNull(top.get('spec_format'))) refuse('E-ELEM-FORMAT', '', "has no 'spec_format'");
  const specFormat = r.text(top.get('spec_format'), 'spec_format');
  if (unknownMajor({ spec_format: specFormat })) refuse('E-ELEM-FORMAT', 'spec_format', `'${specFormat}' is not read, only 1.x`);
  const file = { models: readModels(r, top.get('models')), properties: readProperties(r, top.get('properties')) };
  return {
    ...file,
    limits: readLimits(r, file, top.get('limits')),
    defaults: readConditions(r, file, top.get('defaults'), 'defaults'),
    links: readLinks(r, file, top.get('links')),
    withoutModel: readWithoutModel(r, top.get('without_model')),
    // last: only a file that is read is looked through
    unread: unreadKeys(r, top),
  };
}
