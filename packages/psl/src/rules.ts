/**
 * Poängräkning per åk och heat enligt SSF:s alpina tävlingsregler § 618 (okt 2025).
 *
 * Sammanfattning:
 *  - Åk 1: segraren kan vinna med högst tidspåslaget (618.1). Fall, förseelse
 *    eller sen start ger tidspåslaget (618.9, 618.24, 618.28).
 *  - Åk 2: förseelse, fall eller sen start förlorar heatet (618.9, 618.24, 618.26).
 *  - Lägst summa differens efter två åk vinner (618.1).
 *  - Lika: vinnaren av åk 2, sedan lägst startnummer (618.25).
 *  - Båda ur i åk 1: juryn avgör (sist fel / längst i banan) (618.27).
 *  - Båda ur i åk 2: resultatet från åk 1 gäller, lika → juryn (618.27).
 */
import type { RacerId } from '@psl/core';
import type { Lane, LaneResult, RunRecord } from './types.js';
import { otherLane } from './types.js';

export interface RunScore {
  /** Differens i µs per åkare (0 för åkets vinnare). */
  diffUs: Record<RacerId, number>;
  /** Åkets vinnare, null vid exakt lika måltid. */
  winner: RacerId | null;
  /** Åk 2: åkaren som förlorar heatet direkt. */
  losesHeat: RacerId | null;
  /** Åk 2: båda ur, resultatet från åk 1 ska gälla. */
  bothOutRun2: boolean;
  /** Juryns beslut behövs innan åket kan räknas. */
  needsJury: boolean;
}

const ok = (r: LaneResult) => r.status === 'OK';

function laneOf(run: RunRecord, lane: Lane): { id: RacerId; res: LaneResult } {
  return lane === 'red' ? { id: run.red, res: run.redResult } : { id: run.blue, res: run.blueResult };
}

function assertFinish(r: LaneResult, lane: Lane): number {
  if (r.finishUs === undefined) throw new Error(`Måltid saknas för ${lane} bana med status OK`);
  return r.finishUs;
}

/**
 * Räkna ett åk. runIndex 0 = åk 1, 1 = åk 2.
 */
export function scoreRun(run: RunRecord, runIndex: 0 | 1, penaltyUs: number): RunScore {
  const R = laneOf(run, 'red');
  const B = laneOf(run, 'blue');
  const score: RunScore = { diffUs: { [R.id]: 0, [B.id]: 0 }, winner: null, losesHeat: null, bothOutRun2: false, needsJury: false };

  if (ok(R.res) && ok(B.res)) {
    const tR = assertFinish(R.res, 'red');
    const tB = assertFinish(B.res, 'blue');
    const d = Math.abs(tR - tB);
    const capped = runIndex === 0 ? Math.min(d, penaltyUs) : d;
    if (tR < tB) { score.winner = R.id; score.diffUs[B.id] = capped; }
    else if (tB < tR) { score.winner = B.id; score.diffUs[R.id] = capped; }
    return score;
  }

  const out: Lane[] = (['red', 'blue'] as Lane[]).filter(l => !ok(laneOf(run, l).res));

  if (out.length === 1) {
    const loser = laneOf(run, out[0]!);
    const winner = laneOf(run, otherLane(out[0]!));
    score.winner = winner.id;
    if (runIndex === 0) score.diffUs[loser.id] = penaltyUs;
    else score.losesHeat = loser.id;
    return score;
  }

  // Båda ur.
  if (runIndex === 1) {
    score.bothOutRun2 = true; // åk 1 avgör (618.27); juryn bara om åk 1 var lika
    return score;
  }
  if (!run.juryWinner) { score.needsJury = true; return score; }
  const w = laneOf(run, run.juryWinner);
  const l = laneOf(run, otherLane(run.juryWinner));
  score.winner = w.id;
  score.diffUs[l.id] = penaltyUs;
  return score;
}

export type HeatDecision =
  | { decided: false; needsJury: boolean; totals: Record<RacerId, number> }
  | { decided: true; winner: RacerId; loser: RacerId; totals: Record<RacerId, number>; reason: string };

/**
 * Avgör ett heat utifrån bekräftade åk.
 * `bibOf` behövs för sista utslagsregeln (lägst startnummer vinner).
 */
export function decideHeat(
  a: RacerId,
  b: RacerId,
  runs: readonly (RunRecord | null | undefined)[],
  penaltyUs: number,
  bibOf: (id: RacerId) => number,
): HeatDecision {
  const totals: Record<RacerId, number> = { [a]: 0, [b]: 0 };
  const scores: RunScore[] = [];
  for (let i = 0; i < 2; i++) {
    const run = runs[i];
    if (!run) break;
    const s = scoreRun(run, i as 0 | 1, penaltyUs);
    if (s.needsJury) return { decided: false, needsJury: true, totals };
    scores.push(s);
    totals[a] = (totals[a] ?? 0) + (s.diffUs[a] ?? 0);
    totals[b] = (totals[b] ?? 0) + (s.diffUs[b] ?? 0);
  }
  const done = (winner: RacerId, reason: string): HeatDecision =>
    ({ decided: true, winner, loser: winner === a ? b : a, totals, reason });

  const s2 = scores[1];
  if (!s2) return { decided: false, needsJury: false, totals };

  if (s2.losesHeat) return done(s2.losesHeat === a ? b : a, 'Motståndaren gjorde fel i åk 2 (618.24)');

  if (s2.bothOutRun2) {
    const s1 = scores[0]!;
    if (s1.winner) return done(s1.winner, 'Båda ur i åk 2, åk 1 avgör (618.27)');
    const run2 = runs[1]!;
    if (!run2.juryWinner) return { decided: false, needsJury: true, totals };
    return done(run2.juryWinner === 'red' ? run2.red : run2.blue, 'Båda ur i åk 2, lika i åk 1, juryn: längst i banan (618.27)');
  }

  const ta = totals[a]!, tb = totals[b]!;
  if (ta !== tb) return done(ta < tb ? a : b, 'Lägst sammanlagd differens (618.1)');
  if (s2.winner) return done(s2.winner, 'Lika differens, vinnaren av åk 2 (618.25)');
  return done(bibOf(a) < bibOf(b) ? a : b, 'Helt lika, lägst startnummer (618.25)');
}
