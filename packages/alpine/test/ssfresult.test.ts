import { describe, expect, it } from 'vitest';
import { racePoints, ssfResultXml, ssfTime, type AlpineSetup, type Ride } from '@psl/alpine';

const S = 1_000_000;
// Tider och racepoäng från en riktig export från SSF Timing (D 13-14, SG, F = 1190). Påhittade namn.
const times: [string, number, number][] = [['a', 21.87, 13.57], ['b', 23.76, 13.54], ['c', 23.86, 13.59], ['d', 24.17, 13.50], ['e', 26.06, 13.59]];

const setup: AlpineSetup = {
  name: 'Testcupen', discipline: 'SG', runs: 2, run2: 'reverse', dnfRun2: true, firstBib: 1, gap: 0,
  ta: { raceId: '3', raceName: 'Testcupen SG', raceDate: '2026-02-15', season: '2026', fisListNo: '17' },
  classes: [
    { id: 'd', name: 'D 13-14', resultMode: 'ranked', unrankedSort: 'bib', ta: { entryId: '10', classId: '359', sex: 'L', discipline: 'Super-G', raceCategoryCode: 'Ungdom', fValue: '1190' } },
    { id: 'u8', name: 'Mix 0-8', resultMode: 'unranked', unrankedSort: 'bib', ta: { entryId: '11', classId: '471', sex: 'L', fValue: '1010' } },
    { id: 'tom', name: 'D 17-', resultMode: 'ranked', unrankedSort: 'bib', ta: { entryId: '12', classId: '363', sex: 'L', fValue: '1010' } },
    { id: 'x', name: 'Klubbklass', resultMode: 'ranked', unrankedSort: 'bib' },
  ],
  racers: [
    ...times.map(([id], i) => ({ id, bib: i + 1, firstName: 'F' + id, lastName: 'L' + id, club: 'Nolby Alpina SK', classId: 'd', personId: 'IID' + id, born: '2013-01-01', ta: { sex: 'L', nation: 'SWE', organizationId: '8540' } })),
    { id: 'f', bib: 6, firstName: 'Ff', lastName: 'Lf', club: 'SSLK', classId: 'd' },
    { id: 'g', bib: 7, firstName: 'Fg', lastName: 'Lg', club: 'SSLK', classId: 'd' },
    { id: 'u', bib: 8, firstName: 'Fu', lastName: 'Lu', club: 'SSLK', classId: 'u8' },
    { id: 'v', bib: 9, firstName: 'Fv', lastName: 'Lv', club: 'SSLK', classId: 'u8' },
    { id: 'w', bib: 10, firstName: 'Fw', lastName: 'Lw', club: 'SSLK', classId: 'd' },
    { id: 'k', bib: 11, firstName: 'Fk', lastName: 'Lk', club: 'SSLK', classId: 'x' },
  ],
};
const ride = (racerId: string, run: 1 | 2, sec: number | null, extra: Partial<Ride> = {}): Ride =>
  ({ racerId, run, place: 'done', status: sec === null ? 'DNF' : 'OK', ...(sec === null ? {} : { startUs: 0, finishUs: Math.round(sec * S) }), splits: [], splitIds: [], ...extra } as Ride);
const rides: Ride[] = [
  ...times.flatMap(([id, a, b]) => [ride(id, 1, a), ride(id, 2, b)]),
  ride('f', 1, null),
  ride('g', 1, 25), ride('g', 2, 14, { dsqReason: 'Port 12' }),
  ride('u', 1, 40), ride('u', 2, 41),
  ride('v', 1, 39), ride('v', 2, 40),
  ride('w', 1, null, { status: 'DNS' }),
  ride('k', 1, 30), ride('k', 2, 30),
];

describe('resultatfil för SSF TA', () => {
  it('tid och racepoäng som SSF Timing', () => {
    expect(ssfTime(21_870_000)).toBe('0:21.87');
    expect(ssfTime(65_049_999)).toBe('1:05.04');
    expect(racePoints(37.30 * S, 35.44 * S, 1190)).toBe('62.45');
    expect(racePoints(39.65 * S, 35.44 * S, 1190)).toBe('141.36');
    expect(racePoints(35.44 * S, 35.44 * S, 1190)).toBe('0.00');
    expect(racePoints(41.26 * S, 40.76 * S, 1190)).toBe('14.60'); // avrundat, inte trunkerat (SSF Timing)
    expect(racePoints(40.99 * S, 40.76 * S, 1190)).toBe('6.71');
  });

  it('bygger filen', () => {
    const f = ssfResultXml(setup, rides, { appVersion: '0.13.28' });
    expect(f.fileName).toBe('SSFTA_3_2026-02-15.XML');
    const x = f.xml;
    expect(x.startsWith('﻿<?xml version="1.0" encoding="utf-8"?>\r\n<SSFResults Version="1.0.8.0.1">')).toBe(true);
    expect(x).toContain('<Race Id="3" />');
    expect(x).toContain('<Result Id="10" Final="0">');
    expect(x).toContain('<EntryClass Id="359">D 13-14</EntryClass>');
    expect(x).toContain('<Raceheader Sector="AL" Sex="L">');
    expect(x).toContain('<Category>Ung</Category>');
    expect(x).toContain('<Day>15</Day>');
    expect(x).toContain('<Usedfislist>17</Usedfislist>');
    expect(x).toContain('<Fvalue>1190</Fvalue>');
    expect([...x.matchAll(/<Racepoints>([^<]*)</g)].map(m => m[1]).slice(0, 5)).toEqual(['0.00', '62.45', '67.49', '74.88', '141.36']);
    expect([...x.matchAll(/<Totaltime>([^<]*)</g)].map(m => m[1]).slice(0, 5)).toEqual(['0:35.44', '0:37.30', '0:37.45', '0:37.67', '0:39.65']);
    expect(x).toContain('<Competitor Id="IIDb">');
    expect(x).toContain('<Organization Id="8540">Nolby Alpina SK</Organization>');
    // Som i exemplet med DNF och DSQ från SSF Timing.
    expect(x).toMatch(/<AL_notranked Status="DNF">\s*<Run>1<\/Run>\s*<Bib>6<\/Bib>\s*<Competitor>[\s\S]*?<\/Competitor>\s*<AL_result>\s*<Time Run="1" Status="DNF">DNF<\/Time>\s*<\/AL_result>\s*<\/AL_notranked>/);
    expect(x).toMatch(/<AL_notranked Status="DSQ">\s*<Run>2<\/Run>\s*<Bib>7<\/Bib>\s*<Competitor>[\s\S]*?<\/Competitor>\s*<Gate>Port 12<\/Gate>\s*<AL_result>\s*<Time Run="1" Status="OK">0:25.00<\/Time>\s*<Time Run="2" Status="DSQ">DSQ<\/Time>\s*<\/AL_result>/);
    expect(x).not.toContain('<Reason');
    expect(x).not.toContain('Final="1"');
    expect(f.skipped).toEqual([{ cls: 'Klubbklass', reason: expect.stringMatching(/id/) }]);
  });

  it('som tredje exemplet: U8, tomma klasser, DNS, namnordning, Forrunner', () => {
    const x = ssfResultXml(setup, rides).xml;
    // Klasserna i namnordning, även den tomma.
    expect([...x.matchAll(/<EntryClass Id="\d+">([^<]*)</g)].map(m => m[1])).toEqual(['D 13-14', 'D 17-', 'Mix 0-8']);
    expect(x).toMatch(/<Runs>2<\/Runs>\s*<\/AL_raceinfo>\s*<AL_classified \/>\s*<AL_notclassified \/>/);
    // U8: Rank 0, "OK" i stället för tider, racepoäng mot den första i listan.
    expect(x).toMatch(/<Rank>0<\/Rank>\s*<Bib>8<\/Bib>[\s\S]*?<Time Run="1" Status="OK">OK<\/Time>\s*<Time Run="2" Status="OK">OK<\/Time>\s*<Totaltime>OK<\/Totaltime>\s*<Racepoints>0.00<\/Racepoints>\s*<Difference \/>/);
    expect(x).toMatch(/<Bib>9<\/Bib>[\s\S]*?<Racepoints>-24.94<\/Racepoints>/);
    expect(x).not.toContain('0:40.00');
    // DNS finns inte med.
    expect(x).not.toContain('<Bib>10</Bib>');
    expect(x.match(/<Forrunner Order="5">/g)).toHaveLength(3);
  });

  it('ett åk: tomt åk 2', () => {
    const one = { ...setup, runs: 1 as const };
    const x = ssfResultXml(one, rides.filter(r => r.run === 1)).xml;
    expect(x).toMatch(/<Time Run="1" Status="OK">0:21.87<\/Time>\s*<Time Run="2" Status="OK" \/>\s*<Totaltime>0:21.87<\/Totaltime>/);
    expect(x).toContain('<Runs>1</Runs>');
  });
});
