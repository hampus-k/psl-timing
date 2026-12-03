/**
 * Resultatlista enligt 618.29 och 618.25.
 *
 * - Plats 1–4 avgörs i final och lilla final.
 * - Lika i final eller lilla final: samma placering, högst startnummer listas först (618.25).
 * - Utslagna i samma omgång rangordnas inbördes på lägst sammanlagd differens
 *   (åktid används när den mäts; här finns bara differens). Den som bara har tid
 *   i ett åk rankas efter dem med tid i båda, och DNF/DSQ räknas som DNS (618.29).
 */
import type { RacerId } from './types.js';
import { type Bracket, type Heat, roundCount, roundName } from './bracket.js';
import { scoreRun } from './rules.js';

export interface RankingRow {
  place: number;
  racerId: RacerId;
  bib: number;
  name: string;
  club: string;
  /** Omgången där åkaren slogs ut, eller "Final"/"Lilla finalen". */
  stage: string;
  /** Sammanlagd differens i heatet där placeringen avgjordes (µs). */
  totalUs: number | null;
}

function loserStats(b: Bracket, h: Heat, id: RacerId): { total: number; timedRuns: number } {
  let total = 0, timedRuns = 0;
  h.runs.forEach((run, i) => {
    if (!run) return;
    const s = scoreRun(run, i as 0 | 1, b.penaltyUs);
    total += s.diffUs[id] ?? 0;
    const res = run.red === id ? run.redResult : run.blueResult;
    if (res.status === 'OK') timedRuns++;
  });
  return { total, timedRuns };
}

export function ranking(b: Bracket): RankingRow[] {
  const rounds = roundCount(b.size);
  const rows: RankingRow[] = [];
  const row = (place: number, id: RacerId, stage: string, totalUs: number | null): RankingRow => {
    const r = b.racers[id]!;
    return { place, racerId: id, bib: r.bib, name: `${r.firstName} ${r.lastName}`, club: r.club, stage, totalUs };
  };
  const tieAtTop = (h: Heat) => h.reason.startsWith('Helt lika');
  const bibOf = (id: RacerId) => b.racers[id]!.bib;

  const final = b.heats.find(h => !h.bronze && h.round === rounds - 1);
  if (final?.winner) {
    if (final.loser && tieAtTop(final)) {
      const [x, y] = [final.winner, final.loser].sort((p, q) => bibOf(q) - bibOf(p));
      rows.push(row(1, x!, 'Final', 0), row(1, y!, 'Final', 0));
    } else {
      rows.push(row(1, final.winner, 'Final', 0));
      if (final.loser) rows.push(row(2, final.loser, 'Final', loserStats(b, final, final.loser).total));
    }
  }
  const bronze = b.heats.find(h => h.bronze);
  if (bronze?.winner && !bronze.loser) rows.push(row(3, bronze.winner, 'Lilla finalen', 0));
  if (bronze?.winner && bronze.loser) {
    if (tieAtTop(bronze)) {
      const [x, y] = [bronze.winner, bronze.loser].sort((p, q) => bibOf(q) - bibOf(p));
      rows.push(row(3, x!, 'Lilla finalen', 0), row(3, y!, 'Lilla finalen', 0));
    } else {
      rows.push(row(3, bronze.winner, 'Lilla finalen', 0), row(4, bronze.loser, 'Lilla finalen', loserStats(b, bronze, bronze.loser).total));
    }
  }

  for (let rd = rounds - 3; rd >= 0; rd--) {
    const firstPlace = (b.size >> (rd + 1)) + 1; // 5, 9, 17
    const losers = b.heats
      .filter(h => !h.bronze && h.round === rd && h.loser)
      .map(h => ({ id: h.loser!, ...loserStats(b, h, h.loser!) }));
    const cat = (x: { timedRuns: number }) => (x.timedRuns >= 2 ? 0 : x.timedRuns === 1 ? 1 : 2);
    losers.sort((x, y) => cat(x) - cat(y) || x.total - y.total || bibOf(x.id) - bibOf(y.id));
    let place = firstPlace;
    losers.forEach((x, i) => {
      const prev = losers[i - 1];
      if (prev && !(cat(prev) === cat(x) && prev.total === x.total)) place = firstPlace + i;
      rows.push(row(place, x.id, roundName(b.size, rd), x.total));
    });
  }
  return rows;
}
