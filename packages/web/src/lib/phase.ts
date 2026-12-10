import { isForerunner } from '@psl/alpine';
import type { Snapshot } from '@psl/server';

/**
 * Tävlingens faser (Hampus 2026-12-10, efter SSF Timings före/under/efter):
 * Förbered → Kör → Efter. Menyn visar faserna och sidorna i den valda fasen.
 */
export type Phase = 'forbered' | 'kor' | 'efter';
export const PHASES: readonly Phase[] = ['forbered', 'kor', 'efter'];
export const PHASE_NAME: Record<Phase, string> = { forbered: 'Förbered', kor: 'Kör', efter: 'Efter' };

/** Fasen tävlingen är i: förberedd (lottad eller med stegar) räknas som Kör, alla åk/heat klara som Efter. */
export function phaseOf(s: Snapshot | null | undefined): Phase {
  if (!s) return 'forbered';
  const a = s.alpine;
  if (a) {
    const racers = a.setup.racers.filter(r => !r.struck);
    if (!racers.length || !racers.every(r => r.bib > 0)) return 'forbered';
    if (a.run === 0) return 'kor';
    if (a.run < a.setup.runs || a.queue.length || a.course.length) return 'kor';
    const total = a.rides.filter(r => r.run === a.run && !isForerunner(r.racerId)).length;
    const done = a.done.filter(d => d.run === a.run && !isForerunner(d.racerId)).length;
    return total > 0 && done >= total ? 'efter' : 'kor';
  }
  if (!s.schedule.length) return 'forbered';
  return s.classes.length > 0 && s.classes.every(c => c.done) ? 'efter' : 'kor';
}

export type TabStatus = { ok: boolean; count?: number };
/** Bock eller utropstecken (och antal) på Förbereds flikar, från det som är sparat på servern. */
export function prepStatus(s: Snapshot | null | undefined): Record<string, TabStatus> {
  if (!s) return {};
  const a = s.alpine;
  if (a) {
    const racers = a.setup.racers.filter(r => !r.struck);
    return {
      start: { ok: !!a.setup.name.trim() },
      anmalda: { ok: racers.length > 0, count: racers.length },
      klasser: { ok: a.setup.classes.length > 0, count: a.setup.classes.length },
      lottning: { ok: racers.length > 0 && racers.every(r => r.bib > 0) },
    };
  }
  if (!s.schedule.length) return {};
  return { start: { ok: true }, anmalda: { ok: true }, ranking: { ok: true }, klassordning: { ok: true, count: s.classes.length } };
}
