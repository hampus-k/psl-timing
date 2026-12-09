/**
 * Ranking enligt Mid Sweden Race PSL (Kvalificerings- och rankingregler MSR 2024).
 *
 * Underlaget är lördagens slalom (SL). Per klass:
 *  - Bara åkare som startat i SL och är anmälda till parallellen.
 *  - Stegens storlek: 2–4 → 4, 5–8 → 8, 9–16 → 16, 17 eller fler → 32.
 *  - Ranking i fjärdedelar av stegen (q = storlek/4), växelvis:
 *      1. q bästa på åk 1
 *      2. q bästa på åk 2 bland de ej rankade
 *      3. q bästa på åk 1 bland de ej rankade
 *      4. resterande med tid i åk 2, efter åk 2
 *      5. resten efter lägst startnummer i SL ("lottning")
 *    Finns inte q åkare med tid kvar i ett steg tas de som finns.
 *  - Fler än 32: förkval för de sämst rankade. Med N åkare och k = N − 32
 *    kör rank 33−k … N (2k åkare) två åk, bästa tid räknas, och de k
 *    snabbaste tar platserna 33−k … 32 i tidsordning.
 *
 * Tolkning (markerad): steg 4 tar ALLA kvarvarande med tid i åk 2, inte bara q,
 * enligt ordalydelsen "Resterande åkare rankas från åk2".
 */
import { ladderSizeFor } from './bracket.js';
import { formatSeconds } from '@psl/core';
import type { TaClass, TaPerson } from '@psl/core';

export type SlStatus = 'OK' | 'DNF' | 'DSQ' | 'DNS' | 'DNQ';

export interface SlRun { status: SlStatus; timeUs?: number }

export interface SlEntry {
  /** Unikt inom tävlingen, även när startnummer krockar mellan filer. */
  id: string;
  /** Startnumret i filen (0 för åkare inlagda för hand). Nummerlappen i parallellen delas ut efter rankingen, se numberByRanking. */
  bib: number;
  /** Startnumret i SL-filen; lottningen går efter det. Saknas för åkare som lagts till för hand. */
  slBib?: number;
  /** Filen åkaren kom från. */
  source?: string;
  /** Inlagd för hand efter importen. */
  manual?: boolean;
  firstName: string;
  lastName: string;
  club: string;
  className: string;
  /** IdrottsID om resultatlistan har det. Används för att matcha mot anmälningsfilen från SSF TA. */
  personId?: string;
  run1: SlRun;
  run2: SlRun;
  /** Anmäld till parallellen. Avanmälda tas bort och alla under flyttas upp. */
  psl: boolean;
  /** Struken före start (t.ex. sjuk eller skadad). Räknas inte med i rankingen. */
  struck?: boolean;
  /** Från SSF TA:s anmälningsfil (för en framtida resultatfil). */
  born?: string;
  ta?: TaPerson;
  taClass?: TaClass;
}

export type RankBasis = 'åk 1' | 'åk 2' | 'lottning' | 'startnummer';

export interface RankedEntry extends SlEntry {
  rank: number;
  basis: RankBasis;
  /** Måste köra förkval för att komma in i stegen. */
  prequal: boolean;
  /** Regelsteg (MSR 1–5, standard 0). */
  step?: number;
  /** Hur åkaren fick sin rank, i klartext för rankingrapporten. */
  explain?: string;
}

export interface ClassRanking {
  className: string;
  ladderSize: 4 | 8 | 16 | 32;
  ranked: RankedEntry[];
  /** Ej med: avanmälda eller inte startat i SL. */
  excluded: { entry: SlEntry; reason: string }[];
  /** Antal platser som förkvalet fyller (0 om ≤ 32 åkare). */
  prequalSlots: number;
}

/** Svenska ordningstal: 1:a, 2:a, 3:e, 11:e, 21:a. */
const ord = (n: number) => `${n}:${(n % 10 === 1 || n % 10 === 2) && n % 100 !== 11 && n % 100 !== 12 ? 'a' : 'e'}`;
const sec = (us: number) => formatSeconds(us, 2).replace('.', ',');

/** Lottning: lägst startnummer i SL. Åkare som lagts till för hand (utan SL-nummer) hamnar sist. */
const drawKey = (e: SlEntry) => e.slBib ?? 1e9 + e.bib;

const valid = (r: SlRun): r is { status: 'OK'; timeUs: number } => r.status === 'OK' && typeof r.timeUs === 'number' && r.timeUs > 0;
export const startedSl = (e: SlEntry) => e.run1.status !== 'DNS' || (e.run2.status !== 'DNS' && e.run2.status !== 'DNQ');

export function msrRankClass(className: string, entries: readonly SlEntry[]): ClassRanking {
  const excluded: ClassRanking['excluded'] = [];
  const pool: SlEntry[] = [];
  for (const e of entries) {
    if (e.struck) excluded.push({ entry: e, reason: 'Struken' });
    else if (!e.manual && !startedSl(e)) excluded.push({ entry: e, reason: 'Startade inte i SL' });
    else if (!e.psl) excluded.push({ entry: e, reason: 'Inte anmäld till PSL' });
    else pool.push(e);
  }
  const n = pool.length;
  const ladderSize = n >= 2 ? ladderSizeFor(Math.min(n, 32)) : 4;
  const q = ladderSize / 4;
  const ranked: RankedEntry[] = [];
  const taken = new Set<string>();
  const take = (run: 'run1' | 'run2', count: number, step: number) => {
    const basis: RankBasis = run === 'run1' ? 'åk 1' : 'åk 2';
    const cands = pool
      .filter(e => !taken.has(e.id) && valid(e[run]))
      .sort((a, b) => a[run].timeUs! - b[run].timeUs! || drawKey(a) - drawKey(b))
      .slice(0, count);
    cands.forEach((e, i) => {
      taken.add(e.id);
      const time = sec(e[run].timeUs!);
      const explain = step === 4
        ? `Steg 4: resterande med tid i åk 2, ${ord(i + 1)} bästa (${time})`
        : `Steg ${step}: ${ord(i + 1)} bästa på ${basis}${step > 1 ? ' bland ej rankade' : ''} (${time}), ${count} platser i steget`;
      ranked.push({ ...e, rank: ranked.length + 1, basis, prequal: false, step, explain });
    });
  };
  take('run1', q, 1);
  take('run2', q, 2);
  take('run1', q, 3);
  take('run2', Infinity, 4);
  for (const e of pool.filter(e => !taken.has(e.id)).sort((a, b) => drawKey(a) - drawKey(b) || a.bib - b.bib)) {
    taken.add(e.id);
    const explain = e.slBib !== undefined
      ? `Steg 5: lottning, ingen tid kvar att ranka på. Lägst startnummer i SL först (nr ${e.slBib})`
      : 'Steg 5: lottning, inlagd för hand utan SL-tid. Placeras efter dem med SL-nummer';
    ranked.push({ ...e, rank: ranked.length + 1, basis: 'lottning', prequal: false, step: 5, explain });
  }
  const k = Math.max(0, n - 32);
  if (k > 0) {
    if (k > 16) throw new Error(`${className}: ${n} åkare. Förkvalet räcker för högst 48.`);
    for (const r of ranked) if (r.rank >= 33 - k) { r.prequal = true; r.explain += `. Förkval om ${k} platser (rank ${33 - k}–${n})`; }
  }
  return { className, ladderSize, ranked, excluded, prequalSlots: k };
}

/**
 * Lägg in förkvalets resultat. `bestUs` = bästa tiden per åkare (SlEntry.id)
 * (null = ingen godkänd tid). Returnerar de 32 som går till stegen, rankade 1–32.
 */
export function applyPrequal(c: ClassRanking, bestUs: Readonly<Record<string, number | null | undefined>>): RankedEntry[] {
  if (!c.prequalSlots) return c.ranked;
  const direct = c.ranked.filter(r => !r.prequal);
  const contenders = c.ranked.filter(r => r.prequal);
  const timed = contenders
    .filter(r => typeof bestUs[r.id] === 'number')
    .sort((a, b) => bestUs[a.id]! - bestUs[b.id]! || a.rank - b.rank)
    .slice(0, c.prequalSlots);
  if (timed.length < c.prequalSlots) {
    // För få med godkänd tid: fyll på efter ursprunglig ranking.
    for (const r of contenders) if (timed.length < c.prequalSlots && !timed.includes(r)) timed.push(r);
  }
  return [...direct, ...timed.map((r, i) => ({ ...r, rank: direct.length + i + 1 }))];
}

/** Gruppera per klass och ranka. Klassernas ordning följer första förekomst. */
export function msrRankAll(entries: readonly SlEntry[]): ClassRanking[] {
  const byClass = new Map<string, SlEntry[]>();
  for (const e of entries) {
    const list = byClass.get(e.className) ?? [];
    list.push(e);
    byClass.set(e.className, list);
  }
  return [...byClass].map(([name, list]) => msrRankClass(name, list));
}

/**
 * Standard: seedning efter nummerlapp (lägst nummer = rank 1). Inga krav på SL-tider.
 * Struken och ej anmäld räknas inte.
 */
export function standardRankClass(className: string, entries: readonly SlEntry[]): ClassRanking {
  const excluded: ClassRanking['excluded'] = [];
  const pool: SlEntry[] = [];
  for (const e of entries) {
    if (e.struck) excluded.push({ entry: e, reason: 'Struken' });
    else if (!e.psl) excluded.push({ entry: e, reason: 'Inte anmäld till PSL' });
    else pool.push(e);
  }
  const n = pool.length;
  const ranked = pool.sort((a, b) => drawKey(a) - drawKey(b)).map((e, i): RankedEntry => ({
    ...e, rank: i + 1, basis: 'startnummer', prequal: false, step: 0,
    explain: e.slBib !== undefined ? `Startnummer ${e.slBib} i startlistan, lägst nummer får bäst rank` : 'Inlagd för hand, placeras efter startlistan',
  }));
  return { className, ladderSize: n >= 2 ? ladderSizeFor(Math.min(n, 32)) : 4, ranked, excluded, prequalSlots: 0 };
}

export type RankRule = 'msr' | 'standard';

/** Gruppera per klass och ranka med vald regel. Klassernas ordning följer första förekomst. */
export function rankAll(entries: readonly SlEntry[], rule: RankRule): ClassRanking[] {
  if (rule === 'msr') return msrRankAll(entries);
  const byClass = new Map<string, SlEntry[]>();
  for (const e of entries) byClass.set(e.className, [...(byClass.get(e.className) ?? []), e]);
  return [...byClass].map(([name, list]) => standardRankClass(name, list));
}
