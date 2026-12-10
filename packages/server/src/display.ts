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
import { DEFAULT_LAYOUT, type DisplayLayout } from './display-manager.js';

export const DISPLAY_WIDTH = 24;
export type DisplayRows = [DisplayRow, DisplayRow];

const sec = (us: number) => formatSeconds(us, 3).replace('.', ',');
/** Namnet i vald form. "EFTERNAMN Förnamn" är som SSF Timing; skylten kapar efter vänsterfältet. */
export function displayName(r: { firstName: string; lastName: string }, form: DisplayLayout['name']): string {
  const last = r.lastName.toUpperCase(), first = r.firstName.trim();
  switch (form) {
    case 'efternamn': return last;
    case 'efternamn-f': return first ? `${last} ${first[0]!.toUpperCase()}` : last;
    case 'f-efternamn': return first ? `${first[0]!.toUpperCase()} ${last}` : last;
    // "Ada E": mindre formellt, bättre för barnen (Hampus 2026-12-10).
    case 'fornamn-e': {
      const l = r.lastName.trim();
      const f = first ? first[0]!.toUpperCase() + first.slice(1) : '';
      return f ? (l ? `${f} ${l[0]!.toUpperCase()}` : f) : l.toUpperCase();
    }
    default: return first ? `${last} ${first}` : last;
  }
}

/** Det som står före namnet: plats (eventuellt inom parentes), startnummer eller inget. */
export function markText(L: Pick<DisplayLayout, 'mark' | 'parens'>, place: number | null, bib: string): string {
  if (L.mark === 'inget') return '';
  if (L.mark === 'startnr') return bib;
  return place === null ? '' : L.parens ? `(${place})` : String(place);
}

/** En rad: märke och namn till vänster (högst 11 tecken med högertext), högertexten på x = 4A. */
export const row = (mark: string, name: string, right: string): DisplayRow => {
  const m = mark.trim() ? `${mark} ` : ' ';
  const width = right ? EMIT_LEFT_WIDTH : DISPLAY_WIDTH;
  return { left: `${m}${name}`.slice(0, width).trimEnd(), right: right.slice(0, EMIT_RIGHT_WIDTH) };
};
export const text = (left: string, right = ''): DisplayRow => ({ left: left.slice(0, DISPLAY_WIDTH - (right ? EMIT_RIGHT_WIDTH + 1 : 0)), right });

function racerName(b: Bracket, id: string | null | undefined, L: DisplayLayout): string {
  const r = id ? b.racers[id] : undefined;
  return r ? displayName(r, L.name) : '';
}

export interface DisplayRowsOptions {
  /** Före start: namn och bana (standard) eller heatnummer och startnummer. */
  preStart?: 'banor' | 'heat';
  layout?: DisplayLayout;
}

function bibOf(b: Bracket, id: string): string {
  return id && b.racers[id] ? String(b.racers[id]!.bib) : '';
}

function heatRows(b: Bracket, slot: { heatNo: number; runIndex: number }, lanes: Record<Lane, string>): DisplayRows {
  const second = lanes.red && lanes.blue ? `RÖD ${bibOf(b, lanes.red)}  BLÅ ${bibOf(b, lanes.blue)}` : `ENSAMÅK ${bibOf(b, lanes.red || lanes.blue)}`;
  return [{ left: `HEAT ${slot.heatNo}`, right: `ÅK ${slot.runIndex + 1}` }, text(second)];
}

function lanesRows(b: Bracket, lanes: Record<Lane, string>, L: DisplayLayout): DisplayRows {
  const one = (id: string, lane: string) => (id ? row(markText(L, null, bibOf(b, id)), racerName(b, id, L), lane) : text(''));
  return [one(lanes.red, 'RÖD'), one(lanes.blue, 'BLÅ')];
}

/** Plats, vinnare och marginal för ett åk (bekräftat eller väntande). */
function resultRows(b: Bracket, h: Heat, runIndex: 0 | 1, run: RunRecord, L: DisplayLayout): DisplayRows {
  const name = (id: string | null | undefined) => racerName(b, id, L);
  const mk = (place: number | null, id: string | null | undefined) => markText(L, place, id ? bibOf(b, id) : '');
  const status = (lane: Lane) => (lane === 'red' ? run.redResult : run.blueResult).status;
  if (!run.red || !run.blue) {
    const lane: Lane = run.red ? 'red' : 'blue';
    const r = row(mk(1, run[lane]), name(run[lane]), status(lane) === 'OK' ? 'VIDARE' : status(lane));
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
    if (!winner) return row(mk(null, id), name(id), st !== 'OK' ? st : 'JURY');
    if (id === winner) return row(mk(1, id), name(id), winText);
    return row(mk(2, id), name(id), st !== 'OK' ? st : loserText(id));
  };
  return [one('red'), one('blue')];
}

export function displayRows(s: Snapshot, opt: DisplayRowsOptions = {}): DisplayRows {
  const L = opt.layout ?? DEFAULT_LAYOUT;
  const before = (b: Bracket, slot: { heatNo: number; runIndex: number }, lanes: Record<Lane, string>) =>
    opt.preStart === 'heat' ? heatRows(b, slot, lanes) : lanesRows(b, lanes, L);
  const cur = s.current;
  const bracketOf = (classId: string) => s.classes.find(c => c.id === classId)?.bracket ?? null;
  if (!s.classes.length) return [text(s.name.toUpperCase()), text('')];
  const v = cur?.view;
  if (cur && v && v.phase !== 'idle') {
    const b = bracketOf(cur.slot.classId)!;
    const h = getHeat(b, cur.slot.heatId);
    if (v.phase === 'both-finished') {
      const run: RunRecord = { red: cur.lanes.red, blue: cur.lanes.blue, redResult: v.red, blueResult: v.blue };
      try { return resultRows(b, h, cur.slot.runIndex, run, L); } catch { /* visa heatet */ }
    }
    return before(b, cur.slot, cur.lanes);
  }
  const last = s.recent.find(r => !r.voided);
  if (last) {
    const b = bracketOf(last.classId);
    if (b) {
      const h = getHeat(b, last.heatId);
      const run = h.runs[last.runIndex];
      if (run) { try { return resultRows(b, h, last.runIndex, run, L); } catch { /* nästa heat */ } }
    }
  }
  if (cur) return before(bracketOf(cur.slot.classId)!, cur.slot, cur.lanes);
  return [text(s.name.toUpperCase()), text('TÄVLINGEN ÄR KLAR')];
}

/** PSL resultatvisning: de senaste åken (högst 8), ett åk per sida med heatet som rubrik. */
export function pslPages(s: Snapshot, L: DisplayLayout): DisplayRows[] {
  const pages: DisplayRows[] = [];
  for (const r of s.recent.filter(x => !x.voided).slice(0, 8)) {
    const b = s.classes.find(c => c.id === r.classId)?.bracket;
    if (!b) continue;
    const h = getHeat(b, r.heatId);
    const run = h.runs[r.runIndex];
    if (!run) continue;
    try { pages.push(resultRows(b, h, r.runIndex, run, L)); } catch { /* hoppa över */ }
  }
  return pages;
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
