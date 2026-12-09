/**
 * Lottning och startordning.
 *
 * Lottningen är deterministisk utifrån ett frö, så att samma händelselogg
 * alltid ger samma startnummer när tävlingen spelas upp igen.
 */
import { OPEN_BIB_END, parseBibSeries } from '@psl/core';
import type { RacerId } from '@psl/core';
import type { AlpineRacer, AlpineSetup, Ride } from './types.js';

/** Liten och snabb PRNG (mulberry32). Ger tal i [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates med given slump. Ändrar inte indata. */
export function shuffle<T>(items: readonly T[], rnd: () => number): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * Lotta startnummer: åkarna lottas inom varje klass och numren delas ut i
 * klassordning ur nummerlappsserierna (`bibSeries`, annars från `firstBib`),
 * med `gap` vakanta nummer mellan klasserna. Tar serierna slut fortsätter
 * numren efter den sista serien.
 * Åkare i klasser som inte finns i `classes` får nummer sist.
 */
export function drawBibs(setup: AlpineSetup, seed: number): AlpineRacer[] {
  const rnd = mulberry32(seed);
  const out: AlpineRacer[] = [];
  const next = bibSource(setup);
  const known = new Set(setup.classes.map(c => c.id));
  const groups = setup.classes.map(c => setup.racers.filter(r => r.classId === c.id));
  const rest = setup.racers.filter(r => !known.has(r.classId));
  if (rest.length) groups.push(rest);
  for (const g of groups) {
    if (!g.length) continue;
    // Sortera först så att lottningen inte beror på importens ordning.
    const sorted = g.slice().sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    for (const r of shuffle(sorted, rnd)) out.push({ ...r, bib: next() });
    for (let i = 0; i < setup.gap; i++) next();
  }
  return out;
}

/** Nästa nummer ur serierna, i tur och ordning. */
export function bibSource(setup: Pick<AlpineSetup, 'firstBib' | 'bibSeries'>): () => number {
  const s = parseBibSeries(setup.bibSeries ?? '');
  const ranges = !s.error && s.ranges.length ? s.ranges : [[setup.firstBib, OPEN_BIB_END] as [number, number]];
  let i = 0, bib = ranges[0]![0];
  return () => {
    while (i < ranges.length && bib > ranges[i]![1]) { i++; if (i < ranges.length) bib = Math.max(bib, ranges[i]![0]); }
    return bib++;
  };
}

/** Klassernas ordning som index, för sortering. Okända klasser sist. */
export function classIndex(setup: AlpineSetup): (classId: string) => number {
  const m = new Map(setup.classes.map((c, i) => [c.id, i]));
  return id => m.get(id) ?? setup.classes.length;
}

/** Startordning åk 1: klassordning, sedan startnummer. */
export function run1Order(setup: AlpineSetup): RacerId[] {
  const ci = classIndex(setup);
  return setup.racers.filter(r => !r.struck)
    .sort((a, b) => ci(a.classId) - ci(b.classId) || a.bib - b.bib)
    .map(r => r.id);
}

/**
 * Startordning åk 2, per klass i klassordning.
 * - 'reverse': de som gick i mål i åk 1 i omvänd startordning.
 * - 'same': samma ordning som i åk 1.
 * DNF och DSQ i åk 1 startar efter de som gick i mål (i startnummerordning)
 * om `dnfRun2` är på. DNS i åk 1 startar inte åk 2.
 */
export function run2Order(setup: AlpineSetup, run1: ReadonlyMap<RacerId, Ride>): RacerId[] {
  const ci = classIndex(setup);
  const byBib = setup.racers.slice().sort((a, b) => ci(a.classId) - ci(b.classId) || a.bib - b.bib);
  const out: RacerId[] = [];
  const classes = [...new Set(byBib.map(r => r.classId))];
  for (const c of classes) {
    const inClass = byBib.filter(r => r.classId === c);
    const ok = inClass.filter(r => effectiveStatus(run1.get(r.id)) === 'OK').map(r => r.id);
    out.push(...(setup.run2 === 'reverse' ? ok.reverse() : ok));
    if (setup.dnfRun2) {
      out.push(...inClass.filter(r => {
        const s = effectiveStatus(run1.get(r.id));
        return s === 'DNF' || s === 'DSQ';
      }).map(r => r.id));
    }
  }
  if (setup.run2 === 'same' && setup.dnfRun2) {
    // Samma ordning som åk 1 för alla som får starta.
    const allowed = new Set(out);
    return byBib.map(r => r.id).filter(id => allowed.has(id));
  }
  return out;
}

/** Status för ett åk; DSQ gäller före allt annat. null = inte klart. */
export function effectiveStatus(r: Ride | undefined): Ride['status'] {
  if (!r) return null;
  if (r.dsqReason !== undefined) return 'DSQ';
  return r.status;
}
