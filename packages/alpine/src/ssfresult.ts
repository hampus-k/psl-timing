/**
 * Resultatfil för uppladdning till SSF TA (SSFResults, samma form som SSF Timing
 * 2025-2026 exporterar: SSFTA_<raceId>_<ÅÅÅÅ-MM-DD>.XML).
 *
 * Formen är avläst från en riktig export från SSF Timing (Hampus 2026-12-09):
 * ett <Result> per klass (Id = anmälans Entry-id i TA), Raceheader, AL_race med
 * tomma jury- och banuppgifter, AL_raceinfo och AL_classified med en
 * AL_ranked per klar åkare. Ej klara (andra exemplet, med DNF och DSQ):
 * AL_notranked Status=DNF/DSQ/DNS med Run (åket), Bib, Competitor, för DSQ
 * Gate med orsaken som text ("Port 5", utelämnas utan orsak), och AL_result med
 * varje åkt åk: "0:26.06" (Status OK) eller statusen som text. Final är alltid "0"
 * (Hampus 2026-12-09).
 *
 * Tredje exemplet (GS i ett åk med U8 "Mix 0-8"): klasserna i namnordning, även
 * tomma klasser, tomt <Time Run="2"> i ett åk, U8 med Rank 0 och "OK" i stället
 * för tider, DNS finns inte med, Gate = portnumret, felstavat <Forrunner Order="5">.
 *
 * Racepoäng = F × (tid / vinnartid − 1), avrundat till hundradelar. Stämmer med
 * exemplet (F = 1190 i SG).
 */
import { classResults, type ResultRow } from './results.js';
import { effectiveStatus } from './draw.js';
import { runTimeUs } from './race.js';
import type { AlpineClass, AlpineRacer, AlpineSetup, Ride } from './types.js';

export interface SsfResultOptions {
  /** Version av AlpinTiming, till Dataprocessingby. */
  appVersion?: string;
}

export interface SsfResultFile {
  fileName: string;
  xml: string;
  /** Klasser som inte kom med och varför. */
  skipped: { cls: string; reason: string }[];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** "0:21.87" – minuter, sekunder och hundradelar (trunkerat), som SSF Timing. */
export function ssfTime(us: number): string {
  const cs = Math.floor(us / 10_000);
  const m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60, c = cs % 100;
  return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

/** Racepoäng: F × (T / T0 − 1), två decimaler. */
export function racePoints(timeUs: number, winnerUs: number, f: number): string {
  if (!(f > 0) || winnerUs <= 0) return '';
  const p = f * (Math.floor(timeUs / 10_000) / Math.floor(winnerUs / 10_000) - 1);
  return (Math.round(p * 100 + 1e-9) / 100).toFixed(2);
}

/** Kategori i Raceheader: "Ung" för ungdom (som i exemplet), annars kategorins kod. */
const category = (c: AlpineClass) => {
  const code = c.ta?.raceCategoryCode ?? c.ta?.raceCategory ?? 'Ungdom';
  return /^ung/i.test(code) ? 'Ung' : code;
};

function tag(name: string, value: string | undefined, ind: string, attrs = ''): string {
  return value ? `${ind}<${name}${attrs}>${esc(value)}</${name}>` : `${ind}<${name}${attrs} />`;
}

function competitor(r: AlpineRacer, ind: string): string[] {
  const id = r.personId ? ` Id="${esc(r.personId)}"` : '';
  const org = r.ta?.organizationId ? ` Id="${esc(r.ta.organizationId)}"` : '';
  return [
    `${ind}<Competitor${id}>`,
    tag('Fiscode', r.ta?.fisCode, ind + '    '),
    tag('Lastname', r.lastName, ind + '    '),
    tag('Firstname', r.firstName, ind + '    '),
    `${ind}    <Sex Sex="${esc(r.ta?.sex ?? '')}" />`,
    tag('Nation', r.ta?.nation ?? 'SWE', ind + '    '),
    tag('Birthdate', r.born, ind + '    '),
    tag('Organization', r.club, ind + '    ', org),
    `${ind}</Competitor>`,
  ];
}

const person = (ind: string, el: string, attrs = '') => [
  `${ind}<${el}${attrs}>`, `${ind}    <Lastname />`, `${ind}    <Firstname />`, `${ind}    <Nation />`, `${ind}</${el}>`,
];


function ranked(row: ResultRow, winnerUs: number, f: number, runs: 1 | 2, ind: string): string[] {
  const i2 = ind + '    ', i3 = i2 + '    ';
  const times = [
    `${i3}<Time Run="1" Status="OK">${ssfTime(row.run1Us!)}</Time>`,
    // Tävling i ett åk: SSF Timing skriver ändå ett tomt åk 2.
    runs === 2 ? `${i3}<Time Run="2" Status="OK">${ssfTime(row.run2Us!)}</Time>` : `${i3}<Time Run="2" Status="OK" />`,
  ];
  return [
    `${ind}<AL_ranked Status="QLF">`,
    `${i2}<Rank>${row.rank}</Rank>`,
    `${i2}<Bib>${row.racer.bib}</Bib>`,
    ...competitor(row.racer, i2),
    `${i2}<AL_result>`,
    ...times,
    `${i3}<Totaltime>${ssfTime(row.timeUs!)}</Totaltime>`,
    tag('Racepoints', racePoints(row.timeUs!, winnerUs, f), i3),
    `${i3}<Difference>${ssfTime(row.timeUs! - winnerUs)}</Difference>`,
    `${i2}</AL_result>`,
    `${ind}</AL_ranked>`,
  ];
}

/**
 * Klass utan placering (U8, tredje exemplet "Mix 0-8"): Rank 0, tiderna ersatta
 * med "OK", ingen Difference. SSF Timing räknar racepoäng mot den första i
 * listan (därav negativa värden); vi gör likadant med listans ordning.
 */
function unrankedOk(row: ResultRow, firstUs: number, f: number, ind: string): string[] {
  const i2 = ind + '    ', i3 = i2 + '    ';
  return [
    `${ind}<AL_ranked Status="QLF">`,
    `${i2}<Rank>0</Rank>`,
    `${i2}<Bib>${row.racer.bib}</Bib>`,
    ...competitor(row.racer, i2),
    `${i2}<AL_result>`,
    `${i3}<Time Run="1" Status="OK">OK</Time>`,
    `${i3}<Time Run="2" Status="OK">OK</Time>`,
    `${i3}<Totaltime>OK</Totaltime>`,
    tag('Racepoints', row.timeUs != null ? racePointsSigned(row.timeUs, firstUs, f) : '', i3),
    `${i3}<Difference />`,
    `${i2}</AL_result>`,
    `${ind}</AL_ranked>`,
  ];
}

/** Som racePoints men tillåter negativa värden (U8 mot första i listan). */
function racePointsSigned(timeUs: number, refUs: number, f: number): string {
  if (!(f > 0) || refUs <= 0) return '';
  const p = f * (Math.floor(timeUs / 10_000) / Math.floor(refUs / 10_000) - 1);
  return (Math.round(p * 100 + (p >= 0 ? 1e-9 : -1e-9)) / 100).toFixed(2);
}

function notRanked(row: ResultRow, byRun: Map<string, Ride>, runs: 1 | 2, ind: string): string[] {
  const i2 = ind + '    ', i3 = i2 + '    ';
  const st = row.status ?? 'DNS';
  const times: string[] = [];
  for (const n of runs === 2 ? [1, 2] as const : [1] as const) {
    const r = byRun.get(`${n}:${row.racer.id}`);
    const s = effectiveStatus(r);
    if (!r || s === null) continue; // åket inte åkt (t.ex. fick inte starta åk 2)
    const us = s === 'OK' ? runTimeUs(r) : null;
    times.push(s === 'OK' && us !== null ? `${i3}<Time Run="${n}" Status="OK">${ssfTime(us)}</Time>` : `${i3}<Time Run="${n}" Status="${s}">${s}</Time>`);
  }
  return [
    `${ind}<AL_notranked Status="${st}">`,
    `${i2}<Run>${row.statusRun ?? 1}</Run>`,
    `${i2}<Bib>${row.racer.bib}</Bib>`,
    ...competitor(row.racer, i2),
    ...(st === 'DSQ' && row.dsqReason ? [`${i2}<Gate>${esc(row.dsqReason)}</Gate>`] : []),
    ...(times.length ? [`${i2}<AL_result>`, ...times, `${i2}</AL_result>`] : []),
    `${ind}</AL_notranked>`,
  ];
}

export function ssfResultXml(setup: AlpineSetup, rides: readonly Ride[], opts: SsfResultOptions = {}): SsfResultFile {
  const ta = setup.ta ?? {};
  const date = ta.raceDate ?? '';
  const [y = '', m = '', d = ''] = date.split('-');
  const skipped: SsfResultFile['skipped'] = [];
  const out: string[] = ['<?xml version="1.0" encoding="utf-8"?>', '<SSFResults Version="1.0.8.0.1">', `    <Race Id="${esc(ta.raceId ?? '')}" />`];
  const list = setup.runs === 2 ? 'total' : 1;
  const byRun = new Map(rides.map(r => [`${r.run}:${r.racerId}`, r]));
  // Klasserna i namnordning, som SSF Timing ("D 11-12" … "D 9-10", "H …", "Mix 0-8").
  const classes = classResults(setup, rides, list).sort((a, b) => (a.cls.name < b.cls.name ? -1 : a.cls.name > b.cls.name ? 1 : 0));
  for (const { cls, rows } of classes) {
    if (!cls.ta?.entryId) {
      if (rows.length) skipped.push({ cls: cls.name, reason: 'saknar anmälans id i SSF TA (läs in XML-anmälningsfilen)' });
      continue;
    }
    // Klass utan åkare kommer ändå med (tom), som i SSF Timings export.
    const unranked = cls.resultMode === 'unranked';
    const pending = rows.filter(r => r.status === null);
    if (pending.length) skipped.push({ cls: cls.name, reason: `${pending.length} åkare har inget resultat ännu och kom inte med` });
    const done = rows.filter(r => r.status === 'OK' && (unranked || r.rank !== undefined));
    // Som i exemplen från SSF Timing: åket där det tog slut, sedan startnummer.
    // DNS (startade inte) finns inte med i SSF Timings export.
    const notDone = rows.filter(r => r.status !== null && r.status !== 'OK' && r.status !== 'DNS').sort((a, b) => (a.statusRun ?? 1) - (b.statusRun ?? 1) || a.racer.bib - b.racer.bib);
    const winnerUs = done[0]?.timeUs ?? 0;
    const f = Number(cls.ta.fValue ?? '');
    const sex = cls.ta.sex ?? '';
    const I = '    ', I2 = I + I, I3 = I2 + I, I4 = I3 + I;
    out.push(
      `${I}<Result Id="${esc(cls.ta.entryId)}" Final="0">`,
      `${I2}<EntryClass Id="${esc(cls.ta.classId ?? '')}">${esc(cls.name)}</EntryClass>`,
      `${I2}<EntryDiscipline Id="0" Distance="">${esc(cls.ta.discipline ?? setup.discipline)}</EntryDiscipline>`,
      `${I2}<Raceheader Sector="AL" Sex="${esc(sex)}">`,
      tag('Season', ta.season ?? y, I3),
      `${I3}<Codex />`,
      `${I3}<Nation>SWE</Nation>`,
      `${I3}<Discipline>${esc(setup.discipline)}</Discipline>`,
      `${I3}<Category>${esc(category(cls))}</Category>`,
      `${I3}<Racedate>`, tag('Day', d, I4), tag('Month', m, I4), tag('Year', y, I4), `${I3}</Racedate>`,
      tag('Eventname', ta.raceName ?? setup.name, I3),
      `${I3}<Place />`,
      `${I3}<TD Function="Delegate">`, `${I4}<Tdnumber />`, `${I4}<Tdlastname />`, `${I4}<Tdfirstname />`, `${I4}<Tdnation />`, `${I3}</TD>`,
      `${I2}</Raceheader>`,
      `${I2}<AL_race>`,
      ...['Chiefrace', 'Referee', 'Assistantreferee'].flatMap(fn => [
        `${I3}<Jury Function="${fn}">`, `${I4}<Jurylastname />`, `${I4}<Juryfirstname />`, `${I4}<Jurynation />`, `${I3}</Jury>`,
      ]),
      `${I3}<Course Run="1">`,
      ...['Homologation', 'Starttime', 'Gates', 'Turninggates', 'Startelev', 'Finishelev', 'Length'].map(t => `${I4}<${t} />`),
      ...person(I4, 'Coursetter'),
      ...[1, 2, 3, 4, 5].flatMap(n => person(I4, 'Forerunner', ` Order="${n}"`)),
      // Felstavat dubblett-element som finns i alla SSF Timings exporter.
      ...person(I4, 'Forrunner', ' Order="5"'),
      `${I3}</Course>`,
      `${I3}<AL_raceinfo>`,
      ...['Snow', 'Weather', 'Temperatureatstart', 'Temperatureatfinish', 'Timingby'].map(t => `${I4}<${t} />`),
      tag('Dataprocessingby', `AlpinTiming${opts.appVersion ? ' ' + opts.appVersion : ''}`, I4),
      tag('Usedfislist', ta.fisListNo, I4),
      `${I4}<Appliedpenalty />`,
      `${I4}<Calculatedpenalty />`,
      tag('Fvalue', cls.ta.fValue, I4),
      `${I4}<Runs>${setup.runs}</Runs>`,
      `${I3}</AL_raceinfo>`,
      ...(done.length ? [`${I3}<AL_classified>`, ...done.flatMap(r => unranked ? unrankedOk(r, done[0]!.timeUs ?? 0, f, I4) : ranked(r, winnerUs, f, setup.runs, I4)), `${I3}</AL_classified>`] : [`${I3}<AL_classified />`]),
      ...(notDone.length ? [`${I3}<AL_notclassified>`, ...notDone.flatMap(r => notRanked(r, byRun, setup.runs, I4)), `${I3}</AL_notclassified>`] : [`${I3}<AL_notclassified />`]),
      `${I2}</AL_race>`,
      `${I}</Result>`,
    );
  }
  out.push('</SSFResults>', '');
  return { fileName: `SSFTA_${ta.raceId || 'okand'}_${date || 'datum'}.XML`, xml: '\ufeff' + out.join('\r\n'), skipped };
}
