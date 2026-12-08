import type { Racer } from '@psl/core';
import type { Bracket, Heat, ScheduledRun } from '@psl/psl';
import { getHeat, roundCount, roundName } from '@psl/psl';
import type { Snapshot } from '@psl/server';

/** "Åttondelsfinal 3", "Final", "Lilla finalen". */
export function heatName(b: Bracket, h: Heat): string {
  if (h.bronze) return 'Lilla finalen';
  if (h.round === roundCount(b.size) - 1) return 'Final';
  return `${roundName(b.size, h.round)}, match ${h.index + 1}`;
}

export function bracketOf(s: Snapshot | null, classId: string): Bracket | null {
  return s?.classes.find(c => c.id === classId)?.bracket ?? null;
}

export function classNameOf(s: Snapshot | null, classId: string): string {
  return s?.classes.find(c => c.id === classId)?.name ?? classId;
}

/** Visa klassnamnet bara när tävlingen har flera klasser. */
export const multiClass = (s: Snapshot | null) => (s?.classes.length ?? 0) > 1;

export function racerById(s: Snapshot | null, id: string | null | undefined): Racer | null {
  if (!s || !id) return null;
  for (const c of s.classes) { const r = c.bracket.racers[id]; if (r) return r; }
  return null;
}

/** "D 15-16 · Åttondelsfinal 3" för ett åk i schemat. */
export function slotLabel(s: Snapshot | null, slot: ScheduledRun): string {
  const b = bracketOf(s, slot.classId);
  if (!b) return '';
  const h = getHeat(b, slot.heatId);
  return multiClass(s) ? `${classNameOf(s, slot.classId)} · ${heatName(b, h)}` : heatName(b, h);
}

/**
 * Heat i hela tävlingen (ett heat = ett åk): totalt antal och hur många som är körda.
 * Walk over räknas inte. Ensamåk är ett heat; dess åk 2 utgår och räknas inte.
 */
export function progress(s: Snapshot | null): { total: number; done: number } {
  if (!s) return { total: 0, done: 0 };
  let total = 0, done = 0;
  for (const r of s.schedule) {
    const h = bracketOf(s, r.classId)?.heats.find(x => x.id === r.heatId);
    if (!h || h.walkover || (h.solo && r.runIndex === 1)) continue;
    total++;
    if (h.runs[r.runIndex]) done++;
  }
  return { total, done };
}
