/**
 * Anmälningsfil från SSF TA (Tävlingsadministration på IdrottOnline).
 *
 * I parallellen får bara de som står i anmälningsfilen vara med, även om de
 * finns i resultatlistan (SL) som rankingen görs från.
 *
 * Kolumnerna känns igen på rubriken, på samma sätt som startlistorna.
 * Riktig fil (SSF TA, december 2026): SSFEntry_<tävlings-id>_<datum>.zip med en
 * gammal .xls. Bladet "Anmälningar" har kolumnerna Klass, Disciplin,
 * Anmälningsdatum, PersonID (IdrottsID, "IID…"), FIS-kod, Efternamn, Förnamn, Kön, Födelsedatum, Klubb, Nation, FIS-punkter, Chipnr, VasaID, Anm.avgift och
 * Betalt. Bladet "Laganmälningar" används inte. FIS-kod används inte (bara
 * ungdomstävlingar).
 */
import type { SlEntry } from '@psl/core';
import { parseCsv } from './import';

export interface TaEntry {
  /** Unikt inom filen (radnummer). */
  key: string;
  firstName: string;
  lastName: string;
  club: string;
  className: string;
  /** IdrottsID (kolumnen PersonID, "IID…"). */
  personId?: string;
  born?: string;
}

export interface TaFile {
  entries: TaEntry[];
  warnings: string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[\s_.\-/()]/g, '');

const COLS = {
  first: ['förnamn', 'fornamn', 'firstname', 'givenname', 'given', 'tilltalsnamn'],
  last: ['efternamn', 'lastname', 'surname', 'familyname', 'family'],
  name: ['namn', 'name', 'fullname', 'deltagare', 'åkare'],
  club: ['klubb', 'klubbnamn', 'förening', 'forening', 'föreningsnamn', 'organisation', 'organisationsnamn', 'club', 'clubname', 'team', 'organisationname'],
  cls: ['klass', 'klassnamn', 'tävlingsklass', 'class', 'classname', 'category', 'tävlingsklassnamn'],
  id: ['personid', 'idrottsid', 'licens', 'licensnummer', 'licensnr', 'ssfid', 'competitorid'],
  disc: ['disciplin', 'discipline', 'gren'],
  born: ['född', 'fodd', 'födelsedatum', 'födelseår', 'birthdate', 'dateofbirth', 'birthyear', 'yob', 'born'],
  status: ['status', 'anmälningsstatus', 'entrystatus'],
} as const;
type Col = keyof typeof COLS;

function headerIndex(row: readonly string[]): Partial<Record<Col, number>> {
  const idx: Partial<Record<Col, number>> = {};
  row.forEach((h, i) => {
    const k = norm(h);
    for (const c of Object.keys(COLS) as Col[]) if (idx[c] === undefined && (COLS[c] as readonly string[]).includes(k)) idx[c] = i;
  });
  return idx;
}
const usable = (i: Partial<Record<Col, number>>) => (i.last !== undefined || i.name !== undefined) && (i.club !== undefined || i.cls !== undefined);

/** Avanmälda/strukna i själva filen räknas inte som anmälda. */
const CANCELLED = /avanm|struk|återbud|aterbud|cancel|withdraw|strök/i;

/** Tabell (Excel/CSV) → anmälda. Rubrikraden letas upp bland de första raderna. */
export function rowsToTaEntries(rows: unknown[][]): TaFile {
  const cells = rows.map(r => r.map(x => (x === null || x === undefined ? '' : x instanceof Date ? x.toISOString().slice(0, 10) : String(x).trim())));
  const h = cells.slice(0, 15).findIndex(r => usable(headerIndex(r)));
  if (h < 0) throw new Error('Hittar inga kolumner för namn och klubb/klass. Är det anmälningsfilen från SSF TA?');
  const idx = headerIndex(cells[h]!);
  const warnings: string[] = [];
  const entries: TaEntry[] = [];
  let cancelled = 0, otherDisc = 0;
  const body = cells.slice(h + 1);
  // Tävlingen kan ha flera discipliner i samma anmälningsfil: ta bara parallellen om den finns.
  const onlyPsl = idx.disc !== undefined && body.some(r => /parallel/i.test(r[idx.disc!] ?? ''));
  body.forEach((r, i) => {
    const get = (c: Col) => (idx[c] !== undefined ? r[idx[c]!] ?? '' : '');
    let first = get('first'), last = get('last');
    if (!first && !last && get('name')) [first, last] = splitName(get('name'));
    if (!first && !last) return;
    if (CANCELLED.test(get('status'))) { cancelled++; return; }
    if (onlyPsl && !/parallel/i.test(get('disc'))) { otherDisc++; return; }
    const id = get('id');
    entries.push({
      key: `t${h + i + 2}`, firstName: first, lastName: last, club: get('club'), className: get('cls'),
      ...(id ? { personId: id } : {}), ...(get('born') ? { born: get('born') } : {}),
    });
  });
  if (otherDisc) warnings.push(`${otherDisc} anmälningar gäller andra discipliner än parallellslalom och räknas inte.`);
  if (cancelled) warnings.push(`${cancelled} rader är avanmälda i filen och räknas inte.`);
  if (idx.cls === undefined) warnings.push('Filen saknar klass. Åkarna matchas på namn och klubb.');
  return { entries, warnings };
}

function splitName(full: string): [string, string] {
  if (full.includes(',')) { const [l, f] = full.split(',', 2); return [(f ?? '').trim(), l!.trim()]; }
  const p = full.split(/\s+/).filter(Boolean);
  const last = p.pop() ?? '';
  return [p.join(' '), last];
}

const local = (n: string) => n.replace(/^.*:/, '');

/** Första bladet med anmälda åkare ("Anmälningar"; "Laganmälningar" hoppas över). */
function fromSheets(sheets: { sheet: string; data: unknown }[]): TaFile {
  const errors: string[] = [];
  const ordered = [...sheets].sort((a, b) => Number(/^lag/i.test(a.sheet)) - Number(/^lag/i.test(b.sheet)));
  for (const s of ordered) {
    try { const r = rowsToTaEntries(s.data as unknown[][]); if (r.entries.length) return r; } catch (e) { errors.push((e as Error).message); }
  }
  throw new Error(errors[0] ?? 'Hittar inga anmälda i filen.');
}

/** Läser .xls, .xlsx, .csv/.txt eller .zip (SSFEntry) från SSF TA. */
export async function importEntryFile(file: File): Promise<TaFile> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.zip')) {
    const { unzipSync } = await import('fflate');
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const name = Object.keys(files).find(n => /\.(xls|xlsx|csv|txt)$/i.test(n) && !n.startsWith('__MACOSX'));
    if (!name) throw new Error('Zip-filen innehåller ingen Excel- eller CSV-fil.');
    const inner = new File([files[name]! as BlobPart], name.split('/').pop()!);
    return importEntryFile(inner);
  }
  if (lower.endsWith('.xlsx')) {
    const { default: readXlsx } = await import('read-excel-file/browser');
    return fromSheets(await readXlsx(file));
  }
  const buf = await file.arrayBuffer();
  if (lower.endsWith('.xls')) {
    const { readXls } = await import('./xls');
    return fromSheets(readXls(buf).map(s => ({ sheet: s.sheet, data: s.data })));
  }
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf);
  return rowsToTaEntries(parseCsv(text));
}

// ---------------------------------------------------------------------------
// Matchning mot resultatlistan

/** Gemener, utan accenter, skiljetecken och dubbla mellanslag. "Åre SLK" ≈ "are slk". */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const foldCls = (s: string) => fold(s).replace(/\s/g, '');
const fullName = (x: { firstName: string; lastName: string }) => fold(`${x.firstName} ${x.lastName}`);

export interface TaMatch {
  ta: TaEntry;
  entryId: string;
  /** Säker: samma ID, eller samma namn och klubb. Osäker ska granskas. */
  sure: boolean;
  note?: string;
}

export interface TaMatchResult {
  matched: TaMatch[];
  /** Flera i resultatlistan med samma namn och klubb. */
  ambiguous: { ta: TaEntry; candidates: string[] }[];
  /** Anmälda som inte finns i resultatlistan. */
  missing: TaEntry[];
  /** I resultatlistan men inte anmälda (id). */
  notEntered: string[];
}

/**
 * Para ihop anmälningsfilen med resultatlistan.
 * Ordning: samma IdrottsID → samma namn och klubb (klass skiljer
 * om det finns flera) → samma namn men annan klubb (osäker, ska granskas).
 * `choices` är adminens egna val: TA-nyckel → åkarens id, eller null för "ingen av dem".
 */
export function matchEntries(entries: readonly SlEntry[], ta: readonly TaEntry[], choices: Record<string, string | null> = {}): TaMatchResult {
  const taken = new Set<string>();
  const matched: TaMatch[] = [];
  const ambiguous: TaMatchResult['ambiguous'] = [];
  const missing: TaEntry[] = [];
  const byId = new Map(entries.map(e => [e.id, e]));
  const free = (e: SlEntry) => !taken.has(e.id);
  const take = (t: TaEntry, e: SlEntry, sure: boolean, note?: string) => { taken.add(e.id); matched.push({ ta: t, entryId: e.id, sure, ...(note ? { note } : {}) }); };

  const rest: TaEntry[] = [];
  for (const t of ta) {
    const c = choices[t.key];
    if (c === null) { missing.push(t); continue; }
    const chosen = c ? byId.get(c) : undefined;
    if (chosen && free(chosen)) { take(t, chosen, true, 'Vald för hand'); continue; }
    const pid = t.personId?.trim().toLowerCase();
    const hit = pid ? entries.find(e => free(e) && e.personId?.trim().toLowerCase() === pid) : undefined;
    if (hit) take(t, hit, true); else rest.push(t);
  }
  // Säkra först (namn + klubb), sedan osäkra, så att en osäker inte tar en annans plats.
  const later: TaEntry[] = [];
  for (const t of rest) {
    const n = fullName(t), club = fold(t.club);
    let cands = entries.filter(e => free(e) && fullName(e) === n && (!club || fold(e.club) === club));
    if (cands.length > 1 && t.className) {
      const byCls = cands.filter(e => foldCls(e.className) === foldCls(t.className));
      if (byCls.length) cands = byCls;
    }
    if (cands.length === 1) take(t, cands[0]!, true);
    else if (cands.length > 1) ambiguous.push({ ta: t, candidates: cands.map(e => e.id) });
    else later.push(t);
  }
  for (const t of later) {
    const n = fullName(t);
    const sameName = entries.filter(e => free(e) && fullName(e) === n);
    if (sameName.length === 1) { take(t, sameName[0]!, false, `Klubben skiljer: ${sameName[0]!.club || '–'} i resultatlistan, ${t.club || '–'} i anmälan`); continue; }
    if (sameName.length > 1) { ambiguous.push({ ta: t, candidates: sameName.map(e => e.id) }); continue; }
    // Samma efternamn och klubb, förnamn som börjar likadant ("Anna" / "Anna-Karin").
    const f = fold(t.firstName), l = fold(t.lastName), club = fold(t.club);
    const near = entries.filter(e => free(e) && fold(e.lastName) === l && (!club || fold(e.club) === club) && f && (fold(e.firstName).startsWith(f) || f.startsWith(fold(e.firstName))));
    if (near.length === 1) take(t, near[0]!, false, `Förnamnet skiljer: ${near[0]!.firstName} i resultatlistan`);
    else missing.push(t);
  }
  const notEntered = entries.filter(e => !e.manual && !taken.has(e.id)).map(e => e.id);
  return { matched, ambiguous, missing, notEntered };
}

/**
 * Markera anmälda: åkare från resultatlistan blir anmälda till PSL bara om de
 * matchats mot anmälningsfilen. Handinlagda åkare lämnas som de är.
 */
export function applyEntryFile(entries: readonly SlEntry[], result: TaMatchResult): SlEntry[] {
  const inFile = new Set(result.matched.map(m => m.entryId));
  return entries.map(e => (e.manual ? e : { ...e, psl: inFile.has(e.id) }));
}

/** Klassen i resultatlistan som motsvarar anmälans klass ("D13-14" ≈ "D 13-14"), annars anmälans. */
export function classFor(t: TaEntry, classes: readonly string[]): string {
  return classes.find(c => foldCls(c) === foldCls(t.className)) ?? t.className;
}
