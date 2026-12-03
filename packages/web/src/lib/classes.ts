import type { Bracket, Heat, Racer, ScheduledRun } from '@psl/core';
import { getHeat, roundCount, roundName } from '@psl/core';
import type { Snapshot } from '@psl/server';

/** "Åttondelsfinal 3", "Final", "Lilla finalen". */
export function heatName(b: Bracket, h: Heat): string {
  if (h.bronze) return 'Lilla finalen';
  if (h.round === roundCount(b.size) - 1) return 'Final';
  return `${roundName(b.size, h.round)}, par ${h.index + 1}`;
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

/** Heat i hela tävlingen: totalt antal (utan walk over) och hur många som är klara. */
export function progress(s: Snapshot | null): { total: number; done: number } {
  if (!s) return { total: 0, done: 0 };
  const heats = new Map<number, { classId: string; heatId: string }>();
  for (const r of s.schedule) heats.set(r.heatNo, { classId: r.classId, heatId: r.heatId });
  let done = 0;
  for (const { classId, heatId } of heats.values()) {
    const h = bracketOf(s, classId)?.heats.find(x => x.id === heatId);
    if (h?.runs[1] || h?.winner) done++;
  }
  return { total: heats.size, done };
}
