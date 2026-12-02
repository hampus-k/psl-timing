/**
 * Grundtyper för parallellslalom enligt SSF:s alpina tävlingsregler § 618.
 *
 * Alla tider är heltal i MIKROSEKUNDER (TBoxen levererar µs-upplösning).
 * Ett JS-tal är exakt upp till 2^53 µs ≈ 285 år, så det räcker gott.
 */

export type Lane = 'red' | 'blue';

/** Röd är vänster bana uppifrån, blå höger (618.5). */
export const LANES: readonly Lane[] = ['red', 'blue'];

export const otherLane = (l: Lane): Lane => (l === 'red' ? 'blue' : 'red');

/**
 * Status för en åkare i ett åk.
 * - OK:  gick i mål utan förseelse
 * - DNF: åkte ur, föll och avbröt (618.27, 618.28)
 * - DSQ: förseelse – fel bana, störde motståndaren, portfel, fortsatte efter fall (618.24)
 * - DNS: kom inte till start / sen till start (618.9)
 */
export type Status = 'OK' | 'DNF' | 'DSQ' | 'DNS';

export type RacerId = string;

export interface Racer {
  id: RacerId;
  /** Startnummer = placering i kvalet, behålls hela tävlingen (618.16). */
  bib: number;
  /**
   * Placering i rankingen (1 = bäst). Styr seedningen i stegen, banvalet i
   * åk 1 och sista utslagsregeln. Saknas den används startnumret (618.16).
   */
  rank?: number;
  firstName: string;
  lastName: string;
  club: string;
}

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
