/**
 * Tidtagning av ett alpint åk med tre köer, som i SSF Timing:
 *
 * - Startkö: åkarna i startordning. En startimpuls går till den som står överst.
 * - I banan: åkarna i den ordning de startade. En målimpuls går till den som
 *   varit längst i banan. En mellantid går till den som varit längst i banan
 *   och saknar just den mellantiden.
 * - Mål: klara åk (OK, DNF, DSQ, DNS).
 *
 * En impuls som inte passar någon hamnar bland de oparade, där tidtagaren
 * kopplar den till rätt åkare eller slänger den. Appen sätter aldrig DNF
 * själv: en åkare som faller i U12-slalom och tar sig upp ska få sin tid.
 *
 * Klassen är deterministisk: samma anrop i samma ordning ger samma läge.
 */
import type { RacerId } from '@psl/core';
import { run1Order, run2Order } from './draw.js';
import { checkAlpineChannels, checkAlpineSetup } from './validate.js';
import type { AlpineAction, AlpineChannels, AlpineSetup, GateLock, Position, Publication, Ride, RunNo, Unpaired } from './types.js';
import { DEFAULT_ALPINE_CHANNELS, DEFAULT_MIN_FINISH_S } from './types.js';

/** Kortaste godtagbara åktid. Kortare målimpulser blir oparade (t.ex. funktionär över mållinjen). */

export interface AlpineImpulse {
  id: string;
  channel: number;
  stampUs: number;
  manual: boolean;
}

/** Hela läget för klienterna. */
export interface AlpineView {
  setup: AlpineSetup;
  channels: AlpineChannels;
  /** Aktuellt åk; 0 = inte startat (lottning och förberedelser pågår). */
  run: 0 | RunNo;
  queue: RacerId[];
  course: RacerId[];
  /** Klara åk i den ordning de blev klara, senaste sist. */
  done: { run: RunNo; racerId: RacerId }[];
  rides: Ride[];
  unpaired: Unpaired[];
  publications: Publication[];
  /** Frö för senaste lottningen; null = inte lottad. */
  drawSeed: number | null;
  /** Spärrad start eller mål (impulserna blir oparade). */
  locked: { start: boolean; finish: boolean };
  /** Spärrarnas detaljer; null = öppen. */
  locks: { start: GateLock | null; finish: GateLock | null };
  /** Föråkarläge: startimpulser blir föråkare. */
  forerunnerMode: boolean;
}

const key = (run: RunNo, id: RacerId) => `${run}:${id}`;

/** Föråkare har inga namn: id "föråkare:A", "föråkare:B" … per åk. */
export const FORERUNNER_PREFIX = 'föråkare:';
export const isForerunner = (id: RacerId) => id.startsWith(FORERUNNER_PREFIX);
export const forerunnerName = (id: RacerId) => `Föråkare ${id.slice(FORERUNNER_PREFIX.length)}`;
const letter = (n: number) => (n < 26 ? String.fromCharCode(65 + n) : `${String.fromCharCode(65 + (n % 26))}${Math.floor(n / 26) + 1}`);

/** Åtgärder som inte ändrar resultatet. */
const NO_RESULT_CHANGE = new Set<AlpineAction['a']>(['lock', 'forerunnerMode', 'forerunner', 'discard', 'discardAll', 'move']);

export class AlpineRace {
  setup: AlpineSetup;
  channels: AlpineChannels;
  run: 0 | RunNo = 0;
  queue: RacerId[] = [];
  course: RacerId[] = [];
  done: { run: RunNo; racerId: RacerId }[] = [];
  readonly rides = new Map<string, Ride>();
  unpaired: Unpaired[] = [];
  publications: Publication[] = [];
  drawSeed: number | null = null;
  locked = { start: false, finish: false };
  locks: { start: GateLock | null; finish: GateLock | null } = { start: null, finish: null };
  forerunnerMode = false;
  /** Alla impulser per id, så att de kan läggas tillbaka bland de oparade. */
  private readonly impulses = new Map<string, AlpineImpulse>();

  constructor(setup: AlpineSetup, channels: AlpineChannels = DEFAULT_ALPINE_CHANNELS) {
    this.setup = setup;
    this.channels = channels;
  }

  /** Byt anmälningar, klasser och inställningar. Bara före åk 1. */
  configure(setup: AlpineSetup): void {
    checkAlpineSetup(setup);
    if (this.run !== 0) throw new Error('Tävlingen har startat. Anmälningarna kan inte bytas.');
    this.setup = setup;
  }

  setChannels(ch: AlpineChannels): void { this.channels = checkAlpineChannels(ch); }

  /** Lagra lottade startnummer (från drawBibs). */
  setDrawn(setup: AlpineSetup, seed: number): void {
    this.configure(setup);
    this.drawSeed = seed;
  }

  get racerById(): Map<RacerId, AlpineSetup['racers'][number]> {
    return new Map(this.setup.racers.map(r => [r.id, r]));
  }

  ride(run: RunNo, id: RacerId): Ride | undefined {
    return this.rides.get(key(run, id));
  }

  ridesOf(run: RunNo): Map<RacerId, Ride> {
    const m = new Map<RacerId, Ride>();
    for (const r of this.rides.values()) if (r.run === run) m.set(r.racerId, r);
    return m;
  }

  /** Starta åk 1 eller åk 2. Åk 2 kräver att åk 1 är klart (tom startkö och tom bana). */
  startRun(run: RunNo): void {
    if (run === 1) {
      if (this.run !== 0) throw new Error('Åk 1 har redan startat.');
      if (!this.setup.racers.some(r => !r.struck)) throw new Error('Inga åkare.');
      if (this.setup.racers.some(r => !r.struck && !r.bib)) throw new Error('Alla åkare har inte startnummer.');
      this.queue = run1Order(this.setup);
    } else {
      if (this.setup.runs < 2) throw new Error('Tävlingen har bara ett åk.');
      if (this.run !== 1) throw new Error(this.run === 2 ? 'Åk 2 har redan startat.' : 'Åk 1 har inte startat.');
      if (this.queue.length || this.course.length) throw new Error('Åk 1 är inte klart: startkön och banan måste vara tomma.');
      this.queue = run2Order(this.setup, this.ridesOf(1));
    }
    this.run = run;
    this.course = [];
    const inter = this.channels.inter.length;
    for (const id of this.queue) {
      this.rides.set(key(run, id), { racerId: id, run, place: 'start', status: null, splits: Array(inter).fill(null), splitIds: Array(inter).fill(null) });
    }
    return;
  }

  /**
   * Ta emot en impuls. Returnerar false om den struntas i: en mellantid som
   * inte passar någon i banan (Hampus 2026-12-08: okopplade mellantider
   * behöver inte sparas). Den ska då inte heller skrivas till loggen.
   * `detached`: tiden kom efter en punkt som tävlingen gått tillbaka till och
   * hamnar bland de oparade, så att den kan tilldelas igen.
   */
  impulse(i: AlpineImpulse, detached = false): boolean {
    if (this.impulses.has(i.id)) return true;
    if (detached) {
      // Efter en återgång: tiden kopplas inte automatiskt utan läggs bland de oparade.
      this.impulses.set(i.id, i);
      this.unpaired.push({ id: i.id, channel: i.channel, stampUs: i.stampUs, manual: i.manual });
      return true;
    }
    const k0 = i.channel > 0 ? this.channels.inter.indexOf(i.channel) : -1;
    if (k0 >= 0 && i.channel !== this.channels.start && i.channel !== this.channels.finish && !this.splitTaker(i, k0)) return false;
    this.impulses.set(i.id, i);
    const u: Unpaired = { id: i.id, channel: i.channel, stampUs: i.stampUs, manual: i.manual };
    if (this.run === 0) { this.unpaired.push(u); return true; }
    const run = this.run;
    const gate = i.channel === this.channels.start && this.locked.start ? 'start' : i.channel === this.channels.finish && this.locked.finish ? 'finish' : null;
    if (gate) {
      this.unpaired.push(u);
      const l = this.locks[gate];
      this.locks = { ...this.locks, [gate]: { atMs: l?.atMs ?? null, blocked: (l?.blocked ?? 0) + 1 } };
      return true;
    }
    if (i.channel === this.channels.start && this.forerunnerMode) {
      this.toCourse(this.newForerunner(run), i);
      return true;
    }
    if (i.channel === this.channels.start) {
      const id = this.queue[0];
      if (id === undefined) { this.unpaired.push(u); return true; }
      this.queue.shift();
      this.toCourse(this.ride(run, id)!, i);
      return true;
    }
    if (i.channel === this.channels.finish) {
      const id = this.course[0];
      const r = id === undefined ? undefined : this.ride(run, id)!;
      if (!r || r.startUs === undefined || i.stampUs - r.startUs < this.minFinishUs()) { this.unpaired.push(u); return true; }
      this.finish(r, i);
      return true;
    }
    if (k0 >= 0) {
      const r = this.splitTaker(i, k0)!;
      r.splits[k0] = i.stampUs;
      r.splitIds[k0] = i.id;
      return true;
    }
    this.unpaired.push(u);
    return true;
  }

  /** Minsta åktid i µs för att en målimpuls ska kopplas. */
  minFinishUs(): number { return Math.round((this.channels.minFinishS ?? DEFAULT_MIN_FINISH_S) * 1_000_000); }
  /** Minsta tid från start i µs för mellantid k. */
  minInterUs(k: number): number { return Math.round((this.channels.minInterS?.[k] ?? 0) * 1_000_000); }

  /**
   * Den som varit längst i banan och saknar mellantid k, om den har åkt minst
   * minsta tiden till mellantiden. Yngre åkare har åkt kortare, så räcker inte
   * den äldsta tiden får ingen impulsen.
   */
  private splitTaker(i: AlpineImpulse, k: number): Ride | null {
    if (this.run === 0) return null;
    const min = this.minInterUs(k);
    for (const id of this.course) {
      const r = this.ride(this.run, id)!;
      if (k < r.splits.length && r.splits[k] === null && r.startUs !== undefined && r.startUs < i.stampUs) {
        return i.stampUs - r.startUs >= min ? r : null;
      }
    }
    return null;
  }

  /** Skapa nästa föråkare (första lediga bokstav i åket), i start. */
  private newForerunner(r: RunNo): Ride {
    const used = new Set([...this.rides.values()].filter(v => v.run === r && isForerunner(v.racerId)).map(v => v.racerId));
    let n = 0;
    while (used.has(FORERUNNER_PREFIX + letter(n))) n++;
    const id = FORERUNNER_PREFIX + letter(n);
    const inter = this.channels.inter.length;
    const ride: Ride = { racerId: id, run: r, place: 'start', status: null, splits: Array(inter).fill(null), splitIds: Array(inter).fill(null) };
    this.rides.set(key(r, id), ride);
    return ride;
  }

  private toCourse(r: Ride, i: AlpineImpulse): void {
    r.place = 'course';
    r.startUs = i.stampUs;
    r.startId = i.id;
    this.course.push(r.racerId);
    this.sortCourse();
  }

  private finish(r: Ride, i: AlpineImpulse | null, status: 'OK' | 'DNF' | 'DNS' = 'OK'): void {
    if (i) { r.finishUs = i.stampUs; r.finishId = i.id; }
    r.place = 'done';
    r.status = status;
    this.course = this.course.filter(x => x !== r.racerId);
    this.queue = this.queue.filter(x => x !== r.racerId);
    this.done = this.done.filter(d => !(d.run === r.run && d.racerId === r.racerId));
    this.done.push({ run: r.run, racerId: r.racerId });
  }

  private sortCourse(): void {
    const run = this.run as RunNo;
    this.course.sort((a, b) => (this.ride(run, a)!.startUs ?? 0) - (this.ride(run, b)!.startUs ?? 0));
  }

  /** Lägg tillbaka en impuls bland de oparade (t.ex. när åkaren flyttas tillbaka till start). */
  private release(id: string | undefined | null): void {
    if (!id) return;
    const i = this.impulses.get(id);
    if (!i || this.unpaired.some(u => u.id === id)) return;
    this.unpaired.push({ id, channel: i.channel, stampUs: i.stampUs, manual: i.manual });
    this.unpaired.sort((a, b) => a.stampUs - b.stampUs);
  }

  private take(impulseId: string): AlpineImpulse | null {
    const idx = this.unpaired.findIndex(u => u.id === impulseId);
    if (idx < 0) return null;
    this.unpaired.splice(idx, 1);
    return this.impulses.get(impulseId) ?? null;
  }

  private stripTimes(r: Ride, keep: boolean): void {
    if (keep) { this.release(r.startId); this.release(r.finishId); for (const s of r.splitIds) this.release(s); }
    delete r.startUs; delete r.startId; delete r.finishUs; delete r.finishId; delete r.manualUs;
    r.splits = r.splits.map(() => null);
    r.splitIds = r.splitIds.map(() => null);
  }

  /** Utför ett handgrepp. Returnerar felmeddelande eller null. */
  /** Är tävlingen klar: sista åket startat och ingen tävlande kvar i startkö eller bana. */
  finished(): boolean {
    return this.run === this.setup.runs && !this.queue.some(id => !isForerunner(id)) && !this.course.some(id => !isForerunner(id));
  }

  /** Utför en åtgärd; kastar Error med en text till tidtagaren om den inte går. */
  act(x: AlpineAction): void {
    this.doAct(x);
    // En ändring som kan påverka resultatet gör en officiell lista inofficiell igen.
    if (!NO_RESULT_CHANGE.has(x.a)) this.publications = [];
  }

  private doAct(x: AlpineAction): void {
    const run = this.run;
    if (x.a === 'lock') {
      if (this.locked[x.gate] === x.on) return;
      this.locked = { ...this.locked, [x.gate]: x.on };
      this.locks = { ...this.locks, [x.gate]: x.on ? { atMs: typeof x.atMs === 'number' ? x.atMs : null, blocked: 0 } : null };
      return;
    }
    if (run === 0 && x.a !== 'discard' && x.a !== 'discardAll') throw new Error('Åk 1 har inte startat.');
    const cur = (id: RacerId, r?: RunNo) => this.ride(r ?? (run as RunNo), id);
    switch (x.a) {
      case 'forerunnerMode': this.forerunnerMode = x.on; return;
      case 'forerunner': {
        const id = this.newForerunner(run as RunNo).racerId;
        let at = 0;
        while (at < this.queue.length && isForerunner(this.queue[at]!)) at++;
        this.queue.splice(at, 0, id);
        return;
      }
      case 'dns': {
        const r = cur(x.racerId);
        if (!r || r.place !== 'start') throw new Error('Åkaren står inte i startkön.');
        if (isForerunner(x.racerId)) {
          // En föråkare som inte åker tas bort helt.
          this.rides.delete(key(r.run, r.racerId));
          this.queue = this.queue.filter(id => id !== r.racerId);
          return;
        }
        this.finish(r, null, 'DNS');
        return;
      }
      case 'dnf': {
        const r = cur(x.racerId);
        if (!r || r.place !== 'course') throw new Error('Åkaren är inte i banan.');
        this.finish(r, null, 'DNF');
        return;
      }
      case 'dsq': {
        const r = cur(x.racerId, x.run);
        if (!r || r.place === 'start') throw new Error('Åkaren har inte startat.');
        if (!x.reason.trim()) throw new Error('Ange port eller orsak.');
        r.dsqReason = x.reason.trim();
        // I banan: åkaren ligger kvar och får sin måltid; DSQ gäller ändå.
        return;
      }
      case 'clear': {
        const r = cur(x.racerId, x.run);
        if (!r || r.place !== 'done') throw new Error('Åket är inte klart.');
        if (r.dsqReason !== undefined) { delete r.dsqReason; return; }
        if (r.status === 'DNS') {
          if (r.run !== run) throw new Error('Åket är redan avslutat.');
          r.place = 'start'; r.status = null;
          this.done = this.done.filter(d => !(d.run === r.run && d.racerId === r.racerId));
          this.queue.unshift(r.racerId);
          return;
        }
        if (r.status === 'DNF') {
          if (r.startUs === undefined || r.run !== run) throw new Error('Ange åktiden för hand i stället.');
          r.place = 'course'; r.status = null;
          this.done = this.done.filter(d => !(d.run === r.run && d.racerId === r.racerId));
          this.course.push(r.racerId);
          this.sortCourse();
          return;
        }
        throw new Error('Åket har ingen DNS, DNF eller DSQ.');
      }
      case 'back': {
        // Från banan, eller från mål i aktuellt åk (Hampus 2026-12-10). Tiderna blir oparade.
        const r = cur(x.racerId);
        if (!r || r.place === 'start') throw new Error('Åkaren har inte startat.');
        this.stripTimes(r, true);
        delete r.dsqReason;
        r.place = 'start'; r.status = null;
        this.course = this.course.filter(id => id !== r.racerId);
        this.done = this.done.filter(d => !(d.run === r.run && d.racerId === r.racerId));
        this.queue.unshift(r.racerId);
        return;
      }
      case 'toCourse': {
        // Fel åkare fick måltiden: åkaren tillbaka i banan, måltiden blir oparad (Hampus 2026-12-10).
        const r = cur(x.racerId);
        if (!r || r.place !== 'done') throw new Error('Åkaren är inte i mål.');
        if (r.status === 'DNS' || r.startUs === undefined) throw new Error('Åkaren har ingen starttid. Använd Tillbaka till start.');
        this.release(r.finishId);
        delete r.finishUs; delete r.finishId; delete r.manualUs;
        r.place = 'course'; r.status = null;
        this.done = this.done.filter(d => !(d.run === r.run && d.racerId === r.racerId));
        this.course.push(r.racerId);
        this.sortCourse();
        return;
      }
      case 'assign': return this.assign(x.impulseId, x.racerId, x.pos);
      case 'discardAll': {
        const isStart = (u: Unpaired) => u.channel === this.channels.start;
        const keep = this.unpaired.filter(u => (x.side === 'start' ? !isStart(u) : isStart(u)));
        if (keep.length === this.unpaired.length) throw new Error('Inga oparade tider att radera.');
        this.unpaired = keep;
        return;
      }
      case 'discard': {
        if (!this.take(x.impulseId)) throw new Error('Tiden finns inte bland de oparade.');
        return;
      }
      case 'manual': {
        const r = cur(x.racerId);
        if (!r) throw new Error('Åkaren finns inte i åket.');
        if (!(x.runUs > 0)) throw new Error('Ogiltig åktid.');
        r.manualUs = x.runUs;
        if (r.place !== 'done' || r.status !== 'OK') this.finish(r, null, 'OK');
        return;
      }
      case 'rerun': {
        const r = cur(x.racerId);
        if (!r || r.place === 'start') throw new Error('Åkaren har inte startat.');
        // Tiderna från det avbrutna åket gäller inte och läggs inte tillbaka bland de oparade.
        this.stripTimes(r, false);
        delete r.dsqReason;
        r.place = 'start'; r.status = null;
        this.course = this.course.filter(id => id !== r.racerId);
        this.done = this.done.filter(d => !(d.run === r.run && d.racerId === r.racerId));
        this.queue.push(r.racerId);
        return;
      }
      case 'move': {
        const from = this.queue.indexOf(x.racerId);
        if (from < 0) throw new Error('Åkaren står inte i startkön.');
        this.queue.splice(from, 1);
        this.queue.splice(Math.max(0, Math.min(x.to, this.queue.length)), 0, x.racerId);
        return;
      }
      case 'swap': {
        const a = cur(x.racerA), b = cur(x.racerB);
        if (!a || !b) throw new Error('Åkarna finns inte i åket.');
        if (a.place === 'course' && b.place === 'course') {
          swapField(a, b, 'startUs');
          swapField(a, b, 'startId');
          [a.splits, b.splits] = [b.splits, a.splits];
          [a.splitIds, b.splitIds] = [b.splitIds, a.splitIds];
          this.sortCourse();
          return;
        }
        if (a.finishUs === undefined || b.finishUs === undefined) throw new Error('Båda måste ha måltid eller båda vara i banan.');
        swapField(a, b, 'finishUs');
        swapField(a, b, 'finishId');
        return;
      }
    }
  }

  private assign(impulseId: string, racerId: RacerId, pos: Position): void {
    const run = this.run as RunNo;
    const r = this.ride(run, racerId);
    if (!r) throw new Error('Åkaren finns inte i åket.');
    const u = this.unpaired.find(x => x.id === impulseId);
    if (!u) throw new Error('Tiden finns inte bland de oparade.');
    if (pos === 'start') {
      if (r.place === 'done' && r.status !== 'OK') throw new Error('Åket är avslutat.');
      const i = this.take(impulseId)!;
      if (r.place === 'start') {
        this.queue = this.queue.filter(id => id !== racerId);
        this.toCourse(r, i);
      } else {
        this.release(r.startId);
        r.startUs = i.stampUs;
        r.startId = i.id;
        if (r.place === 'course') this.sortCourse();
      }
      return;
    }
    if (pos === 'finish') {
      if (r.place === 'start') throw new Error('Åkaren har inte startat.');
      if (r.startUs !== undefined && u.stampUs <= r.startUs) throw new Error('Måltiden är före starttiden.');
      const i = this.take(impulseId)!;
      if (r.place === 'done') {
        this.release(r.finishId);
        r.finishUs = i.stampUs;
        r.finishId = i.id;
        if (r.status === 'DNF') r.status = 'OK';
      } else {
        this.finish(r, i);
      }
      return;
    }
    const k = pos;
    if (k < 0 || k >= r.splits.length) throw new Error('Okänd mellantid.');
    if (r.place === 'start') throw new Error('Åkaren har inte startat.');
    const i = this.take(impulseId)!;
    this.release(r.splitIds[k]);
    r.splits[k] = i.stampUs;
    r.splitIds[k] = i.id;
    return;
  }

  publish(p: Publication): void {
    this.publications = this.publications.filter(x => x.list !== p.list);
    this.publications.push(p);
  }

  view(): AlpineView {
    return {
      setup: this.setup,
      channels: this.channels,
      run: this.run,
      queue: this.queue.slice(),
      course: this.course.slice(),
      done: this.done.slice(),
      rides: [...this.rides.values()].map(r => ({ ...r, splits: r.splits.slice(), splitIds: r.splitIds.slice() })),
      unpaired: this.unpaired.slice(),
      publications: this.publications.slice(),
      drawSeed: this.drawSeed,
      locked: { ...this.locked },
      locks: { start: this.locks.start && { ...this.locks.start }, finish: this.locks.finish && { ...this.locks.finish } },
      forerunnerMode: this.forerunnerMode,
    };
  }
}

/** Byt ett valfritt fält mellan två åk (fältet tas bort om det saknas). */
function swapField<K extends 'startUs' | 'startId' | 'finishUs' | 'finishId'>(a: Ride, b: Ride, k: K): void {
  const va = a[k], vb = b[k];
  if (vb === undefined) delete a[k]; else a[k] = vb;
  if (va === undefined) delete b[k]; else b[k] = va;
}

/** Åktid i µs, trunkerad till hundradelar (§ 634.1). null om åket saknar tid. */
export function runTimeUs(r: Ride | undefined): number | null {
  if (!r) return null;
  const raw = r.manualUs ?? (r.startUs !== undefined && r.finishUs !== undefined ? r.finishUs - r.startUs : null);
  return raw === null ? null : Math.floor(raw / 10_000) * 10_000;
}

/** Mellantid k i µs från start, trunkerad till hundradelar. */
export function splitUs(r: Ride | undefined, k: number): number | null {
  const s = r?.splits[k];
  if (!r || s === null || s === undefined || r.startUs === undefined) return null;
  return Math.floor((s - r.startUs) / 10_000) * 10_000;
}

