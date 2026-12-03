/**
 * Anmälningslistan före rankingen: flera filer, handinlagda åkare och nummerlappar.
 */
import type { BibSeries, SlEntry, SlRun } from '@psl/core';
import { nextFreeBib } from '@psl/core';
import type { ImportedRacer } from './import';
import { parseRunTime } from './import';

const DNS: SlRun = { status: 'DNS' };

/** Startlista (utan SL-tider) → anmälningar. Startnumret blir både nummerlapp och lottningsnummer. */
export function startlistToEntries(racers: readonly ImportedRacer[], idPrefix: string, source: string): SlEntry[] {
  return racers.map(r => ({
    id: `${idPrefix}${r.bib}`, bib: r.bib, slBib: r.bib, source,
    firstName: r.firstName, lastName: r.lastName, club: r.club, className: r.className || 'Klass',
    run1: DNS, run2: DNS, psl: true,
  }));
}

export interface Renumbered { name: string; source?: string; from: number; to: number | null }

/**
 * Lägg till åkare från en ny fil. Ett startnummer som redan används får nästa
 * lediga nummer ur serierna (SL-numret sparas för lottningen).
 */
export function mergeEntries(existing: readonly SlEntry[], incoming: readonly SlEntry[], series: BibSeries): { entries: SlEntry[]; renumbered: Renumbered[] } {
  const used = new Set(existing.map(e => e.bib));
  const out = [...existing];
  const renumbered: Renumbered[] = [];
  for (const e of incoming) {
    if (!used.has(e.bib)) { used.add(e.bib); out.push(e); continue; }
    const to = nextFreeBib(series, used);
    renumbered.push({ name: `${e.firstName} ${e.lastName}`, source: e.source, from: e.bib, to });
    if (to !== null) { used.add(to); out.push({ ...e, bib: to }); }
    else out.push(e); // serierna slut: krocken visas och måste rättas för hand
  }
  return { entries: out, renumbered };
}

/** Klasser som finns i mer än en fil. */
export function classesInSeveralFiles(entries: readonly SlEntry[]): string[] {
  const src = new Map<string, Set<string>>();
  for (const e of entries) if (!e.manual) src.set(e.className, (src.get(e.className) ?? new Set()).add(e.source ?? ''));
  return [...src].filter(([, s]) => s.size > 1).map(([c]) => c);
}

export interface ManualInput { firstName: string; lastName: string; club: string; className: string; bib: number; run1?: string; run2?: string }

export function manualEntry(id: string, m: ManualInput): SlEntry {
  const run = (t?: string): SlRun => { const us = parseRunTime(t); return us ? { status: 'OK', timeUs: us } : DNS; };
  return {
    id, bib: m.bib, manual: true, psl: true,
    firstName: m.firstName.trim(), lastName: m.lastName.trim(), club: m.club.trim(), className: m.className.trim(),
    run1: run(m.run1), run2: run(m.run2),
  };
}

/**
 * Nya nummerlappar ur serierna för alla med i parallellen, i den ordning de ges
 * (klassordning och ranking). Övriga behåller sina nummer om de inte krockar.
 */
export function assignBibs(entries: readonly SlEntry[], orderedIds: readonly string[], series: BibSeries): { entries: SlEntry[]; missing: number } {
  const next = new Map<string, number>();
  const used = new Set<number>();
  let missing = 0;
  for (const id of orderedIds) {
    const b = nextFreeBib(series, used);
    if (b === null) { missing++; continue; }
    used.add(b); next.set(id, b);
  }
  return { entries: entries.map(e => (next.has(e.id) ? { ...e, bib: next.get(e.id)! } : e)), missing };
}
