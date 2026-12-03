import { describe, expect, it } from 'vitest';
import { parseBibSeries, type SlEntry } from '@psl/core';
import { assignBibs, classesInSeveralFiles, manualEntry, mergeEntries } from '../src/lib/roster';

const e = (id: string, bib: number, source: string, className = 'D 11-12'): SlEntry => ({
  id, bib, slBib: bib, source, firstName: 'A', lastName: id, club: 'SK', className,
  run1: { status: 'OK', timeUs: 40e6 }, run2: { status: 'OK', timeUs: 41e6 }, psl: true,
});

describe('Anmälningslistan', () => {
  it('ger krockande startnummer från en andra fil nästa lediga nummer i serien', () => {
    const s = parseBibSeries('2-5, 121-130');
    const a = [e('f1-2', 2, 'a.xlsx'), e('f1-3', 3, 'a.xlsx')];
    const b = [e('f2-3', 3, 'b.xlsx', 'H 11-12'), e('f2-9', 9, 'b.xlsx', 'H 11-12')];
    const r = mergeEntries(a, b, s);
    expect(r.entries.map(x => [x.id, x.bib, x.slBib])).toEqual([['f1-2', 2, 2], ['f1-3', 3, 3], ['f2-3', 4, 3], ['f2-9', 9, 9]]);
    expect(r.renumbered).toEqual([{ name: 'A f2-3', source: 'b.xlsx', from: 3, to: 4 }]);
  });

  it('varnar för klass som finns i flera filer', () => {
    expect(classesInSeveralFiles([e('1', 1, 'a'), e('2', 2, 'b'), e('3', 3, 'b', 'H')])).toEqual(['D 11-12']);
  });

  it('handinlagd åkare med och utan tider', () => {
    const m = manualEntry('m1', { firstName: ' Ida ', lastName: 'Ek', club: 'SK', className: 'D 11-12', bib: 121, run1: '41,20' });
    expect(m).toMatchObject({ firstName: 'Ida', manual: true, psl: true, run1: { status: 'OK', timeUs: 41_200_000 }, run2: { status: 'DNS' } });
  });

  it('numrerar om i given ordning ur serierna', () => {
    const list = [e('a', 50, 'x'), e('b', 7, 'x'), e('c', 3, 'x')];
    const r = assignBibs(list, ['b', 'a'], parseBibSeries('121-122'));
    expect(r.entries.map(x => x.bib)).toEqual([122, 121, 3]);
    expect(r.missing).toBe(0);
    expect(assignBibs(list, ['a', 'b', 'c'], parseBibSeries('1-2')).missing).toBe(1);
  });
});
