// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
// Rubric list and helpers (src/rubrics.ts).
import { describe, expect, it } from 'vitest';
import { DEFAULT_RUBRICS, RUBRICS, projectKey } from '../src/rubrics.ts';

describe('office tables and helpers', () => {
  it('rubric list in the agreed order, help is not printed', () => {
    expect(RUBRICS.map((r) => r.key)).toEqual([
      'scope', 'scope.remarks', 'location', 'materials', 'materials.general', 'materials.finish', 'materials.extra',
      'materials.performance', 'execution', 'execution.general', 'execution.extra', 'execution.samples', 'controls',
      'maintenance', 'environment', 'references', 'references.materials', 'references.execution', 'special',
      'special.misc', 'measure', 'help',
    ]);
    expect(RUBRICS.find((r) => r.key === 'help')?.print).toBe(false);
    expect(RUBRICS.find((r) => r.key === 'materials.finish')?.parent).toBe('materials');
    expect(DEFAULT_RUBRICS).toEqual(['scope', 'materials', 'execution', 'measure']);
  });
  it('project rubric keys are x-<slug>', () => {
    expect(projectKey('Phasage', [])).toBe('x-phasage');
    expect(projectKey('Échafaudages & accès', [])).toBe('x-echafaudages-acces');
    expect(projectKey('Phasage', ['x-phasage'])).toBe('x-phasage-2');
  });
});
