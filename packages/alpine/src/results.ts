/**
 * Resultatlistor per klass: åk 1, åk 2 och totalt.
 *
 * - Åktiden trunkeras till hundradelar per åk och totaltiden är summan av de
 *   trunkerade åktiderna (§ 634.1, § 635.3).
 * - Lika tid ger samma placering; den med högst startnummer står först (§ 637.3).
 * - Klasser utan placering (U8) sorteras på startnummer eller namn och får
 *   ingen placering och inget efter-tid.
 */
import type { RacerId } from '@psl/core';
import { effectiveStatus } from './draw.js';
import { runTimeUs } from './race.js';
import type { AlpineClass, AlpineRacer, AlpineSetup, Ride, RideStatus, RunNo } from './types.js';

export type ListId = RunNo | 'total';

export interface ResultRow {
  racer: AlpineRacer;
  /** Placering; saknas för ej klara, DNF/DSQ/DNS och klasser utan placering. */
  rank?: number;
  run1Us: number | null;
  run2Us: number | null;
  /** Tiden för listan (åktid eller totaltid). */
  timeUs: number | null;
  /** Efter klassens ledare. */
  behindUs?: number;
  /** null = inte klar. */
  status: RideStatus | null;
  /** Åket där status sattes (för DNF/DSQ/DNS i totallistan). */
  statusRun?: RunNo;
  dsqReason?: string;
}

export interface ClassResult {
  cls: AlpineClass;
  rows: ResultRow[];
}

const STATUS_ORDER: Record<string, number> = { OK: 0, pending: 1, DNF: 2, DSQ: 3, DNS: 4 };

export function classResults(setup: AlpineSetup, rides: readonly Ride[], list: ListId): ClassResult[] {
  const r1 = new Map<RacerId, Ride>(), r2 = new Map<RacerId, Ride>();
  for (const r of rides) (r.run === 1 ? r1 : r2).set(r.racerId, r);
  const known = new Set(setup.classes.map(c => c.id));
  const classes = setup.classes.slice();
  if (setup.racers.some(r => !known.has(r.classId))) classes.push({ id: '?', name: 'Utan klass', resultMode: 'ranked', unrankedSort: 'bib' });
  return classes.map(cls => {
    const racers = setup.racers.filter(r => !r.struck && (cls.id === '?' ? !known.has(r.classId) : r.classId === cls.id));
    const rows = racers.map(racer => row(racer, r1.get(racer.id), r2.get(racer.id), list, setup.runs));
    return { cls, rows: order(rows, cls) };
  });
}

function row(racer: AlpineRacer, a: Ride | undefined, b: Ride | undefined, list: ListId, runs: 1 | 2): ResultRow {
  const run1Us = effectiveStatus(a) === 'OK' ? runTimeUs(a) : null;
  const run2Us = effectiveStatus(b) === 'OK' ? runTimeUs(b) : null;
  const base = { racer, run1Us, run2Us };
  if (list === 1 || list === 2) {
    const r = list === 1 ? a : b;
    const st = effectiveStatus(r);
    return { ...base, timeUs: list === 1 ? run1Us : run2Us, status: st, ...(st && st !== 'OK' ? { statusRun: list } : {}), ...(r?.dsqReason ? { dsqReason: r.dsqReason } : {}) };
  }
  const s1 = effectiveStatus(a), s2 = runs === 2 ? effectiveStatus(b) : 'OK';
  for (const [s, r, n] of [[s1, a, 1], [s2, b, 2]] as const) {
    if (s && s !== 'OK') return { ...base, timeUs: null, status: s, statusRun: n, ...(r?.dsqReason ? { dsqReason: r.dsqReason } : {}) };
  }
  if (s1 === 'OK' && s2 === 'OK' && run1Us !== null && (runs === 1 || run2Us !== null)) {
    return { ...base, timeUs: run1Us + (runs === 2 ? run2Us! : 0), status: 'OK' };
  }
  return { ...base, timeUs: null, status: null };
}

function order(rows: ResultRow[], cls: AlpineClass): ResultRow[] {
  const st = (r: ResultRow) => STATUS_ORDER[r.status ?? 'pending']!;
  if (cls.resultMode === 'unranked') {
    const byName = (a: ResultRow, b: ResultRow) =>
      a.racer.lastName.localeCompare(b.racer.lastName, 'sv') || a.racer.firstName.localeCompare(b.racer.firstName, 'sv') || a.racer.bib - b.racer.bib;
    return rows.slice().sort(cls.unrankedSort === 'name' ? byName : (a, b) => a.racer.bib - b.racer.bib);
  }
  const sorted = rows.slice().sort((a, b) =>
    st(a) - st(b)
    || (a.status === 'OK' ? a.timeUs! - b.timeUs! || b.racer.bib - a.racer.bib : a.racer.bib - b.racer.bib));
  const best = sorted[0]?.status === 'OK' ? sorted[0].timeUs! : null;
  let rank = 0, prev: number | null = null;
  sorted.forEach((r, i) => {
    if (r.status !== 'OK') return;
    if (r.timeUs !== prev) { rank = i + 1; prev = r.timeUs; }
    r.rank = rank;
    r.behindUs = r.timeUs! - best!;
  });
  return sorted;
}

/**
 * Ta bort tiderna för klasser utan placering, för allt som visas utåt
 * (speaker, live, resultat för publiken). Status och startordning finns kvar.
 */
export function hideUnrankedTimes(setup: AlpineSetup, rides: readonly Ride[]): Ride[] {
  const hidden = new Set(setup.classes.filter(c => c.resultMode === 'unranked').map(c => c.id));
  if (!hidden.size) return rides.slice();
  const cls = new Map(setup.racers.map(r => [r.id, r.classId]));
  return rides.map(r => {
    if (!hidden.has(cls.get(r.racerId) ?? '')) return r;
    const { startUs: _s, finishUs: _f, manualUs: _m, ...rest } = r;
    // Starttiden behålls inte; rullande tid visas inte heller för dessa klasser.
    return { ...rest, splits: r.splits.map(() => null), hidden: true };
  });
}

/** Klassnamn som ska vara utan placering som standard (U8 och yngre). */
export function defaultResultMode(className: string): 'ranked' | 'unranked' {
  const m = /(?:^|[^0-9])(?:U|[DHFPM]\s*)?(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?(?:$|[^0-9])/i.exec(className);
  if (/\bU\s*([4-8])\b/i.test(className)) return 'unranked';
  if (m) {
    const hi = Number(m[2] ?? m[1]);
    if (hi <= 8) return 'unranked';
  }
  return 'ranked';
}
