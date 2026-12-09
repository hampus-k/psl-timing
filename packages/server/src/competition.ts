/**
 * Tävlingens tillstånd, byggt av händelseloggen.
 *
 * En tävling har en eller flera klasser, var och en med sin stege. Alla åk
 * körs i ett gemensamt schema (buildSchedule): utifrån och in, med heatnummer
 * i körordning. Tidtagningen är gemensam: en backe, två banor, ett åk i taget.
 *
 * `apply` är deterministisk: samma händelser i samma ordning ger alltid samma
 * tillstånd. Den kastar ett fel och lämnar tillståndet orört om händelsen
 * inte är tillåten just nu. Servern skriver bara händelser som gått igenom
 * `apply` till loggen.
 */
import { parseBibSeries, type RacerId, type CompetitionForm } from '@psl/core';
import { AlpineRace, drawBibs, hideUnrankedTimes, DEFAULT_ALPINE_CHANNELS, type AlpineChannels, type AlpineSetup, type AlpineView } from '@psl/alpine';
import { type Bracket, type Heat, type Lane, type LaneResult, type RankingRow, type RunRecord, type RunView, type Impulse, type ScheduledRun, type ClassLadder, buildSchedule, createBracket, confirmRun, defaultClassOrder, getHeat, lanesFor, ranking, roundName, swapLanes, undoRun, rerunRun, JuryRequiredError, RunTimer, NO_RACER, DEFAULT_PLAN, formatClock, parseClock, type PlanConfig } from '@psl/psl';
import type { ChannelMap, ClassSetup, ClockTime, CompetitionEvent, RankingPrintData } from './events.js';
import { OffsetEstimator } from './offset.js';

/** Ett åk i schemat. */
export type RunSlot = ScheduledRun;

export interface Finished {
  classId: string;
  className: string;
  heatId: string;
  heatNo: number;
  heatLabel: string;
  runIndex: 0 | 1;
  red: { racerId: RacerId; result: LaneResult };
  blue: { racerId: RacerId; result: LaneResult };
  diffUs: number | null;
  first: Lane | null;
  /** Åket kördes om; resultatet gäller inte. */
  voided?: boolean;
}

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

export interface Checkpoint {
  eventId: number;
  /** Serverns väggklocka (ms). */
  at: number;
  /** Heatet som bekräftades; null = före första heatet. */
  finished: Finished | null;
  /** Heatet kördes om eller ångrades senare. */
  voided?: boolean;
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

export interface UnpairedView {
  id: string;
  stampUs: number;
  channel: number;
  lane: Lane | null;
  manual: boolean;
}

export interface ClassView {
  id: string;
  name: string;
  bracket: Bracket;
  ranking: RankingRow[];
  /** Klassen är klar (final och lilla final avgjorda). */
  done: boolean;
}

export interface Snapshot {
  name: string;
  penaltyUs: number;
  channels: ChannelMap;
  /** Ensamåk när motståndare saknas. */
  soloRun: boolean;
  /** Tidsschemat (hålltider). */
  plan: PlanConfig;
  /** Tävlingens id i tävlingslistan ('' om ingen tävling är öppen). */
  competitionId: string;
  /** Avslutad tävling: kan visas och skrivas ut men inte ändras. */
  readonly: boolean;
  /** Punkter att gå tillbaka till, äldst först. */
  history: Checkpoint[];
  /** Gjorda återgångar, senast sist. Sätts av App. */
  rollbacks: RollbackView[];
  /** Rankingen stegarna byggdes på (för utskrift), om den skickades med. */
  rankingPrint: RankingPrintData | null;
  /** Klasserna i vald ordning. */
  classes: ClassView[];
  /** Hela körschemat med heatnummer. */
  schedule: RunSlot[];
  /** Har något åk bekräftats? Då kan klassordningen inte ändras. */
  started: boolean;
  current: {
    slot: RunSlot;
    className: string;
    /** T.ex. "Åttondelsfinal heat 3" (heat inom omgången). */
    heatLabel: string;
    lanes: Record<Lane, RacerId>;
    view: RunView;
    startUs: number | null;
  } | null;
  upcoming: RunSlot[];
  unpaired: UnpairedView[];
  recent: Finished[];
  /** Klocktid − serverns Date.now() i µs. Klienten räknar klocktid = (Date.now() + serverDelta) · 1000 + detta. */
  clockOffsetUs: number | null;
  /** Antal händelser i loggen; klienterna kan se om de missat något. */
  version: number;
  /** Tävlingsform: styr vyerna i webben. */
  form: CompetitionForm;
  /** Läget för en alpin tävling; null för PSL. */
  alpine: AlpineView | null;
}

/** Tom alpin tävling innan anmälningarna lästs in. */
export function emptyAlpineSetup(name = ''): AlpineSetup {
  return { name, discipline: 'SL', runs: 2, run2: 'reverse', dnfRun2: true, classes: [], racers: [], firstBib: 1, gap: 0 };
}

function checkAlpineChannels(ch: AlpineChannels): AlpineChannels {
  const ok = (n: number) => Number.isInteger(n) && n >= 0 && n <= 99;
  if (!ok(ch.start) || !ok(ch.finish) || ch.start === 0 || ch.finish === 0) throw new Error('Start och mål måste ha en kanal');
  if (ch.inter.length !== 2 || !ch.inter.every(ok)) throw new Error('Två mellantidskanaler (0 = används inte)');
  const used = [ch.start, ch.finish, ...ch.inter.filter(n => n > 0)];
  if (new Set(used).size !== used.length) throw new Error('Två mätpunkter kan inte ha samma kanal');
  const sec = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 3600;
  const out: AlpineChannels = { start: ch.start, inter: [...ch.inter], finish: ch.finish };
  if (ch.minInterS !== undefined) {
    if (!Array.isArray(ch.minInterS) || ch.minInterS.length !== 2 || !ch.minInterS.every(sec)) throw new Error('Minsta tid till mellantid måste vara 0–3600 s');
    out.minInterS = [...ch.minInterS];
  }
  if (ch.minFinishS !== undefined) {
    if (!sec(ch.minFinishS)) throw new Error('Minsta åktid måste vara 0–3600 s');
    out.minFinishS = ch.minFinishS;
  }
  return out;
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

/** Identitet för en impuls: unik per klocka och löpnummer. */
export const impulseKey = (source: string, seq: number, stampUs: number) => `${source}#${seq}@${stampUs}`;

const RECENT_MAX = 40;
const same = (a: { classId: string; heatId: string; runIndex: number } | null, b: { classId: string; heatId: string; runIndex: number } | null) =>
  !!a && !!b && a.classId === b.classId && a.heatId === b.heatId && a.runIndex === b.runIndex;

export class Competition {
  name = '';
  penaltyUs = 500_000;
  soloRun = true;
  plan: PlanConfig = { ...DEFAULT_PLAN };
  competitionId = '';
  readonly = false;
  /** Sätts av App före varje apply: händelsens id och tid i loggen. */
  eventId = 0;
  eventAt = 0;
  history: Checkpoint[] = [];
  rollbacks: RollbackView[] = [];
  rankingPrint: RankingPrintData | null = null;
  channels: ChannelMap = { red: 1, blue: 4 };
  private classes = new Map<string, ClassLadder>();
  private order: string[] = [];
  private schedule: RunSlot[] = [];
  private selected: RunSlot | null = null;
  private timer = new RunTimer();
  private timerSlot: RunSlot | null = null;
  private startUs: number | null = null;
  private seen = new Set<string>();
  private recentList: Finished[] = [];
  readonly offset = new OffsetEstimator();
  /** Sätts av senaste impulsen: true om den redan var känd. */
  lastImpulseDuplicate = false;
  version = 0;
  form: CompetitionForm = 'psl';
  /** Alpin tävling; null för PSL. */
  alpine: AlpineRace | null = null;

  /** Gör tävlingen alpin. Anropas av App innan loggen spelas upp. */
  setForm(form: CompetitionForm): void {
    this.form = form;
    this.alpine = form === 'alpine' ? new AlpineRace(emptyAlpineSetup(), { ...DEFAULT_ALPINE_CHANNELS, inter: [...DEFAULT_ALPINE_CHANNELS.inter] }) : null;
  }

  private race(): AlpineRace {
    if (!this.alpine) throw new Error('Tävlingen är inte alpin');
    return this.alpine;
  }

  apply(e: CompetitionEvent): void {
    if (this.alpine && !e.t.startsWith('alpine') && e.t !== 'impulse' && e.t !== 'plan') throw new Error('Händelsen gäller inte alpina tävlingar');
    switch (e.t) {
      case 'alpineSetup': {
        const err = this.race().configure(checkAlpineSetup(e.setup));
        if (err) throw new Error(err);
        this.name = e.setup.name;
        break;
      }
      case 'alpineDraw': {
        const r = this.race();
        if (!Number.isInteger(e.seed)) throw new Error('Ogiltigt frö');
        if (!r.setup.racers.length) throw new Error('Inga åkare att lotta');
        const err = r.setDrawn({ ...r.setup, racers: drawBibs(r.setup, e.seed) }, e.seed);
        if (err) throw new Error(err);
        break;
      }
      case 'alpineChannels': this.race().channels = checkAlpineChannels(e.channels); break;
      case 'alpineRun': { const err = this.race().startRun(e.run); if (err) throw new Error(err); break; }
      case 'alpineAct': { const err = this.race().act(e.act); if (err) throw new Error(err); break; }
      case 'alpinePublish': {
        const r = this.race();
        if (e.list !== 'total' && e.list > r.run) throw new Error('Åket har inte startat');
        if (e.kind === 'official' && !r.finished()) throw new Error('Tävlingen är inte klar. Alla åkare måste ha gått i mål eller fått status.');
        r.publish({ list: e.list, kind: e.kind, at: this.eventAt });
        break;
      }
      case 'setup': this.setup(e); break;
      case 'plan': this.plan = checkPlan(e.plan); break;
      case 'channels':
        if (e.channels.red === e.channels.blue) throw new Error('Röd och blå bana kan inte ha samma kanal');
        this.channels = e.channels;
        break;
      case 'classOrder': {
        if (this.started()) throw new Error('Klassordningen kan inte ändras när tävlingen har börjat');
        const ids = new Set(this.classes.keys());
        if (e.order.length !== ids.size || !e.order.every(id => ids.has(id))) throw new Error('Klassordningen måste innehålla alla klasser en gång');
        this.order = [...e.order];
        this.rebuild();
        break;
      }
      case 'select': {
        const slot = this.find(e.classId, e.heatId, e.runIndex);
        if (!slot || !this.runnable(slot)) throw new Error('Det åket kan inte köras nu');
        if (this.timerBusy()) throw new Error('Bekräfta eller backa aktuellt åk först');
        this.selected = slot;
        break;
      }
      case 'swapLanes': {
        const c = this.cls(e.classId);
        const cur = this.slot();
        if (cur && cur.classId === c.id && cur.heatId === e.heatId && this.timerBusy()) throw new Error('Backa till start innan banorna byts');
        swapLanes(c.bracket, e.heatId);
        break;
      }
      case 'arm': {
        const slot = this.slot();
        if (!slot) throw new Error('Inget åk att köra');
        this.timer.arm();
        this.timerSlot = slot; this.startUs = null;
        this.markEmptyLane();
        break;
      }
      case 'reset':
        this.timer.reset();
        this.timerSlot = null; this.startUs = null;
        break;
      case 'impulse': this.impulse(e.time); break;
      case 'manualFinish': {
        if (!this.timerSlot) throw new Error('Tryck Tidtagning redo först');
        this.checkLane(e.lane);
        const id = impulseKey('manuell', this.version, e.stampUs);
        this.timer.addUnpaired({ lane: e.lane, stampUs: e.stampUs, seq: -1, manual: true, id, channel: 0 });
        this.timer.assignUnpairedById(id, e.lane);
        break;
      }
      case 'assign': this.checkLane(e.lane); this.timer.assignUnpairedById(e.unpairedId, e.lane); break;
      case 'discard': this.timer.discardUnpaired(e.unpairedId); break;
      case 'status':
        if (!this.timerSlot) throw new Error('Tryck Tidtagning redo först');
        this.checkLane(e.lane);
        this.timer.setStatus(e.lane, e.status);
        break;
      case 'confirm': this.confirm(e.juryWinner); break;
      case 'rerun': {
        const c = this.cls(e.classId);
        if (this.timerBusy()) throw new Error('Backa aktuellt åk till start först');
        const cleared = rerunRun(c.bracket, e.heatId, e.runIndex);
        for (const r of this.recentList) {
          if (r.classId === c.id && r.heatId === e.heatId && cleared.includes(r.runIndex)) r.voided = true;
        }
        for (const p of this.history) {
          const f = p.finished;
          if (f && !p.voided && f.classId === c.id && f.heatId === e.heatId && cleared.includes(f.runIndex)) p.voided = true;
        }
        this.selected = this.find(c.id, e.heatId, e.runIndex);
        break;
      }
      case 'undo': {
        const c = this.cls(e.classId);
        if (this.timerBusy()) throw new Error('Backa aktuellt åk till start först');
        const h = getHeat(c.bracket, e.heatId);
        const idx = h.runs[1] ? 1 : 0;
        undoRun(c.bracket, e.heatId);
        for (let i = this.history.length - 1; i >= 0; i--) {
          const f = this.history[i]!.finished;
          if (f && !this.history[i]!.voided && f.classId === c.id && f.heatId === e.heatId && f.runIndex === idx) { this.history[i]!.voided = true; break; }
        }
        this.recentList = this.recentList.filter(r => r.voided || !(r.classId === c.id && r.heatId === e.heatId && r.runIndex === idx));
        this.selected = this.find(c.id, e.heatId, idx);
        break;
      }
    }
    this.version++;
  }

  private setup(e: Extract<CompetitionEvent, { t: 'setup' }>): void {
    if (!e.fresh && this.started()) throw new Error('Tävlingen har redan börjat. Välj Ny tävling för att börja om.');
    const setups: ClassSetup[] = e.classes ?? (e.racers ? [{ id: 'A', name: '', racers: e.racers }] : []);
    if (!setups.length) throw new Error('Inga klasser');
    const ids = new Set<string>();
    const racerIds = new Set<string>();
    const classes = new Map<string, ClassLadder>();
    for (const cs of setups) {
      if (ids.has(cs.id)) throw new Error(`Klassen ${cs.name || cs.id} finns två gånger`);
      ids.add(cs.id);
      for (const r of cs.racers) {
        if (racerIds.has(r.id)) throw new Error(`${r.firstName} ${r.lastName} (${r.bib}) finns i flera klasser`);
        racerIds.add(r.id);
      }
      try {
        classes.set(cs.id, { id: cs.id, name: cs.name, bracket: createBracket(cs.racers, e.penaltyUs, { soloRuns: e.soloRun ?? true }) });
      } catch (err) {
        throw new Error(`${cs.name || 'Klassen'}: ${(err as Error).message}`);
      }
    }
    const order = e.order ?? defaultClassOrder([...classes.values()]);
    if (order.length !== classes.size || !order.every(id => classes.has(id))) throw new Error('Klassordningen måste innehålla alla klasser en gång');
    this.name = e.name; this.penaltyUs = e.penaltyUs; this.soloRun = e.soloRun ?? true; this.rankingPrint = e.rankingPrint ?? null; this.channels = e.channels;
    this.classes = classes; this.order = [...order];
    this.selected = null; this.timer = new RunTimer(); this.timerSlot = null; this.startUs = null;
    this.recentList = [];
    this.history = [{ eventId: this.eventId, at: this.eventAt, finished: null }];
    this.rebuild();
  }

  private rebuild(): void {
    this.schedule = buildSchedule(this.order.map(id => this.classes.get(id)!));
  }

  private cls(id: string | undefined): ClassLadder {
    const c = this.classes.get(id ?? this.order[0] ?? '');
    if (!c) throw new Error(this.classes.size ? `Okänd klass ${id}` : 'Ingen startlista inläst');
    return c;
  }

  private find(classId: string | undefined, heatId: string, runIndex: 0 | 1): RunSlot | null {
    const cid = classId ?? this.order[0];
    return this.schedule.find(s => s.classId === cid && s.heatId === heatId && s.runIndex === runIndex) ?? null;
  }

  /** Kan åket köras nu? Båda åkarna kända, inte redan kört, åk 1 före åk 2. */
  private runnable(s: RunSlot): boolean {
    const c = this.classes.get(s.classId);
    if (!c) return false;
    const h = getHeat(c.bracket, s.heatId);
    if (h.winner || h.walkover || h.runs[s.runIndex] || !h.top) return false;
    if (h.solo) return s.runIndex === 0;
    if (!h.bottom) return false;
    return s.runIndex === 0 || h.runs[0] !== null;
  }

  /** Ensamåk: den tomma banan räknas som klar så att åket kan bekräftas när åkaren är i mål. */
  private markEmptyLane(): void {
    const slot = this.timerSlot;
    if (!slot) return;
    const c = this.cls(slot.classId);
    const lanes = lanesFor(c.bracket, getHeat(c.bracket, slot.heatId), slot.runIndex);
    for (const l of ['red', 'blue'] as const) if (lanes[l] === NO_RACER) this.timer.setAbsent(l);
  }

  /** Ensamåk: den tomma banan tar inte emot tider eller status. */
  private checkLane(lane: Lane): void {
    const slot = this.slot();
    if (!slot) return;
    const c = this.cls(slot.classId);
    if (lanesFor(c.bracket, getHeat(c.bracket, slot.heatId), slot.runIndex)[lane] === NO_RACER) throw new Error('Ingen åkare i den banan (ensamåk)');
  }

  private started(): boolean {
    for (const c of this.classes.values()) if (c.bracket.heats.some(h => h.runs[0])) return true;
    return false;
  }

  private impulse(t: ClockTime): void {
    const key = impulseKey(t.source, t.seq, t.stampUs);
    this.lastImpulseDuplicate = this.seen.has(key);
    if (this.lastImpulseDuplicate) return; // dubblett (omsändning eller nedladdning)
    this.seen.add(key);
    this.offset.add(t.stampUs, t.receivedAtMs * 1000);
    if (this.alpine) {
      // En mellantid som inte passar någon struntas i och loggas inte (som en dubblett).
      if (!this.alpine.impulse({ id: key, channel: t.channel, stampUs: t.stampUs, manual: t.manual })) { this.seen.delete(key); this.lastImpulseDuplicate = true; }
      return;
    }
    if (t.channel === this.channels.start) {
      if (this.timerSlot && this.timer.view().phase === 'armed') this.startUs = t.stampUs;
      return;
    }
    const lane: Lane | null = t.channel === this.channels.red ? 'red' : t.channel === this.channels.blue ? 'blue' : null;
    const imp: Impulse = { lane: lane ?? 'red', stampUs: t.stampUs, seq: t.seq, manual: t.manual, receivedAtMs: t.receivedAtMs, id: key, channel: t.channel };
    if (lane) this.timer.onImpulse(imp); else this.timer.addUnpaired(imp);
  }

  private confirm(juryWinner?: Lane): void {
    const slot = this.timerSlot;
    if (!slot) throw new Error('Inget åk pågår');
    const c = this.cls(slot.classId);
    const v = this.timer.view();
    if (v.phase !== 'both-finished') throw new Error('Båda banorna måste ha tid eller status');
    const h = getHeat(c.bracket, slot.heatId);
    const lanes = lanesFor(c.bracket, h, slot.runIndex);
    const run: RunRecord = { red: lanes.red, blue: lanes.blue, redResult: v.red, blueResult: v.blue, ...(juryWinner ? { juryWinner } : {}) };
    try {
      confirmRun(c.bracket, slot.heatId, slot.runIndex, run);
    } catch (err) {
      if (err instanceof JuryRequiredError) throw new Error(err.message);
      throw err;
    }
    this.recentList.unshift({
      classId: c.id, className: c.name, heatId: h.id, heatNo: slot.heatNo, heatLabel: this.heatLabel(c, h), runIndex: slot.runIndex,
      red: { racerId: lanes.red, result: v.red }, blue: { racerId: lanes.blue, result: v.blue },
      diffUs: v.diffUs, first: v.first,
    });
    this.recentList.length = Math.min(this.recentList.length, RECENT_MAX);
    this.history.push({ eventId: this.eventId, at: this.eventAt, finished: { ...this.recentList[0]! } });
    this.timer = this.timer.next();
    this.timerSlot = null; this.startUs = null; this.selected = null;
  }

  /** Pågår ett åk (tidtagning redo eller tider inne)? */
  timerBusyPublic(): boolean { return this.timerBusy(); }

  private timerBusy(): boolean {
    return this.timerSlot !== null && this.timer.view().phase !== 'idle';
  }

  private upcomingSlots(): RunSlot[] {
    return this.schedule.filter(s => this.runnable(s));
  }

  /** Åket som står på tur: pågående, valt av operatören, eller nästa i körschemat. */
  slot(): RunSlot | null {
    if (this.timerSlot) return this.timerSlot;
    const next = this.upcomingSlots();
    if (this.selected && next.some(s => same(s, this.selected))) return this.selected;
    return next[0] ?? null;
  }

  heatLabel(c: ClassLadder, h: Heat): string {
    if (h.bronze) return 'Lilla finalen';
    if (h.round === Math.log2(c.bracket.size) - 1) return 'Final';
    return `${roundName(c.bracket.size, h.round)}, match ${h.index + 1}`;
  }

  snapshot(): Snapshot {
    const slot = this.slot();
    let current: Snapshot['current'] = null;
    if (slot) {
      const c = this.cls(slot.classId);
      const h = getHeat(c.bracket, slot.heatId);
      current = {
        slot, className: c.name, heatLabel: this.heatLabel(c, h), lanes: lanesFor(c.bracket, h, slot.runIndex),
        view: this.timerSlot ? this.timer.view() : idleView(),
        startUs: this.startUs,
      };
    }
    const lanesByChannel = (ch: number): Lane | null => ch === this.channels.red ? 'red' : ch === this.channels.blue ? 'blue' : null;
    const classes: ClassView[] = this.order.map(id => {
      const c = this.classes.get(id)!;
      const finals = c.bracket.heats.filter(h => h.round === Math.log2(c.bracket.size) - 1);
      return { id, name: c.name, bracket: c.bracket, ranking: ranking(c.bracket), done: finals.every(h => h.winner || h.walkover) };
    });
    return {
      name: this.name, penaltyUs: this.penaltyUs, channels: this.channels, soloRun: this.soloRun, plan: this.plan, competitionId: this.competitionId, readonly: this.readonly,
      history: this.history, rollbacks: this.rollbacks, rankingPrint: this.rankingPrint,
      classes, schedule: this.schedule, started: this.started(), current,
      upcoming: this.upcomingSlots().filter(s => !same(s, slot)).slice(0, 8),
      unpaired: this.timer.unpaired.map(imp => ({
        id: imp.id ?? '', stampUs: imp.stampUs, channel: imp.channel ?? 0,
        lane: lanesByChannel(imp.channel ?? 0), manual: imp.manual ?? false,
      })),
      recent: this.recentList,
      clockOffsetUs: this.offset.offsetUs,
      version: this.version,
      form: this.form,
      alpine: this.alpine?.view() ?? null,
    };
  }
}

function idleView(): RunView {
  return { phase: 'idle', red: { status: 'OK' }, blue: { status: 'OK' }, first: null, diffUs: null, referenceUs: null, reordered: false };
}

/** Kontrollera anmälningarna innan de tas in i tävlingen. */
function checkAlpineSetup(s: AlpineSetup): AlpineSetup {
  if (!['SL', 'GS', 'SG', 'DH'].includes(s.discipline)) throw new Error('Okänd disciplin');
  if (s.runs !== 1 && s.runs !== 2) throw new Error('Ett eller två åk');
  const classIds = new Set<string>();
  for (const c of s.classes) {
    if (classIds.has(c.id)) throw new Error(`Klassen ${c.name} finns två gånger`);
    if (c.firstBib !== undefined && (!Number.isInteger(c.firstBib) || c.firstBib < 1)) throw new Error(`${c.name}: första startnummer måste vara 1 eller mer`);
    classIds.add(c.id);
  }
  const ids = new Set<string>(), bibs = new Set<number>();
  for (const r of s.racers) {
    if (ids.has(r.id)) throw new Error(`${r.firstName} ${r.lastName} finns två gånger`);
    ids.add(r.id);
    if (!classIds.has(r.classId)) throw new Error(`${r.firstName} ${r.lastName}: okänd klass`);
    if (r.bib) {
      if (bibs.has(r.bib)) throw new Error(`Startnummer ${r.bib} finns två gånger`);
      bibs.add(r.bib);
    }
  }
  if (!Number.isInteger(s.firstBib) || s.firstBib < 1) throw new Error('Första startnummer måste vara 1 eller mer');
  if (!Number.isInteger(s.gap) || s.gap < 0) throw new Error('Luckan mellan klasserna kan inte vara negativ');
  if (s.bibSeries !== undefined) {
    if (typeof s.bibSeries !== 'string') throw new Error('Nummerlappsserierna ska vara text');
    const e = parseBibSeries(s.bibSeries).error;
    if (e) throw new Error(e);
  }
  return s;
}
