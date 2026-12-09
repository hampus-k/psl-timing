/**
 * Anmälningslistan före rankingen: flera filer och handinlagda åkare.
 * Nummerlapparna i parallellen delas ut efter rankingen (numberByRanking i @psl/core).
 */
import type { SlEntry, SlRun } from '@psl/psl';
import type { ImportedRacer } from './import';
import { parseCellRunTime } from './import';

const DNS: SlRun = { status: 'DNS' };

/** Startlista (utan SL-tider) → anmälningar. Startnumret blir både nummerlapp och lottningsnummer. */
export function startlistToEntries(racers: readonly ImportedRacer[], idPrefix: string, source: string): SlEntry[] {
  return racers.map(r => ({
    id: `${idPrefix}${r.bib}`, bib: r.bib, slBib: r.bib, source,
    firstName: r.firstName, lastName: r.lastName, club: r.club, className: r.className || 'Klass',
    run1: DNS, run2: DNS, psl: true,
  }));
}

/** Startnummer som finns i mer än en fil (gäller bara när man stryker via startnummer). */
export function sharedNumbers(entries: readonly SlEntry[]): number[] {
  const seen = new Map<number, number>();
  for (const e of entries) if (!e.manual) seen.set(e.bib, (seen.get(e.bib) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([b]) => b).sort((a, b) => a - b);
}

/** Klasser som finns i mer än en fil. */
export function classesInSeveralFiles(entries: readonly SlEntry[]): string[] {
  const src = new Map<string, Set<string>>();
  for (const e of entries) if (!e.manual) src.set(e.className, (src.get(e.className) ?? new Set()).add(e.source ?? ''));
  return [...src].filter(([, s]) => s.size > 1).map(([c]) => c);
}

export interface ManualInput { firstName: string; lastName: string; club: string; className: string; run1?: string; run2?: string }

export function manualEntry(id: string, m: ManualInput): SlEntry {
  const run = (t?: string): SlRun => { const us = parseCellRunTime(t); return us ? { status: 'OK', timeUs: us } : DNS; };
  return {
    id, bib: 0, manual: true, psl: true,
    firstName: m.firstName.trim(), lastName: m.lastName.trim(), club: m.club.trim(), className: m.className.trim(),
    run1: run(m.run1), run2: run(m.run2),
  };
}
