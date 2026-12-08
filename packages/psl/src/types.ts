/**
 * Typer för parallellslalom enligt SSF:s alpina tävlingsregler § 618.
 */
import type { RacerId, Status } from '@psl/core';

export type Lane = 'red' | 'blue';

/** Röd är vänster bana uppifrån, blå höger (618.5). */
export const LANES: readonly Lane[] = ['red', 'blue'];

export const otherLane = (l: Lane): Lane => (l === 'red' ? 'blue' : 'red');

export interface LaneResult {
  status: Status;
  /** Måltid i µs (TBox-tid). Krävs när status är OK. */
  finishUs?: number;
  /** Satt om tiden lagts in eller rättats för hand. */
  manual?: boolean;
}

/** Ett bekräftat åk. */
export interface RunRecord {
  red: RacerId;
  blue: RacerId;
  redResult: LaneResult;
  blueResult: LaneResult;
  /**
   * Juryns beslut när reglerna inte räcker: båda åkte ur (618.27),
   * "den som kom längst i banan" eller "den som gjorde felet sist".
   */
  juryWinner?: Lane;
}
