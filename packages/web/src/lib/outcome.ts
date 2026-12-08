/**
 * Vem vann åket, och i åk 2 vem vinner heatet, medan åket väntar på bekräftelse.
 * Samma regler som när åket bekräftas (scoreRun/decideHeat i @psl/core).
 */
import type { Lane, RunRecord, RunView } from '@psl/psl';
import { formatSeconds } from '@psl/core';
import { decideHeat, getHeat, scoreRun, seedOf, NO_RACER } from '@psl/psl';
import type { Snapshot } from '@psl/server';
import { bracketOf } from './classes';

export interface Outcome {
  /** Vann åket (null om oavgjort, jury behövs eller åket inte klart). */
  runWinner: Lane | null;
  /** Åk 2: vinner heatet om åket bekräftas så här. */
  heatWinner: Lane | null;
  heatReason: string;
  /** Åk 2: sammanlagd differens per bana inklusive påslaget från åk 1. */
  totals: Record<Lane, number> | null;
  /** Ensamåk: åkaren går vidare efter åk 1. */
  solo?: boolean;
}

const NONE: Outcome = { runWinner: null, heatWinner: null, heatReason: '', totals: null };

/** Bana utan åkare i ett ensamåk, annars null. */
export function emptyLane(s: Snapshot | null): Lane | null {
  const c = s?.current;
  if (!c) return null;
  return c.lanes.red === NO_RACER ? 'red' : c.lanes.blue === NO_RACER ? 'blue' : null;
}

/**
 * Åk 2: påslaget från åk 1 per bana (618.1, 618.24). Förloraren i åk 1 har
 * differensen (högst tidspåslaget); fel eller fall i åk 1 ger hela tidspåslaget.
 * Null i åk 1 eller om åk 1 saknas.
 */
export function carryOver(s: Snapshot | null): Record<Lane, number> | null {
  const c = s?.current;
  if (!c || c.slot.runIndex !== 1) return null;
  const b = bracketOf(s, c.slot.classId);
  if (!b) return null;
  const run1 = getHeat(b, c.slot.heatId).runs[0];
  if (!run1) return null;
  try {
    const sc = scoreRun(run1, 0, b.penaltyUs);
    return { red: sc.diffUs[c.lanes.red] ?? 0, blue: sc.diffUs[c.lanes.blue] ?? 0 };
  } catch {
    return null;
  }
}

export function outcome(s: Snapshot | null): Outcome {
  const c = s?.current;
  if (!c || c.view.phase !== 'both-finished') return NONE;
  const b = bracketOf(s, c.slot.classId);
  if (!b) return NONE;
  const empty = emptyLane(s);
  if (empty) {
    const lane: Lane = empty === 'red' ? 'blue' : 'red';
    return { runWinner: lane, heatWinner: lane, heatReason: 'Ensamåk (618.10)', totals: null, solo: true };
  }
  const run: RunRecord = { red: c.lanes.red, blue: c.lanes.blue, redResult: c.view.red, blueResult: c.view.blue };
  const laneOf = (id: string | null | undefined): Lane | null => (id === c.lanes.red ? 'red' : id === c.lanes.blue ? 'blue' : null);
  try {
    const sc = scoreRun(run, c.slot.runIndex, b.penaltyUs);
    const runWinner = laneOf(sc.winner);
    if (c.slot.runIndex === 0) return { runWinner, heatWinner: null, heatReason: '', totals: null };
    const h = getHeat(b, c.slot.heatId);
    if (!h.top || !h.bottom || !h.runs[0]) return { runWinner, heatWinner: null, heatReason: '', totals: null };
    const d = decideHeat(h.top, h.bottom, [h.runs[0], run], b.penaltyUs, id => seedOf(b, id));
    const totals = { red: d.totals[c.lanes.red] ?? 0, blue: d.totals[c.lanes.blue] ?? 0 };
    return d.decided ? { runWinner, heatWinner: laneOf(d.winner), heatReason: d.reason, totals } : { runWinner, heatWinner: null, heatReason: '', totals };
  } catch {
    return NONE;
  }
}

/** Etikett för vinnarbanan. */
export function winLabel(o: Outcome, lane: Lane, runIndex: 0 | 1): string {
  if (o.solo) return o.runWinner === lane ? 'Går vidare' : '';
  if (runIndex === 1 && o.heatWinner === lane) return 'Vinner matchen';
  if (o.runWinner === lane) return runIndex === 0 ? 'Vann åk 1' : 'Vann åk 2';
  return '';
}

const f3 = (us: number) => formatSeconds(us, 3);

/** Text om påslaget från åk 1 för en bana (åk 2). */
export function carryText(carry: Record<Lane, number> | null, lane: Lane): string {
  if (!carry) return '';
  return carry[lane] > 0 ? `Påslag från åk 1: +${f3(carry[lane]).replace('.', ',')} s` : 'Inget påslag från åk 1';
}

/**
 * Åk 2 när båda har tid: stora siffran blir sammanlagd differens inklusive påslag
 * (det som avgör heatet, 618.1), med åk 2 och påslaget som detalj.
 */
export function run2Total(o: Outcome, carry: Record<Lane, number> | null, lane: Lane, v: RunView):
  { big: string; tone: 'win' | 'lose'; detail: string } | null {
  if (!o.totals || !carry || v.red.finishUs === undefined || v.blue.finishUs === undefined) return null;
  if (v.red.status !== 'OK' || v.blue.status !== 'OK') return null;
  const min = Math.min(o.totals.red, o.totals.blue);
  const net = o.totals[lane] - min;
  const other: Lane = lane === 'red' ? 'blue' : 'red';
  const d2 = v[lane].finishUs! - v[other].finishUs!;
  const run2 = d2 <= 0 ? '0.000' : `+${f3(d2)}`;
  return {
    big: net === 0 ? '0.000' : `+${f3(net)}`,
    tone: net === 0 ? 'win' : 'lose',
    detail: `Åk 2 ${run2} · påslag +${f3(carry[lane])}`,
  };
}
