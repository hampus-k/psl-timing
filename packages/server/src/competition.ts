/**
 * Tävlingens tillstånd, byggt av händelseloggen.
 *
 * Competition är skalet som är gemensamt för båda tävlingsformerna: namn,
 * tidsschema, dubbletter av klocktider, klockans avvikelse och version.
 * Själva tävlingen sköts av en motor per form: PslEngine (stegar och heat)
 * eller AlpineRace (@psl/alpine).
 *
 * `apply` är deterministisk: samma händelser i samma ordning ger alltid samma
 * tillstånd. Den kastar ett fel och lämnar tillståndet orört om händelsen
 * inte är tillåten just nu. Servern skriver bara händelser som gått igenom
 * `apply` till loggen.
 */
import type { CompetitionForm } from '@psl/core';
import { AlpineRace, drawBibs, isForerunner, emptyAlpineSetup, hideUnrankedTimes, DEFAULT_ALPINE_CHANNELS, type AlpineView } from '@psl/alpine';
import { DEFAULT_PLAN, formatClock, parseClock, type PlanConfig } from '@psl/psl';
import type { ClockTime, CompetitionEvent } from './events.js';
import { OffsetEstimator } from './offset.js';
import { PslEngine, impulseKey, type Checkpoint, type PslEvent, type PslView } from './psl-engine.js';

export { impulseKey, type RunSlot, type Finished, type Checkpoint, type UnpairedView, type ClassView } from './psl-engine.js';

/** En punkt att gå tillbaka till: direkt efter ett bekräftat heat (eller efter att stegarna skapats). */
/** Kontrollera ett tidsschema från klienten. */
export function checkPlan(p: PlanConfig): PlanConfig {
  if (parseClock(p.firstStart) === null) throw new Error('Ange första start som TT:MM, t.ex. 09:30');
  const int = (n: unknown, min: number, max: number, what: string) => {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw new Error(`${what} ska vara mellan ${min} och ${max}`);
    return Math.round(n);
  };
  const lunchAt = !p.lunchAt ? null
    : 'heatNo' in p.lunchAt ? { heatNo: int(p.lunchAt.heatNo, 1, 9999, 'Lunchens heatnummer') }
    : { level: int(p.lunchAt.level, 1, 6, 'Lunchens omgång') };
  return {
    firstStart: formatClock(parseClock(p.firstStart)!),
    intervalS: int(p.intervalS, 5, 1800, 'Startintervallet (s)'),
    patrolEvery: int(p.patrolEvery, 0, 999, 'Haspatrullen (antal heat)'),
    patrolMinutes: int(p.patrolMinutes, 0, 120, 'Haspatrullens paus (min)'),
    lunchMinutes: int(p.lunchMinutes, 0, 300, 'Lunchen (min)'),
    lunchAt,
  };
}

/** En gjord återgång, för "Ångra återgång". */
export interface RollbackView {
  eventId: number;
  at: number;
  toEventId: number;
  /** Antal händelser som återkallades. */
  revoked: number;
  /** Antal bekräftade heat bland dem. */
  revokedHeats: number;
  /** Kan ångras: inget har hänt efter återgången (utom klocktider). */
  canRestore: boolean;
}

export interface Snapshot extends PslView {
  name: string;
  /** Tidsschemat (hålltider). */
  plan: PlanConfig;
  /** Tävlingens id i tävlingslistan ('' om ingen tävling är öppen). */
  competitionId: string;
  /** Avslutad tävling: kan visas och skrivas ut men inte ändras. */
  readonly: boolean;
  /** Gjorda återgångar, senast sist. Sätts av App. */
  rollbacks: RollbackView[];
  /** Klocktid − serverns Date.now() i µs. Klienten räknar klocktid = (Date.now() + serverDelta) · 1000 + detta. */
  clockOffsetUs: number | null;
  /** Antal händelser i loggen; klienterna kan se om de missat något. */
  version: number;
  /** Tävlingsform: styr vyerna i webben. */
  form: CompetitionForm;
  /** Läget för en alpin tävling; null för PSL. */
  alpine: AlpineView | null;
}

/**
 * Läget som visas utåt (läsare utan inloggning): tiderna för klasser utan
 * placering (U8) tas bort. Operatörerna får hela läget.
 */
export function publicSnapshot(s: Snapshot): Snapshot {
  const out = s.alpine ? { ...s, alpine: { ...s.alpine, rides: hideUnrankedTimes(s.alpine.setup, s.alpine.rides), unpaired: [] } } : s;
  return withoutPersonal(out);
}

/**
 * Uppgifter från SSF TA som inte ska ut till läsare utan inloggning: IdrottsID,
 * födelsedatum och övriga TA-uppgifter (personuppgifter om barn). Operatören får allt.
 */
const PERSONAL = new Set(['personId', 'born', 'ta', 'taClass']);
export function withoutPersonal<T>(v: T): T {
  if (Array.isArray(v)) return v.map(withoutPersonal) as T;
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!PERSONAL.has(k)) o[k] = withoutPersonal(x);
    return o as T;
  }
  return v;
}


/** PSL-delen av läget för en alpin tävling: tom. */
const EMPTY_PSL: PslView = new PslEngine().view();

export class Competition {
  name = '';
  plan: PlanConfig = { ...DEFAULT_PLAN };
  competitionId = '';
  readonly = false;
  /** Sätts av App före varje apply: händelsens id och tid i loggen. */
  eventId = 0;
  eventAt = 0;
  rollbacks: RollbackView[] = [];
  private seen = new Set<string>();
  readonly offset = new OffsetEstimator();
  /** Sätts av senaste impulsen: true om den redan var känd. */
  lastImpulseDuplicate = false;
  version = 0;
  form: CompetitionForm = 'psl';
  /** PSL-tävling; null för alpin. */
  psl: PslEngine | null = new PslEngine();
  /** Alpin tävling; null för PSL. */
  alpine: AlpineRace | null = null;

  /** Välj tävlingsform. Anropas av App innan loggen spelas upp. */
  setForm(form: CompetitionForm): void {
    this.form = form;
    this.psl = form === 'psl' ? new PslEngine() : null;
    this.alpine = form === 'alpine' ? new AlpineRace(emptyAlpineSetup(), { ...DEFAULT_ALPINE_CHANNELS, inter: [...DEFAULT_ALPINE_CHANNELS.inter] }) : null;
  }

  /** Punkter att gå tillbaka till i en alpin tävling. */
  private alpinePoints: Checkpoint[] = [];

  /** Punkter att gå tillbaka till, äldst först. */
  get history(): Checkpoint[] { return this.psl?.history ?? this.alpinePoints; }

  /** Pågår ett åk (tidtagning redo eller tider inne)? */
  timerBusy(): boolean { return this.psl?.timerBusy() ?? false; }

  /**
   * `detached`: en klocktid efter en punkt som tävlingen gått tillbaka till.
   * I en alpin tävling läggs den bland de oparade i stället för att kopplas.
   */
  apply(e: CompetitionEvent, opts: { detached?: boolean } = {}): void {
    if (e.t === 'plan') this.plan = checkPlan(e.plan);
    else if (this.alpine && (e.t === 'impulse' || e.t.startsWith('alpine'))) {
      const done = new Set(this.alpine.done.map(d => `${d.run}:${d.racerId}`));
      if (e.t === 'impulse') this.impulse(e.time, opts.detached ?? false);
      else this.applyAlpine(e as AlpineEvent);
      this.alpinePoint(e, done);
    }
    else if (e.t === 'impulse') this.impulse(e.time, false);
    else if (e.t.startsWith('alpine')) this.applyAlpine(e as AlpineEvent);
    else {
      if (this.alpine) throw new Error('Händelsen gäller inte alpina tävlingar');
      const p = this.psl!;
      p.apply(e as PslEvent, { eventId: this.eventId, eventAt: this.eventAt, version: this.version });
      if (e.t === 'setup') this.name = e.name;
    }
    this.version++;
  }

  private race(): AlpineRace {
    if (!this.alpine) throw new Error('Tävlingen är inte alpin');
    return this.alpine;
  }

  private applyAlpine(e: AlpineEvent): void {
    switch (e.t) {
      case 'alpineSetup': {
        this.race().configure(e.setup);
        this.name = e.setup.name;
        break;
      }
      case 'alpineDraw': {
        const r = this.race();
        if (!Number.isInteger(e.seed)) throw new Error('Ogiltigt frö');
        if (!r.setup.racers.length) throw new Error('Inga åkare att lotta');
        r.setDrawn({ ...r.setup, racers: drawBibs(r.setup, e.seed) }, e.seed);
        break;
      }
      case 'alpineChannels': this.race().setChannels(e.channels); break;
      case 'alpineRun': this.race().startRun(e.run); break;
      case 'alpineAct': this.race().act(e.act); break;
      case 'alpinePublish': {
        const r = this.race();
        if (e.list !== 'total' && e.list > r.run) throw new Error('Åket har inte startat');
        if (e.kind === 'official' && !r.finished()) throw new Error('Tävlingen är inte klar. Alla åkare måste ha gått i mål eller fått status.');
        r.publish({ list: e.list, kind: e.kind, at: this.eventAt });
        break;
      }
    }
  }

  /** Ny punkt att gå tillbaka till: efter lottningen, när ett åk startar och när en åkare blir klar. */
  private alpinePoint(e: CompetitionEvent, doneBefore: Set<string>): void {
    const r = this.alpine!;
    let p: Checkpoint['alpine'] | null = null;
    if (e.t === 'alpineDraw') p = { run: 0, racerId: null };
    else if (e.t === 'alpineRun') p = { run: e.run, racerId: null };
    else {
      const d = r.done.filter(x => !isForerunner(x.racerId) && !doneBefore.has(`${x.run}:${x.racerId}`)).at(-1);
      if (d) p = { run: d.run, racerId: d.racerId };
    }
    if (p) this.alpinePoints.push({ eventId: this.eventId, at: this.eventAt, finished: null, alpine: p });
  }

  private impulse(t: ClockTime, detached: boolean): void {
    const key = impulseKey(t.source, t.seq, t.stampUs);
    this.lastImpulseDuplicate = this.seen.has(key);
    if (this.lastImpulseDuplicate) return; // dubblett (omsändning eller nedladdning)
    this.seen.add(key);
    this.offset.add(t.stampUs, t.receivedAtMs * 1000);
    if (this.alpine) {
      // En mellantid som inte passar någon struntas i och loggas inte (som en dubblett).
      if (!this.alpine.impulse({ id: key, channel: t.channel, stampUs: t.stampUs, manual: t.manual }, detached)) { this.seen.delete(key); this.lastImpulseDuplicate = true; }
      return;
    }
    this.psl?.impulse(t, key);
  }

  snapshot(): Snapshot {
    return {
      ...(this.psl?.view() ?? EMPTY_PSL),
      history: this.history,
      name: this.name, plan: this.plan, competitionId: this.competitionId, readonly: this.readonly, rollbacks: this.rollbacks,
      clockOffsetUs: this.offset.offsetUs,
      version: this.version,
      form: this.form,
      alpine: this.alpine?.view() ?? null,
    };
  }
}

type AlpineEvent = Extract<CompetitionEvent, { t: `alpine${string}` }>;
