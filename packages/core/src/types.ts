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
  /** IdrottsID från SSF TA ("IID…"). */
  personId?: string;
  /** Födelsedatum eller -år, som i anmälningsfilen. */
  born?: string;
  /** Övriga uppgifter från SSF TA:s anmälningsfil. */
  ta?: TaPerson;
}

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
  /** FIS-punktlistan som gäller (RankingList Type="FIS" ListNo), till resultatfilens Usedfislist. */
  fisListNo?: string;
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
  /** F-värde för racepoäng (RankingDefinitions/FisDiscipline Fvalue), t.ex. 1190 i SG. */
  fValue?: string;
  maxPoints?: string;
  adder?: string;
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


/**
 * Tävlingsform. Väljs när tävlingen skapas och styr regler och vyer.
 * Tävlingar som skapades före AlpinTiming saknar fältet och är PSL.
 */
export type CompetitionForm = 'psl' | 'alpine';

export const COMPETITION_FORMS: readonly CompetitionForm[] = ['psl', 'alpine'];

export const FORM_LABEL: Readonly<Record<CompetitionForm, string>> = { psl: 'Parallell (PSL)', alpine: 'Alpint' };

/** Tävlingsformen för en sparad tävling; saknas den är det PSL. */
export const formOf = (c: { form?: CompetitionForm }): CompetitionForm => c.form ?? 'psl';
