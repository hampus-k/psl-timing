import { describe, expect, it } from 'vitest';
import { AlpineRace, type AlpineSetup } from '@psl/alpine';
import { alpinePages, alpineRows } from '../src/display-alpine.js';
import { DEFAULT_LAYOUT, sanitizeMode } from '../src/display-manager.js';
import { displayName } from '../src/display.js';

const S = 1_000_000;
const setup: AlpineSetup = {
  name: 'Klubbslalom', discipline: 'SL', runs: 1, run2: 'reverse', dnfRun2: true, firstBib: 1, gap: 0,
  classes: [
    { id: 'u8', name: 'U8 Mix', resultMode: 'unranked', unrankedSort: 'bib' },
    { id: 'd10', name: 'D 9-10', resultMode: 'ranked', unrankedSort: 'bib' },
  ],
  racers: [
    { id: 'a', bib: 1, firstName: 'Ada', lastName: 'Ek', club: 'SK', classId: 'd10' },
    { id: 'b', bib: 2, firstName: 'Bo', lastName: 'Andersson', club: 'SK', classId: 'd10' },
    { id: 'c', bib: 3, firstName: 'Cia', lastName: 'Ax', club: 'SK', classId: 'd10' },
    { id: 'u', bib: 4, firstName: 'Ulla', lastName: 'Liten', club: 'SK', classId: 'u8' },
  ],
};
let seq = 0;
const imp = (r: AlpineRace, ch: number, sec: number) => r.impulse({ id: `i${++seq}`, channel: ch, stampUs: Math.round(sec * S), manual: false });

describe('Skylten i alpint', () => {
  it('visar i banan med rullande tid, senast i mål med plats, och ledaren efter en målgång', () => {
    const race = new AlpineRace({ ...setup, racers: setup.racers.slice(0, 3) });
    race.startRun(1);
    const [p, q, r] = race.view().queue.map(id => setup.racers.find(x => x.id === id)!);
    const nm = (x: typeof p) => `${x!.lastName.toUpperCase()} ${x!.firstName}`;
    imp(race, 1, 100); // p startar
    const L = DEFAULT_LAYOUT;
    let rows = alpineRows(race.view(), { layout: L, nowClockUs: 123.4 * S, hold: false });
    expect(rows[0]).toEqual({ left: `${p!.bib} ${nm(p)}`.slice(0, 11).trimEnd(), right: '23' });
    expect(rows[1]).toEqual({ left: '', right: '' });
    imp(race, 4, 140.12);
    imp(race, 1, 150); // q startar
    imp(race, 4, 189.5);
    rows = alpineRows(race.view(), { layout: L, nowClockUs: 190 * S, hold: true });
    // Målgången (q, plats 1) och tvåan (p), eftersom q leder.
    expect(rows[0]).toEqual({ left: `1 ${nm(q)}`.slice(0, 11).trimEnd(), right: '39,50' });
    expect(rows[1]).toEqual({ left: `2 ${nm(p)}`.slice(0, 11).trimEnd(), right: '40,12' });
    rows = alpineRows(race.view(), { layout: { ...L, finishTime: 'diff', alpineRows: ['start', 'mal'] }, nowClockUs: 190 * S, hold: false });
    expect(rows[0]).toEqual({ left: `${r!.bib} ${nm(r)}`.slice(0, 11).trimEnd(), right: 'START' });
    expect(rows[1]).toEqual({ left: `1 ${nm(q)}`.slice(0, 11).trimEnd(), right: '39,50' });
    imp(race, 1, 200); imp(race, 4, 241);
    rows = alpineRows(race.view(), { layout: { ...L, finishTime: 'diff', alpineRows: ['mal', 'tom'] }, nowClockUs: 242 * S, hold: false });
    expect(rows[0]).toEqual({ left: `3 ${nm(r)}`.slice(0, 11).trimEnd(), right: '+1,50' });
  });

  it('klass utan placering visar aldrig tid eller plats', () => {
    const race = new AlpineRace({ ...setup, racers: [setup.racers[3]!] });
    race.startRun(1);
    imp(race, 1, 100);
    const L = { ...DEFAULT_LAYOUT, mark: 'startnr' as const };
    expect(alpineRows(race.view(), { layout: L, nowClockUs: 110 * S, hold: false })[0]).toEqual({ left: '4 LITEN Ulla', right: '' });
    imp(race, 4, 130);
    expect(alpineRows(race.view(), { layout: L, nowClockUs: 131 * S, hold: true })).toEqual([{ left: '4 LITEN Ulla', right: '' }, { left: '', right: '' }]);
    expect(alpinePages(race.view(), L)).toEqual([]);
  });

  it('resultatvisning: klassrubrik och två åkare per sida', () => {
    const race = new AlpineRace({ ...setup, racers: setup.racers.slice(0, 3) });
    race.startRun(1);
    for (const [i, t] of [[100, 140], [150, 189], [200, 241]] as const) { imp(race, 1, i); imp(race, 4, t); }
    const pages = alpinePages(race.view(), DEFAULT_LAYOUT);
    expect(pages[0]![0].left).toBe('D 9-10');
    expect(pages[1]!.map(r => r.left[0])).toEqual(['1', '2']);
    expect(pages[1]!.map(r => r.right)).toEqual(['39,00', '40,00']);
    expect(pages[2]![0]).toMatchObject({ right: '41,00' });
    expect(alpinePages(race.view(), { ...DEFAULT_LAYOUT, classHeader: false })).toHaveLength(2);
  });

  it('namnform och okända inställningar', () => {
    const r = { firstName: 'Bo', lastName: 'Ek' };
    expect(displayName(r, 'efternamn')).toBe('EK');
    expect(displayName(r, 'efternamn-f')).toBe('EK B');
    expect(displayName(r, 'f-efternamn')).toBe('B EK');
    expect(displayName(r, 'fornamn-e')).toBe('Bo E');
    expect(displayName({ firstName: 'ellie', lastName: 'nilsson' }, 'fornamn-e')).toBe('Ellie N');
    const m = sanitizeMode({ mode: 'hopp' as never, layout: { pageS: 999, alpineRows: ['x', 'mal'] } as never });
    expect(m.mode).toBe('tavling');
    expect(m.layout.pageS).toBe(30);
    expect(m.layout.alpineRows).toEqual(['banan', 'mal']);
  });
});
