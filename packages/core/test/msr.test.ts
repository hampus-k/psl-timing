import { describe, expect, it } from 'vitest';
import { applyPrequal, buildSchedule, createBracket, defaultClassOrder, classBibOrder, duplicateBibs, msrRankClass, numberByRanking, nextFreeBib, parseBibSeries, rankAll, standardRankClass, type ClassLadder, type Racer, type SlEntry } from '../src/index.js';

const s = (x: number) => Math.round(x * 1e6);
const entry = (bib: number, t1: number | null, t2: number | null, extra: Partial<SlEntry> = {}): SlEntry => ({
  id: `e${bib}`, bib, slBib: bib, firstName: `F${bib}`, lastName: `E${bib}`, club: 'SK', className: 'D 13-14',
  run1: t1 === null ? { status: 'DNF' } : { status: 'OK', timeUs: s(t1) },
  run2: t2 === null ? { status: 'DNF' } : { status: 'OK', timeUs: s(t2) },
  psl: true, ...extra,
});

describe('MSR-ranking', () => {
  it('rankar växelvis åk 1, åk 2, åk 1, resten åk 2 i en 16-stege', () => {
    // 16 åkare: åk 1-tid = 40 + bib/10, åk 2-tid = 50 − bib/10 (omvänd ordning).
    const list = Array.from({ length: 16 }, (_, i) => entry(i + 1, 40 + (i + 1) / 10, 50 - (i + 1) / 10));
    const r = msrRankClass('D 13-14', list);
    expect(r.ladderSize).toBe(16);
    expect(r.ranked.map(x => x.bib)).toEqual([1, 2, 3, 4, 16, 15, 14, 13, 5, 6, 7, 8, 12, 11, 10, 9]);
    expect(r.ranked[0]!.explain).toBe('Steg 1: 1:a bästa på åk 1 (40,10), 4 platser i steget');
    expect(r.ranked[4]!.explain).toBe('Steg 2: 1:a bästa på åk 2 bland ej rankade (48,40), 4 platser i steget');
    expect(r.ranked[12]!.explain).toMatch(/^Steg 4: resterande med tid i åk 2, 1:a bästa/);
    expect(r.ranked.map(x => x.basis).slice(0, 13)).toEqual([...Array(4).fill('åk 1'), ...Array(4).fill('åk 2'), ...Array(4).fill('åk 1'), 'åk 2']);
  });

  it('tar bort avanmälda och de som inte startat, lottar dem utan tid', () => {
    const list = [
      entry(10, 41, 42), entry(11, null, 40), entry(12, 43, null), entry(13, null, null),
      entry(14, null, null, { run1: { status: 'DNS' }, run2: { status: 'DNS' } }),
      entry(15, 40, 40, { psl: false }),
    ];
    const r = msrRankClass('X', list);
    expect(r.ladderSize).toBe(4); // 4 åkare kvar
    expect(r.excluded.map(e => [e.entry.bib, e.reason])).toEqual([[14, 'Startade inte i SL'], [15, 'Inte anmäld till PSL']]);
    // q = 1: åk 1 → 10, åk 2 → 11, åk 1 → 12, resten åk 2 → (ingen), lottning → 13.
    expect(r.ranked.map(x => [x.rank, x.bib, x.basis])).toEqual([[1, 10, 'åk 1'], [2, 11, 'åk 2'], [3, 12, 'åk 1'], [4, 13, 'lottning']]);
  });

  it('struken åkare räknas inte och de under flyttar upp', () => {
    const list = [entry(1, 40, 41), entry(2, 41, 40), entry(3, 42, 42), entry(4, 43, 43), entry(5, 44, 44, { struck: true })];
    const r = msrRankClass('X', list);
    expect(r.ladderSize).toBe(4);
    expect(r.excluded.map(e => [e.entry.bib, e.reason])).toEqual([[5, 'Struken']]);
    const r2 = msrRankClass('X', list.map(e => ({ ...e, struck: e.bib === 1 })));
    expect(r2.ranked.map(x => x.bib)).toEqual([2, 3, 4, 5]);
  });

  it('väljer stegstorlek efter antal', () => {
    const size = (n: number) => msrRankClass('X', Array.from({ length: n }, (_, i) => entry(i + 1, 40 + i, 40 + i))).ladderSize;
    expect([2, 4, 5, 8, 9, 16, 17, 32, 36].map(size)).toEqual([4, 4, 8, 8, 16, 16, 32, 32, 32]);
  });

  it('förkval med 36 åkare: rank 29–36 kör, de 4 snabbaste tar plats 29–32', () => {
    const r = msrRankClass('X', Array.from({ length: 36 }, (_, i) => entry(i + 1, 40 + i / 10, 40 + i / 10)));
    expect(r.prequalSlots).toBe(4);
    expect(r.ranked.filter(x => x.prequal).map(x => x.rank)).toEqual([29, 30, 31, 32, 33, 34, 35, 36]);
    const bibAt = (rank: number) => r.ranked.find(x => x.rank === rank)!.bib;
    const idAt = (rank: number) => r.ranked.find(x => x.rank === rank)!.id;
    const best: Record<string, number | null> = {};
    [36, 35, 34, 33, 32, 31, 30, 29].forEach((rank, i) => (best[idAt(rank)] = s(20 + i / 10))); // 36 snabbast
    best[idAt(35)] = null; // ingen godkänd tid
    const final = applyPrequal(r, best);
    expect(final).toHaveLength(32);
    expect(final.slice(28).map(x => x.bib)).toEqual([bibAt(36), bibAt(34), bibAt(33), bibAt(32)]);
    expect(final.slice(28).map(x => x.rank)).toEqual([29, 30, 31, 32]);
  });
});

describe('Flera filer, handinlagda och standardregel', () => {
  it('samma startnummer i två filer krockar inte i rankingen', () => {
    const a = entry(5, 40, 40), b = { ...entry(5, 41, 41), id: 'f2-5', bib: 105 };
    const r = msrRankClass('X', [a, b, entry(6, 42, 42), entry(7, 43, 43)]);
    expect(r.ranked.map(x => x.id)).toEqual(['e5', 'f2-5', 'e6', 'e7']);
  });

  it('handinlagd utan SL-tid lottas sist, efter dem med SL-nummer', () => {
    const m: SlEntry = { ...entry(1, null, null), id: 'm1', slBib: undefined, manual: true, run1: { status: 'DNS' }, run2: { status: 'DNS' } };
    // Handinlagd utan SL-start tas ändå med.
    const r = msrRankClass('X', [m, entry(9, 40, 40), entry(8, null, null), entry(7, 41, 41)]);
    expect(r.ranked.map(x => x.id)).toEqual(['e9', 'e7', 'e8', 'm1']);
  });

  it('standardregeln seedar efter nummerlapp och kräver inga tider', () => {
    const list = [5, 2, 9, 3].map(b => ({ ...entry(b, null, null), run1: { status: 'DNS' as const }, run2: { status: 'DNS' as const } }));
    list[2]!.struck = true;
    const r = standardRankClass('X', list);
    expect(r.ranked.map(x => [x.rank, x.bib])).toEqual([[1, 2], [2, 3], [3, 5]]);
    expect(r.excluded.map(x => x.reason)).toEqual(['Struken']);
    expect(rankAll(list, 'standard')[0]!.ranked).toHaveLength(3);
  });
});

describe('Nummerlappsserier', () => {
  it('tolkar serier och ger lägsta lediga nummer', () => {
    const s = parseBibSeries('2-99, 121-188');
    expect(s.error).toBeUndefined();
    expect(s.ranges).toEqual([[2, 99], [121, 188]]);
    const used = new Set(Array.from({ length: 98 }, (_, i) => i + 2));
    expect(nextFreeBib(s, used)).toBe(121);
    expect(nextFreeBib(parseBibSeries('1-2'), new Set([1, 2]))).toBeNull();
    expect(nextFreeBib(parseBibSeries(''), new Set([1, 2, 4]))).toBe(3);
    expect(parseBibSeries('2-99, 50-60').error).toMatch(/överlappar/);
    expect(parseBibSeries('abc').error).toMatch(/tolka/);
    expect(duplicateBibs([3, 4, 3, 5, 4])).toEqual([3, 4]);
  });

  it('delar ut nummerlappar löpande efter ranking, lägsta klass först', () => {
    expect(classBibOrder(['H 13-14', 'D 11-12', 'H 10', 'D 10', 'H 11-12', 'Öppen'])).toEqual(['D 10', 'H 10', 'D 11-12', 'H 11-12', 'H 13-14', 'Öppen']);
    const cls = (className: string, ids: string[]) => ({ className, ranked: ids.map(id => ({ id })) });
    const r = numberByRanking([cls('H 11-12', ['h1', 'h2']), cls('D 10', ['d1', 'd2', 'd3'])], parseBibSeries('2-4, 121-188'));
    expect([...r.bibs]).toEqual([['d1', 2], ['d2', 3], ['d3', 4], ['h1', 121], ['h2', 122]]);
    expect(r.ranges).toEqual([{ className: 'D 10', first: 2, last: 4 }, { className: 'H 11-12', first: 121, last: 122 }]);
    expect(numberByRanking([cls('D', ['a', 'b'])], parseBibSeries('1')).missing).toBe(1);
    const own = numberByRanking([cls('H 11-12', ['h1']), cls('D 10', ['d1']), cls('X', ['x1'])], parseBibSeries(''), ['H 11-12']);
    expect([...own.bibs]).toEqual([['h1', 1], ['d1', 2], ['x1', 3]]);
  });
});

const ladder = (id: string, n: number): ClassLadder => {
  const racers: Racer[] = Array.from({ length: n }, (_, i) => ({ id: `${id}-${i + 1}`, bib: 100 + i, rank: i + 1, firstName: '', lastName: '', club: '' }));
  return { id, name: id, bracket: createBracket(racers, 500_000, { soloRuns: false }) };
};

describe('Körschema utifrån och in', () => {
  it('börjar med 32-stegen och tar in mindre klasser när de når samma nivå', () => {
    const A = ladder('A', 20), B = ladder('B', 10), C = ladder('C', 6);
    const order = defaultClassOrder([C, B, A]);
    expect(order).toEqual(['A', 'B', 'C']);
    const sched = buildSchedule(order.map(id => [A, B, C].find(c => c.id === id)!));
    // Nivå 5: bara A:s sextondelar (20 åkare → 4 riktiga heat, 12 walk over).
    const level5 = sched.filter(x => x.classId === 'A' && x.heatId.startsWith('R0'));
    expect(level5).toHaveLength(8);
    expect(sched.slice(0, 8).every(x => x.classId === 'A')).toBe(true);
    expect(sched.slice(0, 4).map(x => x.runIndex)).toEqual([0, 0, 0, 0]);
    // Nivå 4: A:s åttondelar (8 heat) och B:s första omgång (2 riktiga heat), åk 1 först.
    const lvl4 = sched.slice(8, 8 + 2 * 10);
    expect(lvl4.slice(0, 10).map(x => x.classId)).toEqual([...Array(8).fill('A'), 'B', 'B']);
    expect(lvl4.slice(0, 10).every(x => x.runIndex === 0)).toBe(true);
    // Heatnummer i körordning, varje heat ett nummer.
    expect(sched.filter(x => x.runIndex === 0).map(x => x.heatNo)).toEqual(sched.filter(x => x.runIndex === 0).map((_, i) => i + 1));
    // Finalnivån: lilla final före final för varje klass, åk 1 sedan åk 2.
    const fin = sched.slice(-12);
    expect(fin.map(x => `${x.classId}:${x.heatId}:${x.runIndex}`)).toEqual([
      'A:BRONZE:0', 'A:R4H0:0', 'B:BRONZE:0', 'B:R3H0:0', 'C:BRONZE:0', 'C:R2H0:0',
      'A:BRONZE:1', 'A:R4H0:1', 'B:BRONZE:1', 'B:R3H0:1', 'C:BRONZE:1', 'C:R2H0:1',
    ]);
  });

  it('rankingen styr seedningen, inte startnumret', () => {
    const racers: Racer[] = [
      { id: 'x', bib: 50, rank: 2, firstName: '', lastName: '', club: '' },
      { id: 'y', bib: 7, rank: 3, firstName: '', lastName: '', club: '' },
      { id: 'z', bib: 99, rank: 1, firstName: '', lastName: '', club: '' },
      { id: 'w', bib: 1, rank: 4, firstName: '', lastName: '', club: '' },
    ];
    const b = createBracket(racers, 500_000);
    expect([b.heats[0]!.top, b.heats[0]!.bottom]).toEqual(['z', 'w']); // 1 mot 4
    expect([b.heats[1]!.top, b.heats[1]!.bottom]).toEqual(['x', 'y']); // 2 överst (bäst rankad i röd)
  });
});
