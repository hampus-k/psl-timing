/**
 * Import av startlista från CSV eller Excel.
 *
 * Kolumner känns igen på rubriken (skiftlägesokänsligt):
 *   startnummer: Startnr, Startnummer, Nr, Bib, Start no
 *   förnamn:     Förnamn, Fornamn, First name
 *   efternamn:   Efternamn, Last name, Surname
 *   namn:        Namn, Name   ("Efternamn Förnamn" eller "Förnamn Efternamn", se nedan)
 *   klubb:       Klubb, Förening, Club
 *   klass:       Klass, Class   (valfri; ger en stege per klass)
 * Utan rubrikrad antas ordningen: startnummer, namn, klubb.
 *
 * Resultatlista från slalom (SL) känns igen på kolumnerna "Tid Åk 1" och
 * "Status 1". Då rankas varje klass enligt MSR PSL (se @psl/core msr.ts).
 *
 * CSV: avgränsare gissas (semikolon från svensk Excel, komma eller tabb).
 */
import type { Racer, SlEntry, SlStatus } from '@psl/core';

export type ImportedRacer = Racer & { className?: string };

export interface ImportResult {
  racers: ImportedRacer[];
  warnings: string[];
}

export type FileImport =
  | { kind: 'startlist'; racers: ImportedRacer[]; warnings: string[] }
  | { kind: 'sl'; entries: SlEntry[]; warnings: string[]; title?: string };

const COLS = {
  bib: ['startnr', 'startnummer', 'nr', 'bib', 'start no', 'startno', 'nummer'],
  first: ['förnamn', 'fornamn', 'first name', 'firstname', 'tilltalsnamn'],
  last: ['efternamn', 'last name', 'lastname', 'surname'],
  name: ['namn', 'name', 'åkare', 'deltagare'],
  club: ['klubb', 'förening', 'forening', 'club', 'team'],
  cls: ['klass', 'class', 'tävlingsklass'],
} as const;

type Col = keyof typeof COLS;

export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const first = clean.split(/\r?\n/, 1)[0] ?? '';
  const delim = [';', '\t', ','].map(d => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]!;
    if (q) {
      if (c === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}

export function rowsToRacers(rows: unknown[][], nameOrder: 'last-first' | 'first-last' = 'first-last'): ImportResult {
  const warnings: string[] = [];
  const cells = rows.map(r => r.map(x => (x === null || x === undefined ? '' : String(x).trim())));
  const header = cells[0] ?? [];
  const idx: Partial<Record<Col, number>> = {};
  header.forEach((h, i) => {
    const k = h.toLowerCase();
    for (const col of Object.keys(COLS) as Col[]) if (idx[col] === undefined && (COLS[col] as readonly string[]).includes(k)) idx[col] = i;
  });
  const hasHeader = idx.bib !== undefined;
  if (!hasHeader) { idx.bib = 0; idx.name = 1; idx.club = 2; warnings.push('Ingen rubrikrad hittades. Kolumnerna tolkas som startnummer, namn, klubb.'); }
  const body = hasHeader ? cells.slice(1) : cells;
  const racers: ImportedRacer[] = [];
  const seen = new Set<number>();
  body.forEach((r, i) => {
    const line = i + (hasHeader ? 2 : 1);
    const bibText = r[idx.bib!] ?? '';
    const bib = Number(bibText.replace(',', '.'));
    if (!Number.isInteger(bib) || bib <= 0) { if (r.some(x => x)) warnings.push(`Rad ${line}: ogiltigt startnummer "${bibText}", raden hoppas över.`); return; }
    if (seen.has(bib)) { warnings.push(`Rad ${line}: startnummer ${bib} finns redan, raden hoppas över.`); return; }
    seen.add(bib);
    let firstName = idx.first !== undefined ? r[idx.first] ?? '' : '';
    let lastName = idx.last !== undefined ? r[idx.last] ?? '' : '';
    if (!firstName && !lastName && idx.name !== undefined) {
      const full = r[idx.name] ?? '';
      if (full.includes(',')) { const [l, f] = full.split(',', 2); lastName = l!.trim(); firstName = (f ?? '').trim(); }
      else {
        const parts = full.split(/\s+/).filter(Boolean);
        if (nameOrder === 'first-last') { lastName = parts.pop() ?? ''; firstName = parts.join(' '); }
        else { lastName = parts.shift() ?? ''; firstName = parts.join(' '); }
      }
    }
    const club = idx.club !== undefined ? r[idx.club] ?? '' : '';
    const className = idx.cls !== undefined ? r[idx.cls] ?? '' : '';
    racers.push({ id: `b${bib}`, bib, firstName, lastName, club, ...(className ? { className } : {}) });
  });
  racers.sort((a, b) => a.bib - b.bib);
  const perClass = new Map<string, number>();
  for (const r of racers) perClass.set(r.className ?? '', (perClass.get(r.className ?? '') ?? 0) + 1);
  for (const [c, n] of perClass) if (n > 32) warnings.push(`${c || 'Listan'}: ${n} åkare. Högst 32 får plats i stegen (618.16).`);
  return { racers, warnings };
}

/** "00:00:43.83", "43.83", "1:23.45", Excel-tal (dygn) eller Date → µs. 0 och tomt → undefined. */
export function parseRunTime(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  let us: number;
  if (v instanceof Date) us = (v.getUTCHours() * 3600 + v.getUTCMinutes() * 60 + v.getUTCSeconds()) * 1e6 + v.getUTCMilliseconds() * 1000;
  else if (typeof v === 'number') us = Math.round(v * 86_400e6);
  else {
    const parts = String(v).trim().replace(',', '.').split(':').map(Number);
    if (parts.some(Number.isNaN)) return undefined;
    us = Math.round(parts.reduce((acc, x) => acc * 60 + x, 0) * 1e6);
  }
  return us > 0 ? us : undefined;
}

const STATUSES: SlStatus[] = ['OK', 'DNF', 'DSQ', 'DNS', 'DNQ'];
const status = (v: unknown, time: number | undefined): SlStatus => {
  const s = String(v ?? '').trim().toUpperCase() as SlStatus;
  if (STATUSES.includes(s)) return s;
  return time ? 'OK' : 'DNS';
};

export function isSlResult(header: unknown[]): boolean {
  const h = header.map(x => String(x ?? '').trim().toLowerCase());
  return h.includes('tid åk 1') && h.includes('klass') && h.includes('startnr');
}

/** Resultatlista från SL → anmälningar till PSL (alla markerade som anmälda). */
export function rowsToSl(rows: unknown[][], idPrefix = ''): { entries: SlEntry[]; warnings: string[] } {
  const header = (rows[0] ?? []).map(x => String(x ?? '').trim().toLowerCase());
  const col = (n: string) => header.indexOf(n);
  const c = { bib: col('startnr'), first: col('förnamn'), last: col('efternamn'), club: col('klubb'), cls: col('klass'),
    t1: col('tid åk 1'), s1: col('status 1'), t2: col('tid åk 2'), s2: col('status 2'),
    pid: header.findIndex(h => ['personid', 'idrottsid', 'idrotts-id', 'fiscode', 'fiskod', 'fis-kod', 'licens', 'licensnummer'].includes(h)) };
  const warnings: string[] = [];
  const entries: SlEntry[] = [];
  for (const r of rows.slice(1)) {
    const bib = Number(String(r[c.bib] ?? '').trim());
    if (!Number.isInteger(bib) || bib <= 0) continue;
    const t1 = parseRunTime(r[c.t1]), t2 = parseRunTime(r[c.t2]);
    const run = (t: number | undefined, st: unknown) => {
      const s = status(st, t);
      return s === 'OK' && t ? { status: s, timeUs: t } : { status: s === 'OK' ? 'DNF' as const : s };
    };
    const pid = c.pid >= 0 ? String(r[c.pid] ?? '').trim() : '';
    entries.push({
      ...(pid ? { personId: pid } : {}),
      id: `${idPrefix}${bib}`, bib, slBib: bib, firstName: String(r[c.first] ?? '').trim(), lastName: String(r[c.last] ?? '').trim(),
      club: String(r[c.club] ?? '').trim(), className: String(r[c.cls] ?? '').trim() || 'Okänd klass',
      run1: run(t1, r[c.s1]), run2: c.t2 >= 0 ? run(t2, r[c.s2]) : { status: 'DNS' }, psl: true,
    });
  }
  return { entries, warnings };
}

/** Slå ihop flera blad: samma startnummer räknas en gång (bladet "Alla klasser" plus klassblad). */
function mergeSl(sheets: unknown[][][], idPrefix: string): { entries: SlEntry[]; warnings: string[] } {
  const byBib = new Map<number, SlEntry>();
  const warnings: string[] = [];
  for (const rows of sheets) {
    if (!rows[0] || !isSlResult(rows[0])) continue;
    const r = rowsToSl(rows, idPrefix);
    warnings.push(...r.warnings);
    for (const e of r.entries) if (!byBib.has(e.bib)) byBib.set(e.bib, e);
  }
  return { entries: [...byBib.values()].sort((a, b) => a.className.localeCompare(b.className, 'sv') || a.bib - b.bib), warnings };
}

/** `idPrefix` gör åkarnas id unika när flera filer läses in (samma startnummer kan finnas i båda). */
export async function importFile(file: File, nameOrder: 'last-first' | 'first-last' = 'first-last', idPrefix = ''): Promise<FileImport> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    const { default: readXlsx } = await import('read-excel-file/browser');
    const sheets = await readXlsx(file);
    const datas = sheets.map(s => s.data as unknown[][]);
    if (datas.some(d => d[0] && isSlResult(d[0]))) {
      const info = sheets.find(s => /tävlingsdata/i.test(s.sheet))?.data as unknown[][] | undefined;
      const title = info?.find(r => /tävlingens namn/i.test(String(r[0] ?? '')))?.[1];
      return { kind: 'sl', ...mergeSl(datas, idPrefix), ...(title ? { title: String(title) } : {}) };
    }
    const first = datas.find(d => d.length > 1) ?? [];
    return { kind: 'startlist', ...rowsToRacers(first, nameOrder) };
  }
  if (lower.endsWith('.xls')) throw new Error('Gamla .xls stöds inte. Spara som .xlsx eller .csv i Excel.');
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buf); // äldre svensk Excel-CSV
  const rows = parseCsv(text);
  if (rows[0] && isSlResult(rows[0])) return { kind: 'sl', ...mergeSl([rows], idPrefix) };
  return { kind: 'startlist', ...rowsToRacers(rows, nameOrder) };
}
