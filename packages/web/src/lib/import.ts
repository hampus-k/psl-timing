/**
 * Import av startlista från CSV eller Excel.
 *
 * Kolumner känns igen på rubriken (skiftlägesokänsligt):
 *   startnummer: Startnr, Startnummer, Nr, Bib, Start no
 *   förnamn:     Förnamn, Fornamn, First name
 *   efternamn:   Efternamn, Last name, Surname
 *   namn:        Namn, Name   ("Efternamn Förnamn" eller "Förnamn Efternamn", se nedan)
 *   klubb:       Klubb, Förening, Club
 * Utan rubrikrad antas ordningen: startnummer, namn, klubb.
 *
 * CSV: avgränsare gissas (semikolon från svensk Excel, komma eller tabb).
 */
import type { Racer } from '@psl/core';

export interface ImportResult {
  racers: Racer[];
  warnings: string[];
}

const COLS = {
  bib: ['startnr', 'startnummer', 'nr', 'bib', 'start no', 'startno', 'nummer'],
  first: ['förnamn', 'fornamn', 'first name', 'firstname', 'tilltalsnamn'],
  last: ['efternamn', 'last name', 'lastname', 'surname'],
  name: ['namn', 'name', 'åkare', 'deltagare'],
  club: ['klubb', 'förening', 'forening', 'club', 'team'],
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
  const racers: Racer[] = [];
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
    racers.push({ id: `b${bib}`, bib, firstName, lastName, club });
  });
  racers.sort((a, b) => a.bib - b.bib);
  if (racers.length > 32) warnings.push(`${racers.length} åkare. Högst 32 får plats i stegen (618.16). Ta bort de med högst startnummer eller kör kval först.`);
  return { racers, warnings };
}

export async function importFile(file: File, nameOrder: 'last-first' | 'first-last' = 'first-last'): Promise<ImportResult> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    const { readSheet } = await import('read-excel-file/browser');
    const rows = await readSheet(file);
    return rowsToRacers(rows as unknown[][], nameOrder);
  }
  if (lower.endsWith('.xls')) throw new Error('Gamla .xls stöds inte. Spara som .xlsx eller .csv i Excel.');
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf); // äldre svensk Excel-CSV
  return rowsToRacers(parseCsv(text), nameOrder);
}
