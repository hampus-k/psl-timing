/**
 * Typer för alpina tävlingar (SL, GS, SG, DH) enligt SSF:s alpina
 * tävlingsregler, avgränsat till ungdomstävlingar.
 *
 * Alla tider är heltal i µs, som i resten av AlpinTiming.
 */
import type { Racer, RacerId } from '@psl/core';

export type Discipline = 'SL' | 'GS' | 'SG' | 'DH';

export const DISCIPLINE_NAME: Readonly<Record<Discipline, string>> = { SL: 'Slalom', GS: 'Storslalom', SG: 'Super-G', DH: 'Störtlopp' };

export type RunNo = 1 | 2;

/**
 * Resultatläge per klass. "unranked" används för U8 (ofta mix): tiderna
 * registreras men visas inte utåt, och listan sorteras på startordning eller
 * namn utan placering.
 */
export type ResultMode = 'ranked' | 'unranked';

// ---------------------------------------------------------------------------
// Uppgifter från SSF TA (anmälningsfilen i XML, SSFEntry 1.4.0). Sparas oförändrade
// så att en resultatfil för uppladdning till SSF TA kan byggas senare
// (Hampus 2026-12-09). Alla fält är valfria: Excel-exporten har färre.

/** Tävlingen (EventHeader + RaceHeader). */
export interface TaEvent {
  /** SSFEntry-versionen filen följde, t.ex. "1.4.0". */
  version?: string;
  eventId?: string;
  eventName?: string;
  /** Gren, "AL" för alpint. */
  sector?: string;
  season?: string;
  seasonCode?: string;
  geographicalScope?: string;
  eventType?: string;
  place?: string;
  website?: string;
  organizerId?: string;
  organizer?: string;
  raceId?: string;
  raceName?: string;
  raceDate?: string;
}

/** Klassen i SSF TA (Entry med Class, Discipline, RaceCategory). */
export interface TaClass {
  entryId?: string;
  classId?: string;
  fromAge?: string;
  toAge?: string;
  /** Kön för klassen: "L" (dam), "M" (herr) eller tomt för mix. */
  sex?: string;
  disciplineId?: string;
  disciplineCode?: string;
  discipline?: string;
  raceCategoryCode?: string;
  raceCategory?: string;
}

/** Åkaren i SSF TA (SingleEntry/Person), utöver IdrottsID och födelsedatum. */
export interface TaPerson {
  sex?: string;
  nation?: string;
  organizationId?: string;
  districtId?: string;
  district?: string;
  createDate?: string;
  modifyDate?: string;
  /** FIS-kod och namn hos FIS, om åkaren har det (finns i PSL-filen från MSR). */
  fisCode?: string;
  fisFirstname?: string;
  fisLastname?: string;
}

export interface AlpineClass {
  id: string;
  name: string;
  resultMode: ResultMode;
  /** Sortering när klassen är utan placering. */
  unrankedSort: 'bib' | 'name';
  /** Från SSF TA:s anmälningsfil. */
  ta?: TaClass;
}

export interface AlpineRacer extends Racer {
  classId: string;
  /** IdrottsID från SSF TA. */
  personId?: string;
  /** Födelsedatum eller -år, som i anmälningsfilen. */
  born?: string;
  /** Struken före start (efter lottningen): behåller numret men startar inte och står inte i resultatet. */
  struck?: boolean;
  /** Från SSF TA:s anmälningsfil. */
  ta?: TaPerson;
}

/** Startordning i åk 2 (§ 621.4). */
export type Run2Order = 'reverse' | 'same';

export interface AlpineSetup {
  name: string;
  discipline: Discipline;
  runs: 1 | 2;
  run2: Run2Order;
  /** DNF och DSQ i åk 1 får starta åk 2 (rekommendation för ungdom). */
  dnfRun2: boolean;
  /** Klasserna i startordning. */
  classes: AlpineClass[];
  racers: AlpineRacer[];
  /** Första startnummer och antal vakanta nummer mellan klasserna. */
  firstBib: number;
  gap: number;
  /** Tävlingen i SSF TA, från anmälningsfilen. */
  ta?: TaEvent;
}

/** Klockans kanaler. Mellantid 0 = används inte. */
export interface AlpineChannels {
  start: number;
  inter: number[];
  finish: number;
  /**
   * Minsta tid från start (sekunder) för att en mellantid ska kopplas till en
   * åkare, per mellantid (Hampus 2026-12-08). Skyddar mot genomåkningar av
   * personal och felaktiga impulser. Saknas = 0.
   */
  minInterS?: number[];
  /** Minsta åktid (sekunder) för att en målimpuls ska kopplas. Saknas = 5 s. */
  minFinishS?: number;
}

/** Minsta åktid om inget annat är inställt. */
export const DEFAULT_MIN_FINISH_S = 5;

/** Standard för Sundsvalls SLK (Hampus 2026-12-08): start 1, mellantider 2 och 3, mål 4. */
export const DEFAULT_ALPINE_CHANNELS: AlpineChannels = { start: 1, inter: [2, 3], finish: 4 };

export type RideStatus = 'OK' | 'DNS' | 'DNF' | 'DSQ';

/** Var åkaren befinner sig i ett åk. */
export type RidePlace = 'start' | 'course' | 'done';

/** En åkares åk. */
export interface Ride {
  racerId: RacerId;
  run: RunNo;
  place: RidePlace;
  /** Satt när åket är klart (place = 'done'). */
  status: RideStatus | null;
  startUs?: number;
  finishUs?: number;
  /** Mellantider (klocktid) per mellantidskanal, null = inte passerad. */
  splits: (number | null)[];
  /** Impulserna som gav tiderna, så att de kan flyttas tillbaka till oparade. */
  startId?: string;
  finishId?: string;
  splitIds: (string | null)[];
  /** Handinskriven åktid (µs). Gäller före klocktiderna. */
  manualUs?: number;
  /** Diskvalificering: port eller orsak, från juryn. */
  dsqReason?: string;
  /** Tiderna är dolda för publiken (klass utan placering). */
  hidden?: boolean;
}

/** En klocktid som ingen åkare har fått. */
export interface Unpaired {
  id: string;
  channel: number;
  stampUs: number;
  manual: boolean;
}

export type Position = 'start' | 'finish' | number;

/** Tidtagarens handgrepp. */
export type AlpineAction =
  /** Ej start: från startkön till mål med DNS. */
  | { a: 'dns'; racerId: RacerId }
  /** Brutit: från banan till mål med DNF. */
  | { a: 'dnf'; racerId: RacerId }
  /** Diskvalificerad efter juryns beslut. Gäller angivet åk, annars aktuellt. */
  | { a: 'dsq'; racerId: RacerId; run?: RunNo; reason: string }
  /** Ångra DNS, DNF eller DSQ. */
  | { a: 'clear'; racerId: RacerId; run?: RunNo }
  /** Fel åkare iväg eller grinden öppnad av misstag: tillbaka överst i startkön. */
  | { a: 'back'; racerId: RacerId }
  /** Koppla en oparad tid till en åkare. */
  | { a: 'assign'; impulseId: string; racerId: RacerId; pos: Position }
  /** Släng en oparad tid (t.ex. funktionär över mållinjen). */
  | { a: 'discard'; impulseId: string }
  /** Släng alla oparade starttider ('start') eller alla övriga, dvs. mål och okända kanaler ('finish'). */
  | { a: 'discardAll'; side: 'start' | 'finish' }
  /** Spärra eller öppna start eller mål: impulser därifrån blir oparade och ingen åkare flyttas. */
  | { a: 'lock'; gate: 'start' | 'finish'; on: boolean }
  /** Lägg till nästa föråkare (A, B, C …) överst i startkön, efter föråkare som redan står där. */
  | { a: 'forerunner' }
  /**
   * Föråkarläge på/av (Hampus 2026-12-08). När det är på blir varje
   * startimpuls nästa föråkare (A, B …) och startkön rörs inte.
   */
  | { a: 'forerunnerMode'; on: boolean }
  /** Handinskriven åktid. */
  | { a: 'manual'; racerId: RacerId; runUs: number }
  /** Omåk: tiderna stryks och åkaren läggs sist i startkön. */
  | { a: 'rerun'; racerId: RacerId }
  /** Flytta en åkare i startkön (0 = överst). */
  | { a: 'move'; racerId: RacerId; to: number }
  /** Byt måltider mellan två åkare (omkörning i banan). */
  | { a: 'swap'; racerA: RacerId; racerB: RacerId };

export type ListKind = 'prelim' | 'official';

export interface Publication {
  /** Vilken lista: åk 1, åk 2 eller totalt. */
  list: RunNo | 'total';
  kind: ListKind;
  /** Serverns väggklocka (ms) när listan anslogs. */
  at: number;
}
