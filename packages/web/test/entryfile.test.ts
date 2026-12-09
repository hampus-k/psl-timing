import { describe, expect, it } from 'vitest';
import type { SlEntry } from '@psl/psl';
import { parseCsv } from '../src/lib/import.js';
import { readFileSync } from 'node:fs';
import { applyEntryFile, classFor, importEntryFile, matchEntries, rowsToTaEntries } from '../src/lib/entryfile.js';
import { readXls } from '../src/lib/xls.js';
import { fromEntries } from '../src/lib/alpine.js';
import { ssfResultXml } from '@psl/alpine';

const ok = { status: 'OK' as const, timeUs: 40e6 };
const sl = (id: string, firstName: string, lastName: string, club: string, className: string, extra: Partial<SlEntry> = {}): SlEntry =>
  ({ id, bib: Number(id.replace(/\D/g, '')), slBib: 1, firstName, lastName, club, className, run1: ok, run2: ok, psl: true, ...extra });

describe('Anmälningsfil från SSF TA', () => {
  it('läser kolumnerna även med titelrad överst', () => {
    const csv = 'Anmälningar PSL 2027\n\nPersonID;Efternamn;Förnamn;Klubbnamn;Klass;Clubid;Land;Kön;Född\n'
      + '3505098;Pettersson;Lovisa;IFK Sala;D 13-14;28385;SWE;K;2013-07-23\n;Ek;Anna;Mora SK;D 13-14;1;SWE;K;2013\n';
    const r = rowsToTaEntries(parseCsv(csv));
    expect(r.entries).toMatchObject([
      { firstName: 'Lovisa', lastName: 'Pettersson', club: 'IFK Sala', className: 'D 13-14', personId: '3505098', born: '2013-07-23' },
      { firstName: 'Anna', lastName: 'Ek', club: 'Mora SK', className: 'D 13-14', born: '2013' },
    ]);
  });

  it('hoppar över avanmälda i filen', () => {
    const r = rowsToTaEntries([['Förnamn', 'Efternamn', 'Förening', 'Klass', 'Status'], ['A', 'B', 'K', 'H', 'Anmäld'], ['C', 'D', 'K', 'H', 'Avanmäld']]);
    expect(r.entries.map(e => e.firstName)).toEqual(['A']);
    expect(r.warnings[0]).toMatch(/avanmälda/);
  });

  it('säger till när filen inte ser ut som en anmälningsfil', () => {
    expect(() => rowsToTaEntries([['x', 'y'], ['1', '2']])).toThrow(/namn/);
  });
});

describe('Matchning mot resultatlistan', () => {
  const list = [
    sl('f1-1', 'Wilma', 'Björk', 'Åre SLK', 'D 13-14'),
    sl('f1-2', 'Elsa', 'Berg', 'Östersunds SLK', 'D 13-14'),
    sl('f1-3', 'Erik', 'Lund', 'Mora SK', 'H 13-14'),
    sl('f1-4', 'Erik', 'Lund', 'Mora SK', 'H 15-16'),
    sl('f1-5', 'Per', 'Wik', 'Falu SLK', 'H 15-16', { personId: 'IID777' }),
    sl('f1-6', 'Sara', 'Lind', 'Mora SK', 'D 15-16'),
    sl('f1-7', 'Sara', 'Lind', 'Mora SK', 'D 15-16'),
    sl('f1-10', 'Sara', 'Lind', 'Hammarby', 'D 15-16'),
    sl('f1-8', 'Olle', 'Ek', 'Mora SK', 'H 13-14', { personId: 'IID888' }),
  ];
  const ta = rowsToTaEntries([
    ['Förnamn', 'Efternamn', 'Klubb', 'Klass', 'PersonID'],
    ['wilma', 'BJÖRK', 'åre slk', 'D13-14', 'IID1'], // skiftläge och mellanslag i klassen
    ['Erik', 'Lund', 'Mora SK', 'H15-16', 'IID2'], // klassen skiljer två med samma namn
    ['P', 'W', 'X', 'H 15-16', 'IID777'], // IdrottsID
    ['Elsa', 'Berg', 'Sundsvalls SLK', 'D 13-14', 'IID3'], // annan klubb → saknas
    ['Sara', 'Lind', 'Mora SK', 'D 15-16', 'IID4'], // två med samma namn, klass och klubb → varning
    ['Olle', 'Ek', 'Mora SK', 'H 13-14', 'IID9'], // har ID i resultatlistan men ett annat → ingen namnmatchning
    ['Nils', 'Ny', 'Sundsvalls SLK', 'H 13-14', 'IID5'], // saknas
  ]).entries;

  it('ID om resultatlistan har det, annars namn + klass + klubb', () => {
    const r = matchEntries(list, ta);
    expect(Object.fromEntries(r.matched.map(m => [m.ta.firstName, [m.entryId, m.by]]))).toEqual({
      wilma: ['f1-1', 'namn'], Erik: ['f1-4', 'namn'], P: ['f1-5', 'id'],
    });
    expect(r.ambiguous).toEqual([{ ta: ta[4], candidates: ['f1-6', 'f1-7'] }]);
    expect(r.missing.map(t => t.lastName)).toEqual(['Berg', 'Ek', 'Ny']);
    expect(r.notEntered).toEqual(['f1-2', 'f1-3', 'f1-6', 'f1-7', 'f1-10', 'f1-8']);
    const applied = applyEntryFile([...list, sl('m1', 'Hand', 'Lagd', 'K', 'H 13-14', { manual: true, psl: true })], r);
    expect(applied.filter(e => e.psl).map(e => e.id)).toEqual(['f1-1', 'f1-4', 'f1-5', 'm1']);
  });

  it('samma namn i annan klass matchar inte', () => {
    const t = rowsToTaEntries([['Förnamn', 'Efternamn', 'Klubb', 'Klass'], ['Wilma', 'Björk', 'Åre SLK', 'H 13-14']]).entries;
    expect(matchEntries(list, t).missing).toHaveLength(1);
  });

  it('admin väljer bland flera träffar', () => {
    const sara = ta[4]!;
    const r = matchEntries(list, ta, { [sara.key]: 'f1-7' });
    expect(r.matched.find(m => m.ta === sara)).toMatchObject({ entryId: 'f1-7', by: 'hand' });
    expect(r.ambiguous).toEqual([]);
  });

  it('väljer resultatlistans klassnamn för åkare som läggs till för hand', () => {
    expect(classFor(ta[0]!, ['D 13-14', 'H 13-14'])).toBe('D 13-14');
    expect(classFor(ta[6]!, ['D 13-14'])).toBe('H 13-14');
  });
});

describe('Zip från SSF TA (SSFEntry)', () => {
  it('packar upp och läser filen i zippen', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    const { importEntryFile } = await import('../src/lib/entryfile.js');
    const zip = zipSync({ 'SSFEntry/anmalningar.csv': strToU8('Förnamn;Efternamn;Klubb;Klass\nÅsa;Öberg;Åre SLK;D 15-16\n') });
    const r = await importEntryFile(new File([zip], 'SSFEntry.zip'));
    expect(r.entries).toMatchObject([{ firstName: 'Åsa', lastName: 'Öberg', club: 'Åre SLK', className: 'D 15-16' }]);
  });
});

describe('Riktiga formatet från SSF TA (.xls i zip)', () => {
  // Påhittade åkare, men samma kolumner och blad som filen från SSF TA (december 2026).
  const xls = () => readFileSync(new URL('./fixtures/ssf-ta-anmalningar.xls', import.meta.url));

  it('läser bladen och cellerna i .xls', () => {
    const sheets = readXls(xls());
    expect(sheets.map(s => s.sheet)).toEqual(['Anmälningar', 'Laganmälningar']);
    expect(sheets[0]!.data[0]!.slice(0, 7)).toEqual(['Klass', 'Disciplin', 'Anmälningsdatum', 'PersonID', 'FIS-kod', 'Efternamn', 'Förnamn']);
    expect(sheets[0]!.data[5]![11]).toBe(12.5);
  });

  it('tar bara parallellslalom, med IdrottsID', async () => {
    const { zipSync } = await import('fflate');
    const zip = zipSync({ 'SSFEntry_1_20261208.xls': new Uint8Array(xls()) });
    const r = await importEntryFile(new File([zip], 'SSFEntry_1_20261208.zip'));
    expect(r.entries.map(e => [e.firstName, e.lastName, e.club, e.className, e.personId])).toEqual([
      ['Wilma', 'Björk', 'Åre SLK', 'D 13-14', 'IID1000001'],
      ['Elsa', 'Berg', 'Östersunds SLK', 'D 13-14', 'IID-30'],
      ['Elias', 'Ås', 'Östersunds SLK', 'H 13-14', 'IID1000003'],
    ]);
    expect(r.warnings).toEqual(['1 anmälningar gäller andra discipliner än parallellslalom och räknas inte.']);
  });

  it('matchar på IdrottsID när resultatlistan har det', () => {
    const t = rowsToTaEntries([['PersonID', 'Förnamn', 'Efternamn', 'Klubb'], ['IID1000003', 'X', 'Y', 'Z']]).entries;
    const r = matchEntries([sl('f1-9', 'Elias', 'Ås', 'Östersunds SLK', 'H 13-14', { personId: 'IID1000003' })], t);
    expect(r.matched).toMatchObject([{ entryId: 'f1-9', by: 'id' }]);
  });
});

describe('tävlingens namn i anmälningsfilen', () => {
  const head = ['Klass', 'Disciplin', 'Efternamn', 'Förnamn', 'Klubb'];
  const row = ['D 11-12', 'Slalom', 'Ek', 'Ada', 'SSLK'];
  it('kolumnen Tävling', () => {
    expect(rowsToTaEntries([[...head, 'Tävling'], [...row, 'Södra Berget Cup SL']]).competitionName).toBe('Södra Berget Cup SL');
  });
  it('etikett ovanför rubrikerna', () => {
    expect(rowsToTaEntries([['Tävling:', 'Klubbslalom 2026'], [], head, row]).competitionName).toBe('Klubbslalom 2026');
    expect(rowsToTaEntries([['Tävlingsnamn: Klubbslalom 2026'], head, row]).competitionName).toBe('Klubbslalom 2026');
  });
  it('ensam rubrik ovanför rubrikerna', () => {
    expect(rowsToTaEntries([['Sundsvallsslalom U14'], head, row]).competitionName).toBe('Sundsvallsslalom U14');
  });
  it('inget namn', () => {
    expect(rowsToTaEntries([head, row]).competitionName).toBeUndefined();
  });
});

describe('SSF TA:s XML-anmälningsfil', () => {
  const xml = () => readFileSync(new URL('./fixtures/ssf-ta-anmalningar.xml', import.meta.url));
  it('läser tävlingen och åkarna', async () => {
    const r = await importEntryFile(new File([xml()], 'SSFEntry_3_20260209.xml'), { allDisciplines: true });
    expect(r).toMatchObject({ competitionName: 'Testcupen SG', raceDate: '2026-02-15', place: 'Södra Berget', organizer: 'Sundsvalls SLK' });
    expect(r.entries.map(e => [e.firstName, e.lastName, e.club, e.className, e.discipline, e.personId, e.born, e.gender])).toEqual([
      ['Åsa', 'Ek', 'Nolby Alpina SK', 'D 13-14', 'Super-G', 'IID1000001', '2013-06-11', 'L'],
      ['Bo', 'Al', 'Sundsvalls SLK', 'D 13-14', 'Super-G', 'IID1000002', '2012-01-02', 'L'],
      ['Cid', 'Rask', 'Härnösands AK', 'H 13-14', 'Super-G', 'IID1000003', '2013-03-04', 'M'],
    ]);
  });
  it('sparar SSF TA:s uppgifter om tävlingen, klassen och åkaren', async () => {
    const r = await importEntryFile(new File([xml()], 'a.xml'), { allDisciplines: true });
    expect(r.event).toEqual({
      version: '1.4.0', eventId: '1', eventName: 'Testcupen SL & SG', sector: 'AL', season: '2026', seasonCode: '2026',
      geographicalScope: 'Distrikt', eventType: 'Klubbtävling', place: 'Södra Berget', organizerId: '2', organizer: 'Sundsvalls SLK',
      raceId: '3', raceName: 'Testcupen SG', raceDate: '2026-02-15', fisListNo: '17',
    });
    expect(r.entries[0]!.taClass).toEqual({
      entryId: '10', classId: '359', fromAge: '13', toAge: '14', sex: 'L', disciplineId: '4', disciplineCode: 'SG',
      discipline: 'Super-G', raceCategoryCode: 'Ungdom', raceCategory: 'Ungdom', fValue: '1190', maxPoints: '270', adder: '0',
    });
    expect(r.entries[2]!.taClass?.entryId).toBe('11');
    expect(r.entries[0]!.ta).toEqual({
      sex: 'L', nation: 'SWE', organizationId: '8540', districtId: '542', district: 'Medelpads Skidförbund',
      createDate: '2025-12-25 21:01:54', modifyDate: '2025-12-25 21:01:54',
    });
    const { classes, racers } = fromEntries(r.entries);
    expect(classes.map(c => [c.name, c.ta?.classId, c.ta?.entryId])).toEqual([['D 13-14', '359', '10'], ['H 13-14', '360', '11']]);
    expect(racers[0]).toMatchObject({ id: 'IID1000001', personId: 'IID1000001', born: '2013-06-11', ta: { organizationId: '8540', nation: 'SWE' } });
  });

  it('PSL: TA-uppgifterna följer med till posten i resultatlistan', async () => {
    const r = await importEntryFile(new File([xml()], 'a.xml'), { allDisciplines: true });
    const list = [sl('1', 'Åsa', 'Ek', 'Nolby Alpina SK', 'D 13-14', { psl: false })];
    const out = applyEntryFile(list, matchEntries(list, r.entries));
    expect(out[0]).toMatchObject({ psl: true, personId: 'IID1000001', born: '2013-06-11', ta: { organizationId: '8540' }, taClass: { classId: '359' } });
  });

  it('från anmälningsfil till resultatfil för SSF TA', async () => {
    const r = await importEntryFile(new File([xml()], 'a.xml'), { allDisciplines: true });
    const { classes, racers } = fromEntries(r.entries);
    const setup = { name: 'x', discipline: 'SG' as const, runs: 1 as const, run2: 'reverse' as const, dnfRun2: true, firstBib: 1, gap: 0, classes, racers: racers.map((x, i) => ({ ...x, bib: i + 1 })), ...(r.event ? { ta: r.event } : {}) };
    const rides = setup.racers.map(x => ({ racerId: x.id, run: 1 as const, place: 'done' as const, status: 'OK' as const, startUs: 0, finishUs: 30_000_000 + x.bib * 1_000_000, splits: [], splitIds: [] }));
    const f = ssfResultXml(setup, rides);
    expect(f.fileName).toBe('SSFTA_3_2026-02-15.XML');
    expect(f.xml).toContain('<Result Id="10" Final="0">');
    expect(f.xml).toContain('<Result Id="11" Final="0">');
    expect(f.xml).toContain('<Competitor Id="IID1000001">');
    expect(f.xml).toContain('<Usedfislist>17</Usedfislist>');
    expect(f.xml).toContain('<Racepoints>38.39</Racepoints>'); // 1190 × (32/31 − 1)
  });

  it('läser XML i SSFEntry-zippen', async () => {
    const { zipSync } = await import('fflate');
    const zip = zipSync({ 'SSFEntry_3_20260209.xml': new Uint8Array(xml()) });
    const r = await importEntryFile(new File([zip], 'SSFEntry_3_20260209.zip'), { allDisciplines: true });
    expect(r.entries).toHaveLength(3);
    expect(r.competitionName).toBe('Testcupen SG');
  });
  it('annan XML avvisas', async () => {
    await expect(importEntryFile(new File(['<?xml version="1.0"?><x/>'], 'a.xml'))).rejects.toThrow(/SSF TA/);
  });
});
