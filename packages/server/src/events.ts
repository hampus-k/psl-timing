/**
 * Alla händelser som ändrar tävlingen. Loggen är sanningen: tillståndet
 * byggs alltid om genom att spela upp händelserna i ordning.
 *
 * Impulser från klockan loggas som händelser, precis som operatörens knapptryck.
 * Det gör att en omstart av servern återskapar exakt samma läge, även mitt i ett åk.
 */
import type { Racer, Status, TaClass, TaEvent } from '@psl/core';
import type { AlpineAction, AlpineChannels, AlpineSetup, ListKind, RunNo } from '@psl/alpine';
import type { ClassRanking, Lane, PlanConfig, RankRule } from '@psl/psl';

/** Rankingen som stegarna byggdes på, så att rankinglistan och rapporten alltid kan skrivas ut. */
export interface RankingPrintData {
  rule: RankRule;
  /** I nummerlappsordning, med nummerlappen i `bib`. */
  rankings: ClassRanking[];
  prequalText: Record<string, string>;
}

export interface ChannelMap {
  /** Kanal för startimpulsen (valfri, används bara för rullande åktid). */
  start?: number;
  red: number;
  blue: number;
}

/** En tid från klockan, oberoende av protokoll. */
export interface ClockTime {
  /** Klocktid i µs sedan 2001-01-01. */
  stampUs: number;
  channel: number;
  /** Klockans löpnummer. */
  seq: number;
  /** Manuell impuls från klockans knapp. */
  manual: boolean;
  /** Hämtad i efterhand (nedladdning), inte direktsänd. */
  recalled: boolean;
  /** Lokal mottagningstid i ms (Date.now() på bryggan). */
  receivedAtMs: number;
  /** Vilken klocka/anslutning, t.ex. "fds-binary:COM3". */
  source: string;
  /**
   * Allt annat klockan skickade, för klockloggen (nummerlapp, radiokvalitet m.m.).
   * Sparas inte i tävlingens händelselogg.
   */
  info?: Record<string, string | number | boolean>;
  /** Meddelandet som det kom från klockan (hex för FDS-Binary, raden för Tag Heuer-läget). */
  raw?: string;
}

/** En klass med sina åkare. `rank` på åkarna styr seedningen (MSR), annars startnumret. */
export interface ClassSetup {
  id: string;
  name: string;
  racers: Racer[];
  /** Klassen i SSF TA, från anmälningsfilen (för en framtida resultatfil). */
  ta?: TaClass;
}

export type CompetitionEvent =
  | {
      t: 'setup'; name: string; penaltyUs: number; channels: ChannelMap;
      /** Ensamåk i åk 1 när motståndare saknas (618.10). Standard på; av ger walk over utan åk. */
      soloRun?: boolean;
      rankingPrint?: RankingPrintData;
      classes?: ClassSetup[];
      /** Klassernas ordning inom varje nivå; saknas den används standardordningen. */
      order?: string[];
      /** Äldre form: en enda klass. */
      racers?: Racer[];
      /** Ny tävling även om den gamla har börjat (historiken finns kvar i loggen). */
      fresh?: boolean;
      /** Tävlingen i SSF TA, från anmälningsfilen (för en framtida resultatfil). */
      ta?: TaEvent;
    }
  | { t: 'channels'; channels: ChannelMap }
  /** Tidsschemat: första start, startintervall, pauser. Behålls vid återgång, som kanalerna. */
  | { t: 'plan'; plan: PlanConfig }
  | { t: 'classOrder'; order: string[] }
  | { t: 'select'; classId?: string; heatId: string; runIndex: 0 | 1 }
  | { t: 'swapLanes'; classId?: string; heatId: string }
  /** Kör om ett bekräftat åk: resultatet stryks (finns kvar i loggen) och åket flyttas till start. */
  | { t: 'rerun'; classId?: string; heatId: string; runIndex: 0 | 1 }
  /**
   * Gå tillbaka till en känd punkt: alla händelser efter toEventId återkallas
   * (de ligger kvar i loggen). Klocktider och kanalinställningar behålls; tider
   * efter punkten blir oparade. Hanteras av App, inte Competition.
   */
  | { t: 'rollback'; toEventId: number }
  /** Ångra en återgång: händelserna den återkallade gäller igen. */
  | { t: 'restore'; rollbackEventId: number }
  | { t: 'arm' }
  | { t: 'reset' }
  | { t: 'impulse'; time: ClockTime }
  | { t: 'manualFinish'; lane: Lane; stampUs: number }
  | { t: 'assign'; unpairedId: string; lane: Lane }
  /** Radera en oparad tid, eller alla om unpairedId saknas. */
  | { t: 'discard'; unpairedId?: string }
  | { t: 'status'; lane: Lane; status: Status }
  | { t: 'confirm'; juryWinner?: Lane }
  | { t: 'undo'; classId?: string; heatId: string }
  // ── Alpint (tävlingsform 'alpine') ──
  /** Anmälningar, klasser och inställningar. Bara före åk 1. */
  | { t: 'alpineSetup'; setup: AlpineSetup }
  /** Lotta startnummer med givet frö (deterministiskt vid uppspelning). */
  | { t: 'alpineDraw'; seed: number }
  | { t: 'alpineChannels'; channels: AlpineChannels }
  /** Starta åk 1 eller åk 2. */
  | { t: 'alpineRun'; run: RunNo }
  /** Tidtagarens handgrepp: DNS, DNF, DSQ, koppla tid, omåk m.m. */
  | { t: 'alpineAct'; act: AlpineAction }
  /** Anslå en lista (preliminär eller officiell). */
  | { t: 'alpinePublish'; list: RunNo | 'total'; kind: ListKind };


export type EventType = CompetitionEvent['t'];

export interface StoredEvent {
  id: number;
  /** Serverns väggklocka när händelsen skrevs (ms). */
  at: number;
  event: CompetitionEvent;
}
