import { describe, expect, it } from 'vitest';
import type { SlEntry } from '@psl/core';
import { parseCsv } from '../src/lib/import.js';
import { readFileSync } from 'node:fs';
import { applyEntryFile, classFor, importEntryFile, matchEntries, rowsToTaEntries, xmlToRows } from '../src/lib/entryfile.js';
import { readXls } from '../src/lib/xls.js';

const ok = { status: 'OK' as const, timeUs: 40e6 };
const sl = (id: string, firstName: string, lastName: string, club: string, className: string, extra: Partial<SlEntry> = {}): SlEntry =>
  ({ id, bib: Number(id.replace(/\D/g, '')), slBib: 1, firstName, lastName, club, className, run1: ok, run2: ok, psl: true, ...extra });

describe('Anmälningsfil från SSF TA', () => {
  it('läser kolumnerna från SSF Timing-manualen, även med titelrad överst', () => {
    const csv = 'Anmälningar PSL 2027\n\nFiscode;Efternamn;Förnamn;Klubbnamn;Klass;Clubid;Land;Kön;Född\n'
      + '3505098;Pettersson;Lovisa;IFK Sala;D 13-14;28385;SWE;K;2013-07-23\n;Ek;Anna;Mora SK;D 13-14;1;SWE;K;2013\n';
    const r = rowsToTaEntries(parseCsv(csv));
    expect(r.entries).toMatchObject([
      { firstName: 'Lovisa', lastName: 'Pettersson', club: 'IFK Sala', className: 'D 13-14', ids: ['3505098'], born: '2013-07-23' },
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

  it('läser XML med underelement och attribut', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <Entries><Competition name="PSL"/>
        <Entry><Person id="3505098"><Name><Given>Lovisa</Given><Family>Pettersson</Family></Name></Person>
          <Club><Name>IFK Sala</Name></Club><Class><Name>D 13-14</Name></Class></Entry>
        <Competitor FirstName="Anna" LastName="Ek" Club="Mora SK &amp; co" Class="D 13-14"/>
      </Entries>`;
    const r = rowsToTaEntries(xmlToRows(xml));
    expect(r.entries.map(e => [e.firstName, e.lastName, e.club, e.className, e.ids?.[0]])).toEqual([
      ['Lovisa', 'Pettersson', 'IFK Sala', 'D 13-14', '3505098'], ['Anna', 'Ek', 'Mora SK & co', 'D 13-14', undefined],
    ]);
  });
});

describe('Matchning mot resultatlistan', () => {
  const list = [
    sl('f1-1', 'Wilma', 'Björk', 'Åre SLK', 'D 13-14'),
    sl('f1-2', 'Elsa', 'Berg', 'Östersunds SLK', 'D 13-14'),
    sl('f1-3', 'Erik', 'Lund', 'Mora SK', 'H 13-14'),
    sl('f1-4', 'Erik', 'Lund', 'Mora SK', 'H 15-16'),
    sl('f1-5', 'Per', 'Wik', 'Falu SLK', 'H 15-16', { personId: '777' }),
    sl('f1-6', 'Anna-Karin', 'Holm', 'IFK Mora', 'D 15-16'),
    sl('f1-7', 'Sara', 'Lind', 'Hammarby', 'D 15-16'),
  ];
  const ta = rowsToTaEntries([
    ['Förnamn', 'Efternamn', 'Klubb', 'Klass', 'FIS-kod'],
    ['wilma', 'BJORK', 'Are SLK', 'D13-14', ''], // skiftläge och accenter
    ['Erik', 'Lund', 'Mora SK', 'H15-16', ''], // klassen skiljer två med samma namn
    ['P', 'W', 'X', 'H 15-16', '777'], // ID
    ['Elsa', 'Berg', 'Sundsvalls SLK', 'D 13-14', ''], // annan klubb → osäker
    ['Anna', 'Holm', 'IFK Mora', 'D 15-16', ''], // förnamn börjar likadant → osäker
    ['Nils', 'Ny', 'Sundsvalls SLK', 'H 13-14', ''], // saknas
  ]).entries;

  it('parar ihop och flaggar det som ska granskas', () => {
    const r = matchEntries(list, ta);
    const by = Object.fromEntries(r.matched.map(m => [m.ta.firstName, [m.entryId, m.sure]]));
    expect(by).toEqual({ wilma: ['f1-1', true], Erik: ['f1-4', true], P: ['f1-5', true], Elsa: ['f1-2', false], Anna: ['f1-6', false] });
    expect(r.missing.map(t => t.lastName)).toEqual(['Ny']);
    expect(r.notEntered.sort()).toEqual(['f1-3', 'f1-7']);
    const applied = applyEntryFile([...list, sl('m1', 'Hand', 'Lagd', 'K', 'H 13-14', { manual: true, psl: true })], r);
    expect(applied.filter(e => e.psl).map(e => e.id)).toEqual(['f1-1', 'f1-2', 'f1-4', 'f1-5', 'f1-6', 'm1']);
  });

  it('flera med samma namn och klubb utan klass att skilja på → admin väljer', () => {
    const t = rowsToTaEntries([['Förnamn', 'Efternamn', 'Klubb'], ['Erik', 'Lund', 'Mora SK']]).entries;
    const r = matchEntries(list, t);
    expect(r.ambiguous[0]!.candidates).toEqual(['f1-3', 'f1-4']);
    const r2 = matchEntries(list, t, { [t[0]!.key]: 'f1-3' });
    expect(r2.matched[0]!.entryId).toBe('f1-3');
  });

  it('"inte samma åkare" gör den anmälda omatchad', () => {
    const elsa = ta.find(t => t.firstName === 'Elsa')!;
    const r = matchEntries(list, ta, { [elsa.key]: null });
    expect(r.missing.map(t => t.firstName)).toContain('Elsa');
    expect(r.notEntered).toContain('f1-2');
  });

  it('väljer resultatlistans klassnamn för åkare som läggs till för hand', () => {
    expect(classFor(ta[0]!, ['D 13-14', 'H 13-14'])).toBe('D 13-14');
    expect(classFor(ta[5]!, ['D 13-14'])).toBe('H 13-14');
  });
});

describe('Zip från SSF TA (SSFEntry)', () => {
  it('packar upp och läser filen i zippen', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    const { importEntryFile } = await import('../src/lib/entryfile.js');
    const zip = zipSync({ 'SSFEntry/anmalningar.xml': strToU8('<?xml version="1.0"?><E><P FirstName="Åsa" LastName="Öberg" Club="Åre SLK" Class="D 15-16"/></E>') });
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

  it('tar bara parallellslalom, med IdrottsID och FIS-kod', async () => {
    const { zipSync } = await import('fflate');
    const zip = zipSync({ 'SSFEntry_1_20261208.xls': new Uint8Array(xls()) });
    const r = await importEntryFile(new File([zip], 'SSFEntry_1_20261208.zip'));
    expect(r.entries.map(e => [e.firstName, e.lastName, e.club, e.className, e.ids])).toEqual([
      ['Wilma', 'Björk', 'Åre SLK', 'D 13-14', ['IID1000001']],
      ['Elsa', 'Berg', 'Östersunds SLK', 'D 13-14', ['IID-30']],
      ['Elias', 'Ås', 'Östersunds SLK', 'H 13-14', ['IID1000003', '507641']],
    ]);
    expect(r.warnings).toEqual(['1 anmälningar gäller andra discipliner än parallellslalom och räknas inte.']);
  });

  it('matchar på FIS-kod mot resultatlistan', () => {
    const t = rowsToTaEntries([['PersonID', 'FIS-kod', 'Förnamn', 'Efternamn', 'Klubb'], ['IID1', '507641', 'X', 'Y', 'Z']]).entries;
    const r = matchEntries([sl('f1-9', 'Elias', 'Ås', 'Östersunds SLK', 'H 13-14', { personId: '507641' })], t);
    expect(r.matched).toMatchObject([{ entryId: 'f1-9', sure: true }]);
  });
});
