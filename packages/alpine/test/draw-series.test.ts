import { describe, expect, it } from 'vitest';
import { bibSource, drawBibs, type AlpineSetup } from '@psl/alpine';
import { parseBibSeries, OPEN_BIB_END } from '@psl/core';

const setup = (bibSeries: string | undefined, gap = 0): AlpineSetup => ({
  name: 'T', discipline: 'SL', runs: 1, run2: 'reverse', dnfRun2: true, firstBib: 1, gap, ...(bibSeries === undefined ? {} : { bibSeries }),
  classes: [{ id: 'a', name: 'D 9-10', resultMode: 'ranked', unrankedSort: 'bib' }, { id: 'b', name: 'H 9-10', resultMode: 'ranked', unrankedSort: 'bib' }],
  racers: [
    ...[1, 2, 3].map(i => ({ id: 'a' + i, bib: 0, firstName: 'F', lastName: 'L' + i, club: 'K', classId: 'a' })),
    ...[1, 2, 3].map(i => ({ id: 'b' + i, bib: 0, firstName: 'F', lastName: 'L' + i, club: 'K', classId: 'b' })),
  ],
});

describe('nummerlappsserier i alpint', () => {
  it('öppen serie "201-"', () => {
    expect(parseBibSeries('1-99, 105-150, 201-')).toEqual({ ranges: [[1, 99], [105, 150], [201, OPEN_BIB_END]] });
  });

  it('tar numren ur serierna och hoppar mellan dem', () => {
    const next = bibSource({ firstBib: 1, bibSeries: '1-2, 105-106, 201-' });
    expect(Array.from({ length: 6 }, next)).toEqual([1, 2, 105, 106, 201, 202]);
  });

  it('lottar med serier och vakanta nummer', () => {
    const bibs = drawBibs(setup('1-4, 10-', 1), 7).map(r => [r.classId, r.bib] as const);
    expect(bibs.filter(([c]) => c === 'a').map(([, b]) => b).sort((x, y) => x - y)).toEqual([1, 2, 3]);
    expect(bibs.filter(([c]) => c === 'b').map(([, b]) => b).sort((x, y) => x - y)).toEqual([10, 11, 12]);
  });

  it('utan serier som förut: från första nummer', () => {
    expect(drawBibs({ ...setup(undefined, 2), firstBib: 5 }, 1).map(r => r.bib).sort((x, y) => x - y)).toEqual([5, 6, 7, 10, 11, 12]);
  });

  it('serierna tar slut: fortsätter efter sista', () => {
    const next = bibSource({ firstBib: 1, bibSeries: '1-2' });
    expect(Array.from({ length: 4 }, next)).toEqual([1, 2, 3, 4]);
  });
});

describe('klassens första nummer och plats i serien', () => {
  const bibsOf = (s: AlpineSetup, cls: string) => drawBibs(s, 3).filter(r => r.classId === cls).map(r => r.bib).sort((x, y) => x - y);

  it('klass som inte får plats fortsätter på nästa serie (Hampus 2026-12-10)', () => {
    const s = setup('1-4, 105-150, 201-');
    expect(bibsOf(s, 'a')).toEqual([1, 2, 3]);
    expect(bibsOf(s, 'b')).toEqual([4, 105, 106]);
  });

  it('en för liten första serie används ändå', () => {
    const s = setup('2-3, 23-50', 1);
    expect(bibsOf(s, 'a')).toEqual([2, 3, 23]);
    expect(bibsOf(s, 'b')).toEqual([25, 26, 27]); // 24 vakant
  });

  it('sista (öppna) serien fylls på', () => {
    const s = setup('1-4, 10-');
    expect(bibsOf(s, 'b')).toEqual([4, 10, 11]);
  });

  it('eget första nummer', () => {
    const s = setup('1-99, 201-');
    s.classes[0]!.firstBib = 50;
    expect(bibsOf(s, 'a')).toEqual([50, 51, 52]);
    expect(bibsOf(s, 'b')).toEqual([53, 54, 55]); // fortsätter efter
  });

  it('eget första nummer på en senare klass reserverar numren', () => {
    const s = setup('1-');
    s.classes[1]!.firstBib = 2;
    expect(bibsOf(s, 'b')).toEqual([2, 3, 4]);
    expect(bibsOf(s, 'a')).toEqual([1, 5, 6]);
  });

  it('eget första nummer utanför serierna räknas rakt uppåt', () => {
    const s = setup('1-2, 10-');
    s.classes[0]!.firstBib = 300;
    expect(bibsOf(s, 'a')).toEqual([300, 301, 302]);
  });
});
