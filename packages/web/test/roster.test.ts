import { describe, expect, it } from 'vitest';
import type { SlEntry } from '@psl/core';
import { classesInSeveralFiles, manualEntry, sharedNumbers } from '../src/lib/roster';

const e = (id: string, bib: number, source: string, className = 'D 11-12'): SlEntry => ({
  id, bib, slBib: bib, source, firstName: 'A', lastName: id, club: 'SK', className,
  run1: { status: 'OK', timeUs: 40e6 }, run2: { status: 'OK', timeUs: 41e6 }, psl: true,
});

describe('Anmälningslistan', () => {
  it('hittar startnummer som finns i flera filer', () => {
    expect(sharedNumbers([e('f1-3', 3, 'a'), e('f2-3', 3, 'b'), e('f2-4', 4, 'b')])).toEqual([3]);
  });

  it('varnar för klass som finns i flera filer', () => {
    expect(classesInSeveralFiles([e('1', 1, 'a'), e('2', 2, 'b'), e('3', 3, 'b', 'H')])).toEqual(['D 11-12']);
  });

  it('handinlagd åkare med och utan tider', () => {
    const m = manualEntry('m1', { firstName: ' Ida ', lastName: 'Ek', club: 'SK', className: 'D 11-12', run1: '41,20' });
    expect(m).toMatchObject({ firstName: 'Ida', bib: 0, manual: true, psl: true, run1: { status: 'OK', timeUs: 41_200_000 }, run2: { status: 'DNS' } });
  });
});
