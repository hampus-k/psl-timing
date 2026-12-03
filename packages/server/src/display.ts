/**
 * Text till en tvåradig teckenskylt (t.ex. EMIT, 2 × 24 tecken).
 *
 * - Före start och under åket: heatnummer, åk och vilka som åker i vilken bana.
 * - När åket är klart (före och efter bekräftelse): vinnaren och marginalen.
 *   I åk 2 är marginalen sammanlagd med påslaget från åk 1 (det som avgör matchen).
 * - Den senaste bekräftade tiden står kvar tills nästa åk startas (Tidtagning redo).
 */
import { decideHeat, formatSeconds, getHeat, scoreRun, seedOf, type Bracket, type Heat, type RunRecord } from '@psl/core';
import type { Snapshot } from './competition.js';

export const DISPLAY_WIDTH = 24;

const fit = (s: string, w = DISPLAY_WIDTH) => s.slice(0, w).padEnd(w, ' ');
const sec = (us: number) => formatSeconds(us, 3).replace('.', ',');

function name(b: Bracket, id: string | null | undefined): string {
  const r = id ? b.racers[id] : undefined;
  return r ? `${r.bib} ${r.lastName.toUpperCase()}` : '';
}
function bib(b: Bracket, id: string | null | undefined): string {
  const r = id ? b.racers[id] : undefined;
  return r ? String(r.bib) : '–';
}

/** Vinnare och marginal för ett åk (bekräftat eller väntande). */
function resultLines(b: Bracket, h: Heat, runIndex: 0 | 1, run: RunRecord): [string, string] {
  if (!run.red || !run.blue) {
    const id = run.red || run.blue;
    const res = run.red ? run.redResult : run.blueResult;
    return [name(b, id), res.status === 'OK' ? 'ENSAMÅK, GÅR VIDARE' : `ENSAMÅK ${res.status}, VIDARE`];
  }
  const sc = scoreRun(run, runIndex, b.penaltyUs);
  if (runIndex === 1 && h.top && h.bottom && h.runs[0]) {
    const d = decideHeat(h.top, h.bottom, [h.runs[0], run], b.penaltyUs, x => seedOf(b, x));
    if (d.decided) {
      const loser = d.winner === h.top ? h.bottom : h.top;
      const margin = Math.abs((d.totals[h.top] ?? 0) - (d.totals[h.bottom] ?? 0));
      const st = loser === run.red ? run.redResult.status : run.blueResult.status;
      const tail = /sammanlagd/.test(d.reason) ? `+${sec(margin)}` : st !== 'OK' ? `(${bib(b, loser)} ${st})` : '';
      return [name(b, d.winner), `VINNER MATCHEN ${tail}`.trim()];
    }
  }
  if (!sc.winner) return ['', sc.bothOutRun2 ? 'BÅDA UR, ÅK 1 GÄLLER' : 'JURYN AVGÖR'];
  const loser = sc.winner === run.red ? run.blue : run.red;
  const st = loser === run.red ? run.redResult.status : run.blueResult.status;
  const tail = st !== 'OK' ? `(${bib(b, loser)} ${st})` : `+${sec(sc.diffUs[loser] ?? 0)}`;
  return [name(b, sc.winner), `VANN ÅK ${runIndex + 1} ${tail}`];
}

export function displayLines(s: Snapshot): [string, string] {
  const cur = s.current;
  const bracketOf = (classId: string) => s.classes.find(c => c.id === classId)?.bracket ?? null;
  const out = (a: string, b: string): [string, string] => [fit(a), fit(b)];
  if (!s.classes.length) return out(s.name.toUpperCase(), '');
  const v = cur?.view;
  if (cur && v && v.phase !== 'idle') {
    const b = bracketOf(cur.slot.classId)!;
    const h = getHeat(b, cur.slot.heatId);
    if (v.phase === 'both-finished') {
      const run: RunRecord = { red: cur.lanes.red, blue: cur.lanes.blue, redResult: v.red, blueResult: v.blue };
      try { return out(...resultLines(b, h, cur.slot.runIndex, run)); } catch { /* visa heatet */ }
    }
    return out(`HEAT ${cur.slot.heatNo}  ÅK ${cur.slot.runIndex + 1}`, lanesText(b, cur.lanes));
  }
  const last = s.recent.find(r => !r.voided);
  if (last) {
    const b = bracketOf(last.classId);
    if (b) {
      const h = getHeat(b, last.heatId);
      const run = h.runs[last.runIndex];
      if (run) { try { return out(...resultLines(b, h, last.runIndex, run)); } catch { /* nästa heat */ } }
    }
  }
  if (cur) return out(`HEAT ${cur.slot.heatNo}  ÅK ${cur.slot.runIndex + 1}`, lanesText(bracketOf(cur.slot.classId)!, cur.lanes));
  return out(s.name.toUpperCase(), 'TÄVLINGEN ÄR KLAR');
}

function lanesText(b: Bracket, lanes: { red: string; blue: string }): string {
  if (!lanes.red || !lanes.blue) return `ENSAMÅK ${name(b, lanes.red || lanes.blue)}`;
  return `RÖD ${bib(b, lanes.red)}  –  BLÅ ${bib(b, lanes.blue)}`;
}
