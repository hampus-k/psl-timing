/**
 * Vem vann åket, och i åk 2 vem vinner heatet, medan åket väntar på bekräftelse.
 * Samma regler som när åket bekräftas (scoreRun/decideHeat i @psl/core).
 */
import type { Lane, RunRecord } from '@psl/core';
import { decideHeat, getHeat, scoreRun, seedOf } from '@psl/core';
import type { Snapshot } from '@psl/server';
import { bracketOf } from './classes';

export interface Outcome {
  /** Vann åket (null om oavgjort, jury behövs eller åket inte klart). */
  runWinner: Lane | null;
  /** Åk 2: vinner heatet om åket bekräftas så här. */
  heatWinner: Lane | null;
  heatReason: string;
}

const NONE: Outcome = { runWinner: null, heatWinner: null, heatReason: '' };

export function outcome(s: Snapshot | null): Outcome {
  const c = s?.current;
  if (!c || c.view.phase !== 'both-finished') return NONE;
  const b = bracketOf(s, c.slot.classId);
  if (!b) return NONE;
  const run: RunRecord = { red: c.lanes.red, blue: c.lanes.blue, redResult: c.view.red, blueResult: c.view.blue };
  const laneOf = (id: string | null | undefined): Lane | null => (id === c.lanes.red ? 'red' : id === c.lanes.blue ? 'blue' : null);
  try {
    const sc = scoreRun(run, c.slot.runIndex, b.penaltyUs);
    const runWinner = laneOf(sc.winner);
    if (c.slot.runIndex === 0) return { runWinner, heatWinner: null, heatReason: '' };
    const h = getHeat(b, c.slot.heatId);
    if (!h.top || !h.bottom || !h.runs[0]) return { runWinner, heatWinner: null, heatReason: '' };
    const d = decideHeat(h.top, h.bottom, [h.runs[0], run], b.penaltyUs, id => seedOf(b, id));
    return d.decided ? { runWinner, heatWinner: laneOf(d.winner), heatReason: d.reason } : { runWinner, heatWinner: null, heatReason: '' };
  } catch {
    return NONE;
  }
}

/** Etikett för vinnarbanan. */
export function winLabel(o: Outcome, lane: Lane, runIndex: 0 | 1): string {
  if (runIndex === 1 && o.heatWinner === lane) return 'Vinner heatet';
  if (o.runWinner === lane) return runIndex === 0 ? 'Vann åk 1' : 'Vann åk 2';
  return '';
}
