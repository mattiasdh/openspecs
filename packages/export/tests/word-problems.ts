// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What makes Word refuse a file or call it damaged, as far as it can be read from its parts. No
// schema check: only what an export writes or moves.
import { posix } from 'node:path';
import { strFromU8 } from 'fflate';
import { attribute, descendants, parseXml, type Element } from '../src/template/xml.ts';

const names = (s: string): string[] => s.trim().split(/\s+/).map((n) => `w:${n}`);
/** The order of the children, by the schema of WordprocessingML (transitional). */
const ORDER: Record<string, string[]> = {
  'w:pPr': names(`pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku
    wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap
    jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange`),
  'w:rPr': names(`ins del moveFrom moveTo rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish
    webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath rPrChange`),
  'w:tblPr': names(`tblStyle tblpPr tblOverlap bidiVisual tblStyleRowBandSize tblStyleColBandSize tblW jc tblCellSpacing tblInd tblBorders shd tblLayout
    tblCellMar tblLook tblCaption tblDescription tblPrChange`),
  'w:tcPr': names(`cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar textDirection tcFitText vAlign hideMark headers cellIns cellDel cellMerge
    tcPrChange`),
  'w:sectPr': names(`headerReference footerReference footnotePr endnotePr type pgSz pgMar paperSrc pgBorders lnNumType pgNumType cols formProt vAlign
    noEndnote titlePg textDirection bidi rtlGutter docGrid printerSettings sectPrChange`),
};
/** Header and footer references stand in any order. */
const rank = (parent: string, name: string): number => ORDER[parent]!.indexOf(name === 'w:footerReference' ? 'w:headerReference' : name);

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const repeated = (values: (string | undefined)[]): string[] => [...new Set(values.filter((v, i) => values.indexOf(v) !== i))].map(String);

function fieldProblems(root: Element): string[] {
  const open: string[] = [];
  for (const c of descendants(root, 'w:fldChar')) {
    const type = attribute(c, 'w:fldCharType')!;
    if (type === 'begin') open.push(type);
    else if (open.at(-1) !== 'begin' && !(type === 'end' && open.length)) return [`field: ${type} without its begin`];
    else if (type === 'end') open.pop();
    else open[open.length - 1] = type;
  }
  return open.length ? ['field left open'] : [];
}

function bookmarkProblems(root: Element): string[] {
  const starts = descendants(root, 'w:bookmarkStart');
  const ends = descendants(root, 'w:bookmarkEnd');
  const id = (e: Element) => attribute(e, 'w:id');
  return [
    ...repeated(starts.map(id)).map((x) => `bookmark id ${x} twice`),
    ...repeated(ends.map(id)).map((x) => `bookmark end ${x} twice`),
    ...repeated(starts.map((s) => attribute(s, 'w:name'))).map((x) => `bookmark name ${x} twice`),
    ...starts.filter((s) => !ends.some((e) => id(e) === id(s) && e.start > s.start)).map((s) => `bookmark ${id(s)} has no end`),
    ...ends.filter((e) => !starts.some((s) => id(e) === id(s))).map((e) => `bookmark end ${id(e)} has no start`),
  ];
}

function orderProblems(root: Element): string[] {
  return Object.keys(ORDER).flatMap((name) => descendants(root, name).flatMap((el) => {
    // extensions (w14:…) are outside the schema
    const ranks = el.children.filter((c) => c.name.startsWith('w:')).map((c) => rank(name, c.name));
    return ranks.some((r, i) => r < 0 || (i > 0 && r < ranks[i - 1]!)) ? [`${name}: ${el.children.map((c) => c.name).join(' ')}`] : [];
  }));
}

/** Where a part's relationships stand. */
const relationshipsOf = (part: string): string => posix.join(posix.dirname(part), '_rels', `${posix.basename(part)}.rels`);

function relationshipProblems(zip: Record<string, Uint8Array>, path: string, xml: string, root: Element): string[] {
  const prefix = [...xml.matchAll(/xmlns:([\w.-]+)="([^"]*)"/g)].find((m) => m[2] === REL)?.[1];
  const rels = zip[relationshipsOf(path)];
  const list = rels ? descendants(parseXml(strFromU8(rels)), 'Relationship') : [];
  const ids = list.map((r) => attribute(r, 'Id'));
  const used = prefix ? [...xml.matchAll(new RegExp(` ${prefix}:\\w+="([^"]*)"`, 'g'))].map((m) => m[1]!) : [];
  const target = (r: Element): string => attribute(r, 'Target')!;
  return [
    ...repeated(ids).map((id) => `relationship ${id} twice`),
    ...used.filter((id) => !ids.includes(id)).map((id) => `relationship ${id} missing`),
    ...list.filter((r) => attribute(r, 'TargetMode') !== 'External' && !zip[posix.join('/', posix.dirname(path), target(r)).slice(1)]).map((r) => `no part ${target(r)}`),
    ...list.filter((r) => attribute(r, 'TargetMode') === 'External' && (!URL.canParse(target(r)) || /%(?![\da-f]{2})/i.test(target(r)))).map((r) => `address ${target(r)}`),
    ...descendants(root, 'w:tc').filter((c) => c.children.filter((x) => !x.name.startsWith('w:bookmark')).at(-1)?.name !== 'w:p').map(() => 'a cell does not end in a paragraph'),
  ];
}

/** What is wrong with the unzipped Word file, each with the part it is in; [] when nothing is. */
export function wordProblems(zip: Record<string, Uint8Array>): string[] {
  const types = parseXml(strFromU8(zip['[Content_Types].xml']!));
  const extensions = new Set(descendants(types, 'Default').map((d) => attribute(d, 'Extension')!.toLowerCase()));
  const overrides = descendants(types, 'Override').map((o) => attribute(o, 'PartName')!.slice(1));
  const problems = [
    ...repeated(overrides).map((p) => `${p}: content type twice`),
    ...overrides.filter((p) => !zip[p]).map((p) => `${p}: content type without a part`),
  ];
  const drawings: (string | undefined)[] = [];
  for (const [path, bytes] of Object.entries(zip)) {
    if (path === '[Content_Types].xml' || path.endsWith('/')) continue;
    if (!overrides.includes(path) && !extensions.has(path.split('.').at(-1)!.toLowerCase())) problems.push(`${path}: no content type`);
    if (!path.endsWith('.xml')) continue;
    const xml = strFromU8(bytes);
    const root = parseXml(xml);
    if (path === 'word/document.xml') drawings.push(...descendants(root, 'wp:docPr').map((d) => attribute(d, 'id')));
    problems.push(...[...fieldProblems(root), ...bookmarkProblems(root), ...orderProblems(root), ...relationshipProblems(zip, path, xml, root)].map((p) => `${path}: ${p}`));
  }
  return [...problems, ...repeated(drawings).map((id) => `docPr ${id} twice`)];
}
