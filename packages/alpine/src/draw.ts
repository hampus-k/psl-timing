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
 * med `gap` vakanta nummer mellan klasserna (Hampus 2026-12-09):
 * - En klass med eget första nummer (`AlpineClass.firstBib`) börjar där, och
 *   klasserna efter den fortsätter därifrån.
 * - Annars: får klassen inte plats i den serie vi står i börjar den på nästa serie.
 * - Tar serierna slut fortsätter numren efter den sista serien.
 * Åkare i klasser som inte finns i `classes` får nummer sist.
 */
export function drawBibs(setup: AlpineSetup, seed: number): AlpineRacer[] {
  const rnd = mulberry32(seed);
  const known = new Set(setup.classes.map(c => c.id));
  const groups: { first?: number | undefined; racers: AlpineRacer[] }[] = setup.classes.map(c => ({ first: c.firstBib, racers: setup.racers.filter(r => r.classId === c.id) }));
  const rest = setup.racers.filter(r => !known.has(r.classId));
  if (rest.length) groups.push({ racers: rest });
  // Lotta alla klasser först, i klassordning, så att fröet ger samma ordning som förut.
  // Sortera före lottningen så att den inte beror på importens ordning.
  const drawn = groups.map(g => ({ first: g.first, racers: shuffle(g.racers.slice().sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0), rnd) }));
  const alloc = new BibAllocator(setup);
  const bibs = new Map<string, number>();
  // Klasser med eget första nummer först, så att de andra inte tar deras nummer.
  for (const g of drawn) if (g.first && g.racers.length) {
    alloc.startAt(g.first);
    for (const r of g.racers) bibs.set(r.id, alloc.take());
  }
  alloc.restart();
  for (const g of drawn) {
    if (!g.racers.length) continue;
    if (g.first) { alloc.continueAfter(Math.max(...g.racers.map(r => bibs.get(r.id)!))); }
    else {
      alloc.fit(g.racers.length);
      for (const r of g.racers) bibs.set(r.id, alloc.take());
    }
    alloc.skip(setup.gap);
  }
  return drawn.flatMap(g => g.racers.map(r => ({ ...r, bib: bibs.get(r.id)! })));
}

/** Delar ut nummer ur serierna och håller reda på använda nummer. */
export class BibAllocator {
  private readonly ranges: [number, number][];
  private readonly used = new Set<number>();
  private cur: number;
  /** Utanför serierna: räkna rakt uppåt (eget första nummer utanför serierna). */
  private free = false;

  constructor(setup: Pick<AlpineSetup, 'firstBib' | 'bibSeries'>) {
    const s = parseBibSeries(setup.bibSeries ?? '');
    this.ranges = !s.error && s.ranges.length ? s.ranges : [[setup.firstBib, OPEN_BIB_END]];
    this.cur = this.ranges[0]![0];
  }

  private inRange(n: number) { return this.ranges.findIndex(([a, b]) => n >= a && n <= b); }

  /** Till seriernas början igen. */
  restart(): void { this.cur = this.ranges[0]![0]; this.free = false; }

  /** Eget första nummer för en klass. */
  startAt(n: number): void { this.cur = n; this.free = this.inRange(n) < 0; }

  /** Fortsätt efter numret n (efter en klass med eget första nummer). */
  continueAfter(n: number): void { this.cur = n + 1; this.free = false; }

  /** Flytta till en serie där numret är, eller nästa serie. Efter sista serien: rakt uppåt. */
  private settle(): void {
    if (this.free) return;
    if (this.inRange(this.cur) >= 0) return;
    const next = this.ranges.find(([a]) => a > this.cur);
    if (next) this.cur = next[0];
  }

  /** Får n åkare plats i serien vi står i? Annars börja på nästa serie. */
  fit(n: number): void {
    this.free = false;
    this.settle();
    const i = this.inRange(this.cur);
    if (i < 0 || i === this.ranges.length - 1) return;
    let freeCount = 0;
    for (let b = this.cur; b <= this.ranges[i]![1] && freeCount < n; b++) if (!this.used.has(b)) freeCount++;
    if (freeCount < n) this.cur = this.ranges[i + 1]![0];
  }

  take(): number {
    for (;;) {
      this.settle();
      const b = this.cur++;
      if (!this.used.has(b)) { this.used.add(b); return b; }
    }
  }

  skip(n: number): void { for (let i = 0; i < n; i++) this.take(); }
}

/** Nästa nummer ur serierna, i tur och ordning (utan klasser). */
export function bibSource(setup: Pick<AlpineSetup, 'firstBib' | 'bibSeries'>): () => number {
  const a = new BibAllocator(setup);
  return () => a.take();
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
