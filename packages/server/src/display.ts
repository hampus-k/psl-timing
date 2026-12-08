/**
 * Innehållet på en tvåradig skylt (t.ex. EMIT), uppställt som SSF Timing:
 * varje rad har en vänstertext (plats + namn, x = 0) och en högertext (x = 4A).
 *
 * - Före start och under åket: rad 1 röd bana, rad 2 blå bana, namn och bana.
 * - När åket är klart (före och efter bekräftelse): samma rader med plats 1/2,
 *   VANN (åk 1) eller VIDARE (matchen avgjord i åk 2) för vinnaren och
 *   marginalen för den andra. I åk 2 är marginalen sammanlagd med påslaget.
 * - Den senaste bekräftade tiden står kvar tills nästa åk startas (Tidtagning redo).
 *
 * För en egen mall och förhandsvisningen blir raderna 24 tecken:
 * vänstertexten till vänster och högertexten högerställd.
 */
import { EMIT_LEFT_WIDTH, EMIT_RIGHT_WIDTH, formatSeconds, type DisplayRow } from '@psl/core';
import { decideHeat, getHeat, scoreRun, seedOf, type Bracket, type Heat, type Lane, type RunRecord } from '@psl/psl';
import type { Snapshot } from './competition.js';

export const DISPLAY_WIDTH = 24;
export type DisplayRows = [DisplayRow, DisplayRow];

const sec = (us: number) => formatSeconds(us, 3).replace('.', ',');
const NAME = EMIT_LEFT_WIDTH - 2;

/** "EFTERNAMN Förnamn", kapat som hos SSF Timing (9 tecken). */
function racerName(b: Bracket, id: string | null | undefined): string {
  const r = id ? b.racers[id] : undefined;
  return r ? `${r.lastName.toUpperCase()} ${r.firstName}`.slice(0, NAME).trimEnd() : '';
}
const row = (mark: string, name: string, right: string): DisplayRow => ({ left: `${mark.trim() ? `${mark} ` : ' '}${name}`, right: right.slice(0, EMIT_RIGHT_WIDTH) });
const text = (left: string, right = ''): DisplayRow => ({ left: left.slice(0, DISPLAY_WIDTH - (right ? EMIT_RIGHT_WIDTH + 1 : 0)), right });

export interface DisplayRowsOptions {
  /** Före start: namn och bana (standard) eller heatnummer och startnummer. */
  preStart?: 'banor' | 'heat';
}

function bibOf(b: Bracket, id: string): string {
  return id && b.racers[id] ? String(b.racers[id]!.bib) : '';
}

function heatRows(b: Bracket, slot: { heatNo: number; runIndex: number }, lanes: Record<Lane, string>): DisplayRows {
  const second = lanes.red && lanes.blue ? `RÖD ${bibOf(b, lanes.red)}  BLÅ ${bibOf(b, lanes.blue)}` : `ENSAMÅK ${bibOf(b, lanes.red || lanes.blue)}`;
  return [{ left: `HEAT ${slot.heatNo}`, right: `ÅK ${slot.runIndex + 1}` }, text(second)];
}

function lanesRows(b: Bracket, lanes: Record<Lane, string>): DisplayRows {
  return [
    lanes.red ? row(' ', racerName(b, lanes.red), 'RÖD') : text(''),
    lanes.blue ? row(' ', racerName(b, lanes.blue), 'BLÅ') : text(''),
  ];
}

/** Plats, vinnare och marginal för ett åk (bekräftat eller väntande). */
function resultRows(b: Bracket, h: Heat, runIndex: 0 | 1, run: RunRecord): DisplayRows {
  const status = (lane: Lane) => (lane === 'red' ? run.redResult : run.blueResult).status;
  if (!run.red || !run.blue) {
    const lane: Lane = run.red ? 'red' : 'blue';
    const r = row('1', racerName(b, run[lane]), status(lane) === 'OK' ? 'VIDARE' : status(lane));
    return lane === 'red' ? [r, text('')] : [text(''), r];
  }
  const sc = scoreRun(run, runIndex, b.penaltyUs);
  let winner: string | null = sc.winner;
  let winText = 'VANN';
  let loserText = (id: string) => `+${sec(sc.diffUs[id] ?? 0)}`;
  if (runIndex === 1 && h.top && h.bottom && h.runs[0]) {
    const d = decideHeat(h.top, h.bottom, [h.runs[0], run], b.penaltyUs, x => seedOf(b, x));
    if (d.decided) {
      winner = d.winner;
      winText = 'VIDARE';
      const margin = Math.abs((d.totals[h.top] ?? 0) - (d.totals[h.bottom] ?? 0));
      loserText = () => (/sammanlagd/.test(d.reason) ? `+${sec(margin)}` : '');
    }
  }
  const one = (lane: Lane): DisplayRow => {
    const id = run[lane];
    const st = status(lane);
    if (!winner) return row(' ', racerName(b, id), st !== 'OK' ? st : 'JURY');
    if (id === winner) return row('1', racerName(b, id), winText);
    return row('2', racerName(b, id), st !== 'OK' ? st : loserText(id));
  };
  return [one('red'), one('blue')];
}

export function displayRows(s: Snapshot, opt: DisplayRowsOptions = {}): DisplayRows {
  const before = (b: Bracket, slot: { heatNo: number; runIndex: number }, lanes: Record<Lane, string>) =>
    opt.preStart === 'heat' ? heatRows(b, slot, lanes) : lanesRows(b, lanes);
  const cur = s.current;
  const bracketOf = (classId: string) => s.classes.find(c => c.id === classId)?.bracket ?? null;
  if (!s.classes.length) return [text(s.name.toUpperCase()), text('')];
  const v = cur?.view;
  if (cur && v && v.phase !== 'idle') {
    const b = bracketOf(cur.slot.classId)!;
    const h = getHeat(b, cur.slot.heatId);
    if (v.phase === 'both-finished') {
      const run: RunRecord = { red: cur.lanes.red, blue: cur.lanes.blue, redResult: v.red, blueResult: v.blue };
      try { return resultRows(b, h, cur.slot.runIndex, run); } catch { /* visa heatet */ }
    }
    return before(b, cur.slot, cur.lanes);
  }
  const last = s.recent.find(r => !r.voided);
  if (last) {
    const b = bracketOf(last.classId);
    if (b) {
      const h = getHeat(b, last.heatId);
      const run = h.runs[last.runIndex];
      if (run) { try { return resultRows(b, h, last.runIndex, run); } catch { /* nästa heat */ } }
    }
  }
  if (cur) return before(bracketOf(cur.slot.classId)!, cur.slot, cur.lanes);
  return [text(s.name.toUpperCase()), text('TÄVLINGEN ÄR KLAR')];
}

/** Raderna som 24 tecken: vänstertexten och högertexten högerställd. */
export function rowsToLines(rows: DisplayRows): [string, string] {
  const one = (r: DisplayRow) => {
    if (!r.right) return r.left.slice(0, DISPLAY_WIDTH).padEnd(DISPLAY_WIDTH, ' ');
    const w = DISPLAY_WIDTH - EMIT_RIGHT_WIDTH;
    return r.left.slice(0, w - 1).padEnd(w, ' ') + r.right.slice(0, EMIT_RIGHT_WIDTH).padStart(EMIT_RIGHT_WIDTH, ' ');
  };
  return [one(rows[0]), one(rows[1])];
}

export function displayLines(s: Snapshot): [string, string] {
  return rowsToLines(displayRows(s));
}
