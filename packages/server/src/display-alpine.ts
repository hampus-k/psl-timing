/**
 * Skyltens rader i en alpin tävling (Hampus 2026-12-10, inspirerat av SSF Timings
 * resultattavla: åkare på start, i banan, senast i mål och ledaren, samt
 * resultatvisning som bläddrar).
 *
 * Skylten har två rader: vänstertext (startnummer eller plats + namn) och
 * högertext (tid, START, DNF …). Klasser utan placering (U8) visar aldrig tid
 * eller plats.
 */
import {
  classResults, forerunnerName, isForerunner, runTimeUs,
  type AlpineRacer, type AlpineView, type ClassResult, type ListId, type ResultRow, type Ride,
} from '@psl/alpine';
import { timeSv } from '@psl/core';
import { displayName, markText, row, text } from './display.js';
import type { DisplayRow } from '@psl/core';
import type { DisplayRows } from './display.js';
import type { AlpineRowKind, DisplayLayout } from './display-manager.js';

export interface AlpineDisplayCtx {
  layout: DisplayLayout;
  /** Klockans tid nu (µs, samma skala som stämplarna); null = okänd (ingen rullande tid). */
  nowClockUs: number | null;
  /** Visa målgången och ledaren (en åkare kom nyss i mål). */
  hold: boolean;
}

const EMPTY: DisplayRow = { left: '', right: '' };

/** Listan som gäller i aktuellt åk: åk 1 eller totalen i åk 2. */
const listOf = (a: AlpineView): ListId => (a.setup.runs === 2 && a.run === 2 ? 'total' : 1);

function hiddenClass(a: AlpineView, racer: AlpineRacer | undefined): boolean {
  return !!racer && a.setup.classes.find(c => c.id === racer.classId)?.resultMode === 'unranked';
}

/** "45" (sekunder), "45,1" (tiondelar), "1.02" över en minut. */
function rollingText(us: number, mode: DisplayLayout['rolling']): string {
  const s = Math.max(0, us) / 1e6;
  const whole = Math.floor(s);
  const base = whole >= 60 ? `${Math.floor(whole / 60)}.${String(whole % 60).padStart(2, '0')}` : String(whole);
  return mode === 'tiondelar' ? `${base},${Math.floor((s - whole) * 10)}` : base;
}

export function alpineRows(a: AlpineView, ctx: AlpineDisplayCtx): DisplayRows {
  const L = ctx.layout;
  if (a.run === 0) return [text(a.setup.name.toUpperCase()), text('')];
  const racers = new Map(a.setup.racers.map(r => [r.id, r]));
  const ride = (id: string) => a.rides.find(r => r.run === a.run && r.racerId === id);
  const results = classResults(a.setup, a.rides, listOf(a));
  const resultOf = (id: string): { cls: ClassResult; row: ResultRow } | null => {
    for (const cls of results) { const row = cls.rows.find(x => x.racer.id === id); if (row) return { cls, row }; }
    return null;
  };
  // På start och i banan finns ingen plats: startnumret står före namnet (om inte "inget" valts).
  const bibMark = (id: string) => (isForerunner(id) || L.mark === 'inget' ? '' : String(racers.get(id)?.bib ?? ''));
  const nameOf = (id: string) => (isForerunner(id) ? forerunnerName(id).toUpperCase() : racers.get(id) ? displayName(racers.get(id)!, L.name) : id);

  const startRow = (): DisplayRow => {
    if (a.forerunnerMode) return text('FÖRÅKARE', 'START');
    const id = a.queue[0];
    if (!id) return EMPTY;
    return row(bibMark(id), nameOf(id), 'START');
  };
  const courseRow = (): DisplayRow => {
    const id = a.course.at(-1); // senast startad
    if (!id) return startRow(); // ingen i banan: nästa på start
    const r = ride(id);
    const hide = hiddenClass(a, racers.get(id));
    const right = !hide && L.rolling !== 'av' && r?.startUs !== undefined && ctx.nowClockUs !== null ? rollingText(ctx.nowClockUs - r.startUs, L.rolling) : '';
    return row(bibMark(id), nameOf(id), right);
  };
  const lastDone = () => [...a.done].reverse().find(d => d.run === a.run);
  const finishRow = (): DisplayRow => {
    const d = lastDone();
    if (!d) return EMPTY;
    return finishedRow(a, d.racerId, ride(d.racerId), resultOf(d.racerId), nameOf(d.racerId), L);
  };
  const leaderRow = (): DisplayRow => {
    const d = lastDone();
    const cls = d && !isForerunner(d.racerId) ? resultOf(d.racerId)?.cls : null;
    if (!cls || cls.cls.resultMode === 'unranked') return EMPTY;
    const lead = cls.rows.filter(x => x.rank !== undefined);
    // Var den som just kom i mål ledare: visa tvåan i stället.
    const show = ctx.hold && lead[0]?.racer.id === d!.racerId ? lead[1] : lead[0];
    if (!show) return EMPTY;
    return row(markText(L, show.rank ?? null, String(show.racer.bib)), displayName(show.racer, L.name), show.timeUs !== null ? timeSv(show.timeUs) : '');
  };
  const build = (k: AlpineRowKind): DisplayRow => {
    switch (k) {
      case 'start': return startRow();
      case 'banan': return courseRow();
      case 'mal': return finishRow();
      case 'ledare': return leaderRow();
      case 'tom': return EMPTY;
    }
  };
  if (ctx.hold) return [finishRow(), leaderRow()];
  if (!a.queue.length && !a.course.length && a.run === a.setup.runs && a.done.length) {
    // Tävlingen är klar: senast i mål och ledaren, som efter en målgång.
    return [finishRow(), leaderRow()];
  }
  const rows: DisplayRows = [build(L.alpineRows[0]), build(L.alpineRows[1])];
  if (!rows[0].left && !rows[0].right && !rows[1].left && !rows[1].right) return [text(a.setup.name.toUpperCase()), text(a.setup.runs === 2 ? `ÅK ${a.run}` : '')];
  return rows;
}

function finishedRow(a: AlpineView, id: string, r: Ride | undefined, res: { cls: ClassResult; row: ResultRow } | null, name: string, L: DisplayLayout): DisplayRow {
  if (isForerunner(id)) {
    const t = runTimeUs(r);
    return row('', name, t !== null ? timeSv(t) : '');
  }
  const racer = res?.row.racer;
  const bib = String(racer?.bib ?? '');
  if (r?.dsqReason !== undefined) return row(markText(L, null, bib), name, 'DSQ');
  if (r?.status && r.status !== 'OK') return row(markText(L, null, bib), name, r.status);
  if (!res || hiddenClass(a, racer)) return row(markText(L, null, bib), name, '');
  const rank = res.row.rank ?? null;
  const time = L.finishTime === 'diff' && rank !== 1 && res.row.behindUs !== undefined
    ? `+${timeSv(res.row.behindUs)}`
    : res.row.timeUs !== null ? timeSv(res.row.timeUs) : '';
  return row(markText(L, rank, bib), name, time);
}

/** Resultatvisning: sidor med två rader, klass för klass. */
export function alpinePages(a: AlpineView, L: DisplayLayout): DisplayRows[] {
  if (a.run === 0) return [];
  const list = listOf(a);
  const pages: DisplayRows[] = [];
  for (const c of classResults(a.setup, a.rides, list)) {
    if (c.cls.resultMode === 'unranked') continue;
    const ranked = c.rows.filter(x => x.rank !== undefined && x.timeUs !== null);
    if (!ranked.length) continue;
    if (L.classHeader) pages.push([text(c.cls.name.toUpperCase()), text(list === 'total' ? 'RESULTAT TOTALT' : a.setup.runs === 2 ? 'RESULTAT ÅK 1' : 'RESULTAT')]);
    const line = (x: ResultRow): DisplayRow => row(markText({ ...L, mark: L.mark === 'inget' ? 'inget' : 'plats' }, x.rank ?? null, String(x.racer.bib)), displayName(x.racer, L.name), timeSv(x.timeUs!));
    for (let i = 0; i < ranked.length; i += 2) pages.push([line(ranked[i]!), ranked[i + 1] ? line(ranked[i + 1]!) : EMPTY]);
  }
  return pages;
}
