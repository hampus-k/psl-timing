/**
 * Gemensamma grundtyper för alla tävlingsformer (PSL och alpint).
 *
 * Alla tider är heltal i MIKROSEKUNDER (TBoxen levererar µs-upplösning).
 * Ett JS-tal är exakt upp till 2^53 µs ≈ 285 år, så det räcker gott.
 */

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
