/**
 * Stege och körordning enligt 618.16–618.22.
 *
 * - Högst 32 åkare, startnummer 1..N = kvalplacering.
 * - Första omgången: nr 1 mot nr N, nr 2 mot nr N-1 ... (summan blir N+1).
 * - Par 1 åker först och par 2 sist; vinnaren i par 1 möter vinnaren i
 *   par 16 osv. Det motsvarar standardseedning: seed 1 överst, seed 2 underst.
 * - Varje omgång: åk 1 för alla heat uppifrån och ned, sedan åk 2 (618.19).
 * - Final: lilla finalen åk 1, finalen åk 1, lilla finalen åk 2, finalen åk 2 (618.22).
 * - Lägst startnummer åker röd bana i åk 1, banorna byts i åk 2 (618.19).
 */
import type { Racer, RacerId } from '@psl/core';
import type { Lane, RunRecord } from './types.js';
import { decideHeat, type HeatDecision } from './rules.js';

export type LadderSize = 4 | 8 | 16 | 32;

export interface Heat {
  id: string;
  round: number;           // 0 = första omgången
  index: number;           // position uppifrån i omgången
  bronze: boolean;         // lilla finalen
  top: RacerId | null;
  bottom: RacerId | null;
  runs: [RunRecord | null, RunRecord | null];
  /** Manuellt banbyte för åk 1 (operatören "Byt bana"). */
  laneSwap: boolean;
  /** Avgjort heat: vinnare och förlorare. */
  winner: RacerId | null;
  loser: RacerId | null;
  reason: string;
  /** Walk over: ingen motståndare och inget åk. */
  walkover: boolean;
  /**
   * Ensamåk: åkaren saknar motståndare men får åka åk 1 ensam (618.10).
   * Åk 2 utgår och åkaren går vidare när åket bekräftats.
   */
  solo?: boolean;
}

export interface Bracket {
  size: LadderSize;
  penaltyUs: number;
  racers: Record<RacerId, Racer>;
  heats: Heat[];
  /** Ensamåk i heat utan motståndare (standard). Av: walk over utan åk. */
  soloRuns?: boolean;
}

export interface BracketOptions {
  size?: LadderSize;
  /** Ensamåk när motståndare saknas. Standard på. */
  soloRuns?: boolean;
}

/** Tom bana i ett ensamåk. */
export const NO_RACER = '' as RacerId;

export function roundCount(size: LadderSize): number {
  return Math.round(Math.log2(size));
}

export function roundName(size: LadderSize, round: number): string {
  const left = size >> round;
  if (left === 2) return 'Final';
  if (left === 4) return 'Semifinal';
  if (left === 8) return 'Kvartsfinal';
  if (left === 16) return 'Åttondelsfinal';
  return 'Sextondelsfinal';
}

/** Seedningsordning uppifrån och ned, t.ex. 8 → [1,8,5,4,3,6,7,2]. */
export function seedOrder(size: number): number[] {
  let seeds = [1, 2];
  while (seeds.length < size) {
    const m = seeds.length * 2 + 1;
    // Varannan vänds så att seed 2 hamnar underst (par 2 åker sist, 618.16).
    seeds = seeds.flatMap((s, i) => (i % 2 === 0 ? [s, m - s] : [m - s, s]));
  }
  return seeds;
}

export function heatId(round: number, index: number): string {
  return `R${round}H${index}`;
}

export function ladderSizeFor(count: number): LadderSize {
  if (count < 2) throw new Error('Minst två åkare krävs');
  if (count > 32) throw new Error('Högst 32 åkare i finalen (618.16)');
  return (count <= 4 ? 4 : count <= 8 ? 8 : count <= 16 ? 16 : 32);
}

export function createBracket(racers: Racer[], penaltyUs: number, opts: LadderSize | BracketOptions = {}): Bracket {
  const o: BracketOptions = typeof opts === 'number' ? { size: opts } : opts;
  const size = o.size;
  const sorted = [...racers].sort((x, y) => (x.rank ?? x.bib) - (y.rank ?? y.bib) || x.bib - y.bib);
  const n = size ?? ladderSizeFor(sorted.length);
  if (sorted.length > n) throw new Error(`${sorted.length} åkare får inte plats i en stege på ${n}`);
  const bibs = new Set<number>();
  for (const r of sorted) {
    if (bibs.has(r.bib)) throw new Error(`Startnummer ${r.bib} finns två gånger`);
    bibs.add(r.bib);
  }
  const b: Bracket = { size: n, penaltyUs, racers: Object.fromEntries(sorted.map(r => [r.id, r])), heats: [], soloRuns: o.soloRuns ?? true };
  const rounds = roundCount(n);
  for (let rd = 0; rd < rounds; rd++) {
    for (let i = 0; i < n >> (rd + 1); i++) b.heats.push(newHeat(rd, i, false));
  }
  if (rounds >= 2) b.heats.push(newHeat(rounds - 1, 1, true));

  // Seed = position i sorterad lista (ranking eller startnummer, kan ha luckor).
  const bySeed = new Map(sorted.map((r, i) => [i + 1, r.id] as const));
  const order = seedOrder(n);
  for (let i = 0; i < n / 2; i++) {
    const h = getHeat(b, heatId(0, i));
    h.top = bySeed.get(order[2 * i]!) ?? null;
    h.bottom = bySeed.get(order[2 * i + 1]!) ?? null;
    if (!h.top && h.bottom) { h.top = h.bottom; h.bottom = null; }
    normalize(b, h);
  }
  // Ensamma i första omgången: ensamåk i åk 1, eller walk over om ensamåk är avstängt (618.10).
  for (let i = 0; i < n / 2; i++) resolveWalkover(b, getHeat(b, heatId(0, i)));
  return b;
}

function newHeat(round: number, index: number, bronze: boolean): Heat {
  return {
    id: bronze ? 'BRONZE' : heatId(round, index), round, index, bronze,
    top: null, bottom: null, runs: [null, null], laneSwap: false,
    winner: null, loser: null, reason: '', walkover: false,
  };
}

export function getHeat(b: Bracket, id: string): Heat {
  const h = b.heats.find(x => x.id === id);
  if (!h) throw new Error(`Okänt heat ${id}`);
  return h;
}

function resolveWalkover(b: Bracket, h: Heat): void {
  if (h.winner || h.walkover || h.runs[0]) return;
  const present = [h.top, h.bottom].filter((x): x is RacerId => x !== null);
  if (present.length === 1 && feedersDone(b, h)) {
    if (!h.top) { h.top = h.bottom; h.bottom = null; }
    if (b.soloRuns !== false) { h.solo = true; return; }
    h.winner = present[0]!; h.walkover = true; h.reason = 'Saknar motståndare (618.10)';
    advance(b, h);
  } else if (present.length === 0 && feedersDone(b, h)) {
    h.walkover = true; h.reason = 'Tom match';
    advance(b, h);
  }
}

/** Har båda heaten som matar detta heat avgjorts? */
function feedersDone(b: Bracket, h: Heat): boolean {
  if (h.round === 0) return true;
  return [0, 1].every(k => {
    const f = getHeat(b, heatId(h.round - 1, h.bronze ? k : h.index * 2 + k));
    return f.walkover || f.winner !== null;
  });
}

/** Seedningsvärde: ranking om den finns, annars startnummer. Lägst är bäst. */
export function seedOf(b: Bracket, id: RacerId): number {
  const r = b.racers[id];
  if (!r) throw new Error(`Okänd åkare ${id}`);
  return r.rank ?? r.bib;
}

/** Bäst seedad överst (används för banval i åk 1). */
function normalize(b: Bracket, h: Heat): void {
  if (h.top && h.bottom && seedOf(b, h.bottom) < seedOf(b, h.top)) [h.top, h.bottom] = [h.bottom, h.top];
}

function advance(b: Bracket, h: Heat): void {
  const rounds = roundCount(b.size);
  if (h.bronze) return;
  if (h.round + 1 < rounds) {
    const next = getHeat(b, heatId(h.round + 1, h.index >> 1));
    if (h.index % 2 === 0) next.top = h.winner; else next.bottom = h.winner;
    normalize(b, next);
    resolveWalkover(b, next);
  }
  if (h.round === rounds - 2) {
    const br = b.heats.find(x => x.bronze);
    if (br) {
      if (h.index === 0) br.top = h.loser; else br.bottom = h.loser;
      normalize(b, br);
      resolveWalkover(b, br);
    }
  }
}

/** Åkarna i respektive bana för ett åk. */
export function lanesFor(b: Bracket, h: Heat, runIndex: 0 | 1): Record<Lane, RacerId> {
  if (h.solo && h.top) {
    if (runIndex === 1) throw new Error(`Heat ${h.id} är ett ensamåk, åk 2 utgår`);
    return h.laneSwap ? { red: NO_RACER, blue: h.top } : { red: h.top, blue: NO_RACER };
  }
  if (!h.top || !h.bottom) throw new Error(`Heat ${h.id} har inte två åkare`);
  // 618.19: lägst startnummer (top efter normalize) i röd bana i åk 1.
  const run1 = h.laneSwap ? { red: h.bottom, blue: h.top } : { red: h.top, blue: h.bottom };
  if (runIndex === 0) return run1;
  const r1 = h.runs[0];
  return r1 ? { red: r1.blue, blue: r1.red } : { red: run1.blue, blue: run1.red };
}

export function swapLanes(b: Bracket, id: string): void {
  const h = getHeat(b, id);
  if (h.runs[0]) throw new Error('Banorna kan bara bytas före åk 1');
  h.laneSwap = !h.laneSwap;
}

/** Bekräfta ett åk. Returnerar heatets läge efteråt. */
export function confirmRun(b: Bracket, id: string, runIndex: 0 | 1, run: RunRecord): HeatDecision {
  const h = getHeat(b, id);
  if (h.winner || h.walkover) throw new Error(`Heat ${id} är redan avgjort`);
  if (runIndex === 1 && !h.runs[0]) throw new Error('Åk 1 är inte bekräftat');
  if (h.runs[runIndex]) throw new Error(`Åk ${runIndex + 1} är redan bekräftat, ångra först`);
  const lanes = lanesFor(b, h, runIndex);
  if (lanes.red !== run.red || lanes.blue !== run.blue) throw new Error('Åkarna står i fel bana för detta åk');
  h.runs[runIndex] = run;
  if (h.solo) {
    // Ensamåk: åkaren går vidare oavsett resultat, åk 2 utgår (618.10).
    h.winner = h.top; h.loser = null; h.reason = 'Ensamåk (618.10)';
    advance(b, h);
    return { decided: true, winner: h.top!, loser: NO_RACER, reason: h.reason, totals: {} };
  }
  const d = decideHeat(h.top!, h.bottom!, h.runs, b.penaltyUs, x => seedOf(b, x));
  if (d.decided) {
    h.winner = d.winner; h.loser = d.loser; h.reason = d.reason;
    advance(b, h);
  } else if (d.needsJury) {
    h.runs[runIndex] = null;
    throw new JuryRequiredError(id, runIndex);
  }
  return d;
}

/** Ångra senaste bekräftade åk, om nästa omgång inte har börjat. */
export function undoRun(b: Bracket, id: string): void {
  const h = getHeat(b, id);
  if (!h.runs[0]) throw new Error('Inget åk att ångra');
  const idx: 0 | 1 = h.runs[1] ? 1 : 0;
  retract(b, h, 'ångra det först');
  h.runs[idx] = null;
  h.winner = null; h.loser = null; h.reason = '';
}

/**
 * Kör om ett bekräftat åk: åkets resultat stryks och heatet blir oavgjort.
 * Körs åk 1 om när åk 2 redan är kört stryks även åk 2, eftersom påslaget
 * från åk 1 kan ändras. Om heatet redan fört en åkare vidare tas hen bort
 * från nästa heat (och lilla finalen); det går bara om de heaten inte har börjat.
 * Returnerar de åk som ströks.
 */
export function rerunRun(b: Bracket, id: string, runIndex: 0 | 1): (0 | 1)[] {
  const h = getHeat(b, id);
  if (!h.runs[runIndex]) throw new Error(`Åk ${runIndex + 1} i matchen är inte kört`);
  retract(b, h, 'kör om det först');
  const cleared: (0 | 1)[] = runIndex === 0 && h.runs[1] ? [0, 1] : [runIndex];
  for (const i of cleared) h.runs[i] = null;
  h.winner = null; h.loser = null; h.reason = '';
  return cleared;
}

/** Ta tillbaka det ett avgjort heat fört vidare till nästa omgång och lilla finalen. */
function retract(b: Bracket, h: Heat, hint: string): void {
  if (!h.winner) return;
  const rounds = roundCount(b.size);
  const next = !h.bronze && h.round + 1 < rounds ? getHeat(b, heatId(h.round + 1, h.index >> 1)) : null;
  const br = !h.bronze && h.round === rounds - 2 ? b.heats.find(x => x.bronze) ?? null : null;
  if (next?.runs[0]) throw new Error(`Nästa match (${next.round === rounds - 1 ? 'finalen' : roundName(b.size, next.round)}) har redan börjat, ${hint}`);
  if (br?.runs[0]) throw new Error(`Lilla finalen har redan börjat, ${hint}`);
  if (next) {
    if (next.top === h.winner) next.top = null; else if (next.bottom === h.winner) next.bottom = null;
    if (next.walkover) unresolve(b, next);
    next.solo = false;
  }
  if (br) {
    if (h.loser) { if (br.top === h.loser) br.top = null; else if (br.bottom === h.loser) br.bottom = null; }
    if (br.walkover) { br.walkover = false; br.winner = null; br.reason = ''; }
    br.solo = false;
  }
}

/** Ta bort en walk over och det den förde vidare. */
function unresolve(b: Bracket, h: Heat): void {
  const rounds = roundCount(b.size);
  if (h.winner && !h.bronze && h.round + 1 < rounds) {
    const next = getHeat(b, heatId(h.round + 1, h.index >> 1));
    if (next.top === h.winner) next.top = null; else if (next.bottom === h.winner) next.bottom = null;
    if (next.walkover) unresolve(b, next);
    next.solo = false;
  }
  h.walkover = false; h.winner = null; h.loser = null; h.reason = '';
}

/** Kastas när reglerna inte räcker och juryn måste ange vinnare (618.27). */
export class JuryRequiredError extends Error {
  constructor(public heatId: string, public runIndex: 0 | 1) {
    super(`Juryns beslut krävs för heat ${heatId} åk ${runIndex + 1}: ange vem som kom längst i banan`);
  }
}

export interface Slot { heatId: string; runIndex: 0 | 1 }

/**
 * Körordning för hela stegen (618.19–618.22). Walk over-heat tas inte med.
 * Heat vars åkare inte är klara än tas med; servern visar dem som "väntar".
 */
export function runningOrder(b: Bracket): Slot[] {
  const rounds = roundCount(b.size);
  const out: Slot[] = [];
  const playable = (h: Heat) => !h.walkover;
  for (let rd = 0; rd < rounds - 1; rd++) {
    const hs = b.heats.filter(h => !h.bronze && h.round === rd && playable(h)).sort((x, y) => x.index - y.index);
    for (const r of [0, 1] as const) for (const h of hs) if (r === 0 || !h.solo) out.push({ heatId: h.id, runIndex: r });
  }
  const fin = b.heats.find(h => !h.bronze && h.round === rounds - 1);
  const br = b.heats.find(h => h.bronze);
  for (const r of [0, 1] as const) {
    if (br && playable(br) && (r === 0 || !br.solo)) out.push({ heatId: br.id, runIndex: r });
    if (fin && playable(fin) && (r === 0 || !fin.solo)) out.push({ heatId: fin.id, runIndex: r });
  }
  return out;
}

/** Nästa åk att köra, och de som står bakom (för kön i tidtagningsvyn). */
export function upcoming(b: Bracket, count = 4): Slot[] {
  return runningOrder(b).filter(s => {
    const h = getHeat(b, s.heatId);
    if (h.winner || h.runs[s.runIndex] || h.top === null || (h.bottom === null && !h.solo)) return false;
    return s.runIndex === 0 || h.runs[0] !== null;
  }).slice(0, count);
}
