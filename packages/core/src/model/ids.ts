// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The ids of what is new in an article (rule 13.4). A library gives a block `b<n>`, a measurement
// `m<n>`, a variant `v<n>`, an optional part `x<n>`, a choice `c<n>`, a fill `f<n>` and a property `p<n>`; an
// article with `project` gives a block `p<n>` and the others the letter of a library behind a `p` (`pm1`, `pv1`),
// which no library uses, so that a new edition of the base never has the id of something that a project added.
// They stay as they are when the article goes to a mother. `n` is one more than the highest number with those letters, in the article as it is and as it
// was before: no id is given again.

const LETTER = { measure: 'm', variant: 'v', optional: 'x', choice: 'c', fill: 'f', prop: 'p' } as const;
/** What has an id, blocks aside. */
export type IdKind = keyof typeof LETTER;

/** A measurement that a project added. */
const isProjectMeasure = (id: string): boolean => /^pm\d+$/.test(id);
/** A variant or optional part that a project added. */
export const isProjectPart = (id: string): boolean => /^p[vx]\d+$/.test(id);
/** A choice, fill, property or measurement that a project added. */
export const isProjectConstruct = (id: string): boolean => /^p[cfpm]\d+$/.test(id);

export class NewIds {
  private readonly blocks: Set<string>;
  private readonly highest = new Map<string, number>();
  /** `blocks`: the ids that blocks, quotes and rubrics have or had; `others`: those of measurements, parts and constructs. */
  constructor(readonly project: boolean, blocks: Iterable<string>, others: Iterable<string> = []) {
    this.blocks = new Set(blocks);
    const see = (id: string, re: RegExp): void => {
      const m = re.exec(id);
      // a number of more than nine digits does not count: above 2^53, n + 1 is n again
      if (m && Number(m[2]) < 1e9) this.highest.set(m[1]!, Math.max(this.highest.get(m[1]!) ?? 0, Number(m[2])));
    };
    for (const id of this.blocks) see(id, project ? /^(pm?)(\d+)$/ : /^([bm])(\d+)$/);
    // the property `p7` of a library is no block `p7`
    for (const id of others) see(id, project ? /^(p[mvxcfp])(\d+)$/ : /^([mvxcfp])(\d+)$/);
  }

  private next(prefix: string): string {
    const n = (this.highest.get(prefix) ?? 0) + 1;
    this.highest.set(prefix, n);
    return `${prefix}${n}`;
  }

  /** `measures`: the ids of the measurements in the block, which gets the id of one that the project added. */
  block(measures: readonly string[] = []): string {
    const own = this.project ? measures.find(isProjectMeasure) : undefined;
    const id = own && !this.blocks.has(own) ? own : this.next(this.project ? 'p' : 'b');
    this.blocks.add(id);
    return id;
  }

  of(kind: IdKind): string {
    return this.next(`${this.project ? 'p' : ''}${LETTER[kind]}`);
  }

  measure(): string {
    return this.of('measure');
  }
}
