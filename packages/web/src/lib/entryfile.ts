/**
 * Anmälningsfil från SSF TA (Tävlingsadministration på IdrottOnline).
 *
 * I parallellen får bara de som står i anmälningsfilen vara med, även om de
 * finns i resultatlistan (SL) som rankingen görs från.
 *
 * Formatet är inte publikt beskrivet. Kolumnerna känns därför igen på
 * rubriken, på samma sätt som startlistorna. SSF Timing-manualen (3.2.3) visar
 * kolumnerna Fiscode, Efternamn, Förnamn, Klubbnamn, Klass, Clubid, Land, Kön
 * och Född.
 *
 * Riktig fil (SSF TA, december 2026): SSFEntry_<tävlings-id>_<datum>.zip med en
 * gammal .xls. Bladet "Anmälningar" har kolumnerna Klass, Disciplin,
 * Anmälningsdatum, PersonID (IdrottsID, "IID…"), FIS-kod, Efternamn, Förnamn,
 * Kön, Födelsedatum, Klubb, Nation, FIS-punkter, Chipnr, VasaID, Anm.avgift och
 * Betalt. Bladet "Laganmälningar" används inte.
 * XML-läsningen är en gissning (för säkerhets skull).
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
  /** IdrottsID (PersonID) och/eller FIS-kod om filen har det. */
  ids?: string[];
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
  fis: ['fiscode', 'fiskod'],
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
    const ids = [get('id'), get('fis')].filter(Boolean);
    entries.push({
      key: `t${h + i + 2}`, firstName: first, lastName: last, club: get('club'), className: get('cls'),
      ...(ids.length ? { ids } : {}), ...(get('born') ? { born: get('born') } : {}),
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

/**
 * XML → tabell. Varje element som har namnfält (som underelement eller
 * attribut) blir en rad; underelement plattas ut ("Club/Name" → "club name" och "name").
 */
export function xmlToRows(xml: string): string[][] {
  type El = { tag: string; attrs: Record<string, string>; kids: El[]; text: string };
  const root: El = { tag: '#root', attrs: {}, kids: [], text: '' };
  const stack: El[] = [root];
  const ent = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)([^>]*?)(\/?)>|([^<]+)/g;
  for (let m; (m = re.exec(xml));) {
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of m[4]!.matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs[local(a[1]!)] = ent(a[3] ?? a[4] ?? '');
      const el: El = { tag: local(m[3]), attrs, kids: [], text: '' };
      top.kids.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6]) top.text += ent(m[6]);
  }
  /** Antal element med förnamn/efternamn direkt (underelement utan barn, eller attribut) i trädet. */
  const nameKey = (k: string) => inCol('first', k) || inCol('last', k);
  const direct = (el: El) => Object.keys(el.attrs).some(nameKey) || el.kids.some(k => !k.kids.length && nameKey(k.tag));
  const count = new Map<El, number>();
  const countOf = (el: El): number => {
    const n = (el !== root && direct(el) ? 1 : 0) + el.kids.reduce((s, k) => s + countOf(k), 0);
    count.set(el, n);
    return n;
  };
  countOf(root);
  /** Fält i en post: sökväg av taggar, t.ex. ["Club", "Name"] → klubb. */
  const colOf = (path: string[]): Col | undefined => {
    const last = path[path.length - 1]!, parent = path[path.length - 2];
    if (parent && inCol('name', last) && !inCol('name', parent)) {
      for (const c of ['club', 'cls'] as Col[]) if (inCol(c, parent)) return c;
      if (/person|competitor|athlete|deltagare|åkare/i.test(parent)) return 'name';
      return undefined;
    }
    if (parent && /^id$/i.test(last) && /person|competitor|athlete/i.test(parent)) return 'id';
    if (parent && /^code$/i.test(last) && /fis/i.test(parent)) return 'fis';
    return (Object.keys(COLS) as Col[]).find(c => inCol(c, last));
  };
  const records: Partial<Record<Col, string>>[] = [];
  const collect = (el: El, path: string[], rec: Partial<Record<Col, string>>, depth: number) => {
    const put = (p: string[], v: string) => { const c = colOf(p); if (c && v && rec[c] === undefined) rec[c] = v; };
    for (const [k, v] of Object.entries(el.attrs)) put([...path, k], v);
    for (const k of el.kids) {
      const p = [...path, k.tag];
      if (!k.kids.length) put(p, k.text.trim());
      else if (depth < 4) collect(k, p, rec, depth + 1);
      for (const [a, v] of Object.entries(k.attrs)) if (!k.kids.length) put([...p, a], v);
    }
    // <Club>IFK Sala</Club> med attribut: texten gäller elementet självt.
    if (path.length && !el.kids.length && el.text.trim()) put(path, el.text.trim());
  };
  // Posten är det översta elementet som bara rymmer en person.
  const walk = (el: El) => {
    if (el !== root && count.get(el) === 1) {
      const rec: Partial<Record<Col, string>> = {};
      collect(el, [], rec, 0);
      records.push(rec);
      return;
    }
    el.kids.forEach(walk);
  };
  walk(root);
  if (!records.length) return [];
  const cols = (Object.keys(COLS) as Col[]).filter(c => records.some(r => r[c] !== undefined));
  return [cols.map(c => COLS[c][0]), ...records.map(r => cols.map(c => r[c] ?? ''))];
}
const inCol = (c: Col, k: string) => (COLS[c] as readonly string[]).includes(norm(k));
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

/** Läser .xls, .xlsx, .csv/.txt, .xml eller .zip (SSFEntry) från SSF TA. */
export async function importEntryFile(file: File): Promise<TaFile> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.zip')) {
    const { unzipSync } = await import('fflate');
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const name = Object.keys(files).find(n => /\.(xml|xlsx|xls|csv|txt)$/i.test(n) && !n.startsWith('__MACOSX'));
    if (!name) throw new Error('Zip-filen innehåller ingen XML-, Excel- eller CSV-fil.');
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
  if (lower.endsWith('.xml') || /^\s*(﻿)?<\?xml|^\s*</.test(text)) {
    const rows = xmlToRows(text);
    if (!rows.length) throw new Error('Hittar inga åkare i XML-filen. Skicka gärna filen så lägger vi till formatet.');
    return rowsToTaEntries(rows);
  }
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
 * Ordning: samma ID (FIS-kod/IdrottsID) → samma namn och klubb (klass skiljer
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
    const ids = new Set((t.ids ?? []).map(x => x.trim().toLowerCase()));
    const hit = ids.size ? entries.find(e => free(e) && !!e.personId && ids.has(e.personId.trim().toLowerCase())) : undefined;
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
