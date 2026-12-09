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
import type { SlEntry } from '@psl/psl';
import type { TaClass, TaEvent, TaPerson } from '@psl/alpine';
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
  /** Disciplin enligt filen ("Slalom", "Storslalom", "Parallellslalom" …). */
  discipline?: string;
  /** Kön enligt filen (L/M, D/H …). */
  gender?: string;
  /** Övriga uppgifter om åkaren i SSF TA (för en framtida resultatfil). */
  ta?: TaPerson;
  /** Klassen i SSF TA (bara XML). */
  taClass?: TaClass;
}

export interface EntryOptions {
  /** Alpint: ta med alla discipliner (vyn filtrerar). Standard är bara parallellen om den finns. */
  allDisciplines?: boolean;
}

export interface TaFile {
  entries: TaEntry[];
  warnings: string[];
  /** Tävlingens officiella namn, om filen har det (XML: RaceName; Excel: se competitionNameOf). */
  competitionName?: string;
  /** Från XML-filen: tävlingsdag (ÅÅÅÅ-MM-DD), plats och arrangör. */
  raceDate?: string;
  place?: string;
  organizer?: string;
  /** Från XML-filen: alla uppgifter om tävlingen i SSF TA. */
  event?: TaEvent;
}

/** Tar bort tomma fält, så att bara det filen hade sparas. */
function compact<T extends object>(o: T): T | undefined {
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as T;
  return Object.keys(out).length ? out : undefined;
}

// ---------------------------------------------------------------------------
// SSF TA:s XML-format (SSFEntry Version 1.4.0, SSFEntries.xsd), sett i en riktig
// fil från Hampus 2026-12-09:
//   <SSFEntry><EventHeader><EventName/><Place/><Organizer/></EventHeader>
//   <RaceHeader><RaceName/><RaceDate/></RaceHeader>
//   <Entry><Class Sex=…>D 13-14</Class><Discipline Code="SG">Super-G</Discipline>
//     <SingleEntry><Person Id="IID…"><Lastname/><Firstname/><Sex/><BirthDate/>
//       <Organization>Klubb</Organization></Person></SingleEntry>…</Entry>…

const unescapeXml = (s: string) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Texten i första elementet med namnet (utan namnrymd), eller ''. */
function xmlText(xml: string, tag: string): string {
  const m = new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`).exec(xml);
  return m?.[1] !== undefined ? unescapeXml(m[1]).trim() : '';
}
function xmlAttr(xml: string, tag: string, attr: string): string {
  const m = new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*)>`).exec(xml);
  const a = m && new RegExp(`\\b${attr}\\s*=\\s*"([^"]*)"`).exec(m[1]!);
  return a ? unescapeXml(a[1]!).trim() : '';
}
/** Elementen med namnet: attributtexten och innehållet. */
function xmlElements(xml: string, tag: string): { attrs: string; body: string }[] {
  return [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*)>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'g'))].map(m => ({ attrs: m[1]!, body: m[2]! }));
}
const xmlBlocks = (xml: string, tag: string) => xmlElements(xml, tag).map(e => e.body);
function attrOf(attrs: string, attr: string): string {
  const a = new RegExp(`\\b${attr}\\s*=\\s*"([^"]*)"`).exec(attrs);
  return a ? unescapeXml(a[1]!).trim() : '';
}

/** Läser SSF TA:s XML-anmälningsfil. */
export function parseSsfEntryXml(text: string, opts: EntryOptions = {}): TaFile {
  if (!/<SSFEntry\b/.test(text)) throw new Error('XML-filen är inte en anmälningsfil från SSF TA (saknar SSFEntry).');
  const race = xmlBlocks(text, 'RaceHeader')[0] ?? '';
  const event = xmlBlocks(text, 'EventHeader')[0] ?? '';
  const entries: TaEntry[] = [];
  const warnings: string[] = [];
  const elems = xmlElements(text, 'Entry');
  const all = elems.map(e => e.body);
  const onlyPsl = !opts.allDisciplines && all.some(e => /parallel/i.test(xmlText(e, 'Discipline')));
  let otherDisc = 0, n = 0;
  for (const { attrs, body: e } of elems) {
    const cls = xmlText(e, 'Class');
    const disc = xmlText(e, 'Discipline') || xmlAttr(e, 'Discipline', 'Code');
    const entryId = attrOf(attrs, 'Id');
    const taClass = compact<TaClass>({
      entryId, classId: xmlAttr(e, 'Class', 'Id'), fromAge: xmlAttr(e, 'Class', 'FromAge'), toAge: xmlAttr(e, 'Class', 'ToAge'),
      sex: xmlAttr(e, 'Class', 'Sex'), disciplineId: xmlAttr(e, 'Discipline', 'Id'), disciplineCode: xmlAttr(e, 'Discipline', 'Code'),
      discipline: xmlText(e, 'Discipline'), raceCategoryCode: xmlAttr(e, 'RaceCategory', 'Code'), raceCategory: xmlText(e, 'RaceCategory'),
      fValue: xmlAttr(e, 'FisDiscipline', 'Fvalue'), maxPoints: xmlAttr(e, 'FisDiscipline', 'MaxPoints'), adder: xmlAttr(e, 'FisDiscipline', 'Adder'),
    });
    for (const { attrs: sa, body: s } of xmlElements(e, 'SingleEntry')) {
      n++;
      if (onlyPsl && !/parallel/i.test(disc)) { otherDisc++; continue; }
      const p = xmlBlocks(s, 'Person')[0] ?? s;
      const id = xmlAttr(s, 'Person', 'Id');
      const born = xmlText(p, 'BirthDate'), gender = xmlText(p, 'Sex');
      const ta = compact<TaPerson>({
        sex: gender, nation: xmlText(p, 'Nation'), organizationId: xmlAttr(p, 'Organization', 'Id'),
        districtId: xmlAttr(p, 'District', 'Id'), district: xmlText(p, 'District'),
        createDate: attrOf(sa, 'CreateDate'), modifyDate: attrOf(sa, 'ModifyDate'),
        fisCode: xmlText(p, 'FisCode'), fisFirstname: xmlText(p, 'FisFirstname'), fisLastname: xmlText(p, 'FisLastname'),
      });
      entries.push({
        key: `x${n}`, firstName: xmlText(p, 'Firstname'), lastName: xmlText(p, 'Lastname'),
        club: xmlText(p, 'Organization'), className: cls,
        ...(id ? { personId: id } : {}), ...(born ? { born } : {}), ...(disc ? { discipline: disc } : {}), ...(gender ? { gender } : {}),
        ...(ta ? { ta } : {}), ...(taClass ? { taClass } : {}),
      });
    }
  }
  if (otherDisc) warnings.push(`${otherDisc} anmälningar gäller andra discipliner än parallellslalom och räknas inte.`);
  const name = xmlText(race, 'RaceName') || xmlText(event, 'EventName');
  const date = xmlText(race, 'RaceDate'), place = xmlText(event, 'Place'), org = xmlText(event, 'Organizer');
  const ev = compact<TaEvent>({
    version: xmlAttr(text, 'SSFEntry', 'Version'),
    eventId: xmlAttr(text, 'EventHeader', 'Id'), eventName: xmlText(event, 'EventName'), sector: xmlText(event, 'Sector'),
    season: xmlText(event, 'Season'), seasonCode: xmlAttr(event, 'Season', 'Code'), geographicalScope: xmlText(event, 'GeographicalScope'),
    eventType: xmlText(event, 'EventType'), place, website: xmlText(event, 'Website'), organizerId: xmlAttr(event, 'Organizer', 'Id'), organizer: org,
    raceId: xmlAttr(text, 'RaceHeader', 'Id'), raceName: xmlText(race, 'RaceName'), raceDate: date,
    fisListNo: attrOf(/<RankingList\b([^>]*\bType="FIS"[^>]*)>/.exec(text)?.[1] ?? '', 'ListNo'),
  });
  return {
    entries, warnings, ...(ev ? { event: ev } : {}),
    ...(name ? { competitionName: name } : {}), ...(date ? { raceDate: date } : {}),
    ...(place ? { place } : {}), ...(org ? { organizer: org } : {}),
  };
}

/** Rubriker eller etiketter som anger tävlingens namn. */
const NAME_LABELS = ['tävling', 'tävlingsnamn', 'tävlingensnamn', 'arrangemang', 'arrangemangsnamn', 'evenemang', 'evenemangsnamn', 'competition', 'competitionname', 'event', 'eventname'];

/**
 * Tävlingens namn ur en tabell. GISSNING om var SSF TA lägger det (inte sett i
 * riktig fil): en kolumn "Tävling" bland anmälningarna, en etikett "Tävling:"
 * med värdet i cellen intill eller efter kolon, eller en ensam rubriktext ovanför
 * kolumnrubrikerna.
 */
export function competitionNameOf(rows: unknown[][], headerRow = -1): string {
  const cells = rows.map(r => (r ?? []).map(x => (x === null || x === undefined || x instanceof Date ? '' : String(x).trim())));
  const isLabel = (s: string) => NAME_LABELS.includes(norm(s.replace(/:$/, '')));
  // Kolumn i rubrikraden.
  if (headerRow >= 0) {
    const col = (cells[headerRow] ?? []).findIndex(isLabel);
    if (col >= 0) { const v = cells.slice(headerRow + 1).map(r => r[col] ?? '').find(Boolean); if (v) return v; }
  }
  const top = headerRow >= 0 ? cells.slice(0, headerRow) : cells.slice(0, 30);
  // Etikett: "Tävling: X" i en cell, eller "Tävling" | "X".
  for (const r of top) {
    for (let i = 0; i < r.length; i++) {
      const c = r[i]!;
      const m = /^([^:]{3,30}):\s*(.+)$/.exec(c);
      if (m && isLabel(m[1]!)) return m[2]!.trim();
      if (isLabel(c)) { const v = r.slice(i + 1).find(Boolean); if (v) return v; }
    }
  }
  // Ensam text ovanför kolumnrubrikerna (rubriken på listan).
  if (headerRow > 0) {
    for (const r of top) {
      const texts = r.filter(Boolean);
      if (texts.length === 1 && /\p{L}/u.test(texts[0]!) && texts[0]!.length >= 4 && !/^anmäl/i.test(texts[0]!)) return texts[0]!;
    }
  }
  return '';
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
  gender: ['kön', 'kon', 'gender', 'sex'],
  nation: ['nation', 'land', 'nationality', 'country'],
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
export function rowsToTaEntries(rows: unknown[][], opts: EntryOptions = {}): TaFile {
  const cells = rows.map(r => r.map(x => (x === null || x === undefined ? '' : x instanceof Date ? x.toISOString().slice(0, 10) : String(x).trim())));
  const h = cells.slice(0, 15).findIndex(r => usable(headerIndex(r)));
  if (h < 0) throw new Error('Hittar inga kolumner för namn och klubb/klass. Är det anmälningsfilen från SSF TA?');
  const idx = headerIndex(cells[h]!);
  const warnings: string[] = [];
  const entries: TaEntry[] = [];
  let cancelled = 0, otherDisc = 0;
  const body = cells.slice(h + 1);
  // Tävlingen kan ha flera discipliner i samma anmälningsfil: ta bara parallellen om den finns.
  const onlyPsl = !opts.allDisciplines && idx.disc !== undefined && body.some(r => /parallel/i.test(r[idx.disc!] ?? ''));
  body.forEach((r, i) => {
    const get = (c: Col) => (idx[c] !== undefined ? r[idx[c]!] ?? '' : '');
    let first = get('first'), last = get('last');
    if (!first && !last && get('name')) [first, last] = splitName(get('name'));
    if (!first && !last) return;
    if (CANCELLED.test(get('status'))) { cancelled++; return; }
    if (onlyPsl && !/parallel/i.test(get('disc'))) { otherDisc++; return; }
    const id = get('id');
    const ta = compact<TaPerson>({ sex: get('gender'), nation: get('nation') });
    entries.push({
      key: `t${h + i + 2}`, firstName: first, lastName: last, club: get('club'), className: get('cls'),
      ...(id ? { personId: id } : {}), ...(get('born') ? { born: get('born') } : {}),
      ...(get('disc') ? { discipline: get('disc') } : {}), ...(get('gender') ? { gender: get('gender') } : {}),
      ...(ta ? { ta } : {}),
    });
  });
  if (otherDisc) warnings.push(`${otherDisc} anmälningar gäller andra discipliner än parallellslalom och räknas inte.`);
  if (cancelled) warnings.push(`${cancelled} rader är avanmälda i filen och räknas inte.`);
  if (idx.cls === undefined) warnings.push('Filen saknar klass. Åkarna matchas på namn och klubb.');
  const competitionName = competitionNameOf(rows, h);
  return { entries, warnings, ...(competitionName ? { competitionName } : {}) };
}

function splitName(full: string): [string, string] {
  if (full.includes(',')) { const [l, f] = full.split(',', 2); return [(f ?? '').trim(), l!.trim()]; }
  const p = full.split(/\s+/).filter(Boolean);
  const last = p.pop() ?? '';
  return [p.join(' '), last];
}

const local = (n: string) => n.replace(/^.*:/, '');

/** Första bladet med anmälda åkare ("Anmälningar"; "Laganmälningar" hoppas över). */
function fromSheets(sheets: { sheet: string; data: unknown }[], opts: EntryOptions): TaFile {
  const errors: string[] = [];
  const ordered = [...sheets].sort((a, b) => Number(/^lag/i.test(a.sheet)) - Number(/^lag/i.test(b.sheet)));
  for (const s of ordered) {
    try {
      const r = rowsToTaEntries(s.data as unknown[][], opts);
      if (!r.entries.length) continue;
      // Namnet kan också stå på ett eget blad (t.ex. "Tävling" eller "Information").
      if (!r.competitionName) {
        for (const o of sheets) {
          if (o === s || /^lag/i.test(o.sheet)) continue;
          const n = competitionNameOf(o.data as unknown[][]);
          if (n) { r.competitionName = n; break; }
        }
      }
      return r;
    } catch (e) { errors.push((e as Error).message); }
  }
  throw new Error(errors[0] ?? 'Hittar inga anmälda i filen.');
}

/** Läser .xml, .xls, .xlsx, .csv/.txt eller .zip (SSFEntry) från SSF TA. */
export async function importEntryFile(file: File, opts: EntryOptions = {}): Promise<TaFile> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.zip')) {
    const { unzipSync } = await import('fflate');
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const name = Object.keys(files).find(n => /\.(xml|xls|xlsx|csv|txt)$/i.test(n) && !n.startsWith('__MACOSX'));
    if (!name) throw new Error('Zip-filen innehåller ingen XML-, Excel- eller CSV-fil.');
    const inner = new File([files[name]! as BlobPart], name.split('/').pop()!);
    return importEntryFile(inner, opts);
  }
  if (lower.endsWith('.xlsx')) {
    const { default: readXlsx } = await import('read-excel-file/browser');
    return fromSheets(await readXlsx(file), opts);
  }
  const buf = await file.arrayBuffer();
  if (lower.endsWith('.xls')) {
    const { readXls } = await import('./xls');
    return fromSheets(readXls(buf).map(s => ({ sheet: s.sheet, data: s.data })), opts);
  }
  if (lower.endsWith('.xml')) return parseSsfEntryXml(new TextDecoder('utf-8').decode(buf), opts);
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf);
  return rowsToTaEntries(parseCsv(text), opts);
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
  /** Hur paret hittades. */
  by: 'id' | 'namn' | 'hand';
}

export interface TaMatchResult {
  matched: TaMatch[];
  /** Samma namn, klass och klubb ger flera träffar i resultatlistan: admin väljer. */
  ambiguous: { ta: TaEntry; candidates: string[] }[];
  /** Anmälda som inte finns i resultatlistan. */
  missing: TaEntry[];
  /** I resultatlistan men inte anmälda (id). */
  notEntered: string[];
}

/**
 * Para ihop anmälningsfilen med resultatlistan (Hampus regel 2026-12-08):
 * har åkaren i resultatlistan ett IdrottsID matchas den bara på det, annars på
 * namn + klass + klubb. Ger det flera träffar varnas det och admin väljer.
 * `choices` är adminens egna val: anmälans nyckel → åkarens id, eller null för "ingen av dem".
 */
export function matchEntries(entries: readonly SlEntry[], ta: readonly TaEntry[], choices: Record<string, string | null> = {}): TaMatchResult {
  const taken = new Set<string>();
  const matched: TaMatch[] = [];
  const ambiguous: TaMatchResult['ambiguous'] = [];
  const missing: TaEntry[] = [];
  const byId = new Map(entries.map(e => [e.id, e]));
  const free = (e: SlEntry) => !taken.has(e.id);
  const take = (t: TaEntry, e: SlEntry, by: TaMatch['by']) => { taken.add(e.id); matched.push({ ta: t, entryId: e.id, by }); };
  const pidOf = (x: { personId?: string }) => x.personId?.trim().toLowerCase() || '';

  // Först egna val och ID, så att namnmatchningen inte tar någon annans plats.
  const rest: TaEntry[] = [];
  for (const t of ta) {
    const c = choices[t.key];
    if (c === null) { missing.push(t); continue; }
    const chosen = c ? byId.get(c) : undefined;
    if (chosen && free(chosen)) { take(t, chosen, 'hand'); continue; }
    const pid = pidOf(t);
    const hit = pid ? entries.find(e => free(e) && pidOf(e) === pid) : undefined;
    if (hit) take(t, hit, 'id'); else rest.push(t);
  }
  for (const t of rest) {
    const n = fullName(t), cls = foldCls(t.className), club = fold(t.club);
    // Åkare med IdrottsID i resultatlistan matchas bara på ID.
    const cands = entries.filter(e => free(e) && !pidOf(e) && fullName(e) === n && foldCls(e.className) === cls && fold(e.club) === club);
    if (cands.length === 1) take(t, cands[0]!, 'namn');
    else if (cands.length > 1) ambiguous.push({ ta: t, candidates: cands.map(e => e.id) });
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
  const taOf = new Map(result.matched.map(m => [m.entryId, m.ta]));
  return entries.map(e => {
    const t = taOf.get(e.id);
    const out = e.manual ? e : { ...e, psl: !!t };
    return t ? withTa(out, t) : out;
  });
}

/** Lägg SSF TA:s uppgifter om åkaren på posten i listan (IdrottsID, födelsedatum m.m.). */
export function withTa(e: SlEntry, t: TaEntry): SlEntry {
  return {
    ...e,
    ...(t.personId && !e.personId ? { personId: t.personId } : {}),
    ...(t.born ? { born: t.born } : {}),
    ...(t.ta ? { ta: t.ta } : {}),
    ...(t.taClass ? { taClass: t.taClass } : {}),
  };
}

/** Klassen i resultatlistan som motsvarar anmälans klass ("D13-14" ≈ "D 13-14"), annars anmälans. */
export function classFor(t: TaEntry, classes: readonly string[]): string {
  return classes.find(c => foldCls(c) === foldCls(t.className)) ?? t.className;
}
