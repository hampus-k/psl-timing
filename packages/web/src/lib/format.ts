import type { RacerId } from '@psl/core';
import type { Bracket, LaneResult } from '@psl/psl';
import { formatSeconds, timeOfDay } from '@psl/core';

export { timeOfDay };

export const sec = (us: number, d: 2 | 3 = 3) => formatSeconds(us, d);
export const plus = (us: number, d: 2 | 3 = 3) => `+${formatSeconds(us, d)}`;
/** Svenskt decimalkomma för text, t.ex. "0,50 s". */
export const secSv = (us: number, d: 2 | 3 = 2) => `${formatSeconds(us, d).replace('.', ',')} s`;

export function racerName(b: Bracket | null, id: RacerId | null | undefined, style: 'full' | 'short' = 'full'): string {
  if (!b || !id) return '—';
  const r = b.racers[id];
  if (!r) return '?';
  return style === 'full' ? `${r.firstName} ${r.lastName}`.trim() : `${r.bib} ${r.lastName}`;
}

export function resultText(r: LaneResult, other: LaneResult): { text: string; tone: 'win' | 'lose' | 'status' | 'none' } {
  if (r.status !== 'OK') return { text: r.status, tone: 'status' };
  if (r.finishUs === undefined) return { text: '—', tone: 'none' };
  if (other.status !== 'OK') return { text: 'I mål', tone: 'win' };
  if (other.finishUs === undefined) return { text: 'I mål', tone: 'none' };
  const d = r.finishUs - other.finishUs;
  return d <= 0 ? { text: '0.000', tone: 'win' } : { text: plus(d), tone: 'lose' };
}

export const laneLabel = { red: 'Röd bana', blue: 'Blå bana' } as const;
