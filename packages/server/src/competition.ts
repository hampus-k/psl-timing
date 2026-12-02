/**
 * Tävlingens tillstånd, byggt av händelseloggen.
 *
 * `apply` är deterministisk: samma händelser i samma ordning ger alltid samma
 * tillstånd. Den kastar ett fel och lämnar tillståndet orört om händelsen
 * inte är tillåten just nu. Servern skriver bara händelser som gått igenom
 * `apply` till loggen.
 */
import {
  type Bracket, type Heat, type Lane, type LaneResult, type RacerId, type RankingRow, type RunRecord,
  type RunView, type Slot, type Impulse,
  createBracket, confirmRun, getHeat, lanesFor, ranking, roundName, swapLanes, undoRun, upcoming,
  JuryRequiredError, RunTimer,
} from '@psl/core';
import type { ChannelMap, ClockTime, CompetitionEvent } from './events.js';
import { OffsetEstimator } from './offset.js';

export interface Finished {
  heatId: string;
  heatLabel: string;
  runIndex: 0 | 1;
  red: { racerId: RacerId; result: LaneResult };
  blue: { racerId: RacerId; result: LaneResult };
  diffUs: number | null;
  first: Lane | null;
}

export interface UnpairedView {
  id: string;
  stampUs: number;
  channel: number;
  lane: Lane | null;
  manual: boolean;
}

export interface Snapshot {
  name: string;
  penaltyUs: number;
  channels: ChannelMap;
  bracket: Bracket | null;
  current: {
    slot: Slot;
    heatLabel: string;
    lanes: Record<Lane, RacerId>;
    view: RunView;
    startUs: number | null;
  } | null;
  upcoming: Slot[];
  unpaired: UnpairedView[];
  recent: Finished[];
  ranking: RankingRow[];
  /** Klocktid − serverns Date.now() i µs. Klienten räknar klocktid = (Date.now() + serverDelta) · 1000 + detta. */
  clockOffsetUs: number | null;
  /** Antal händelser i loggen; klienterna kan se om de missat något. */
  version: number;
}

/** Identitet för en impuls: unik per klocka och löpnummer. */
export const impulseKey = (source: string, seq: number, stampUs: number) => `${source}#${seq}@${stampUs}`;

const RECENT_MAX = 12;

export class Competition {
  name = '';
  penaltyUs = 500_000;
  channels: ChannelMap = { red: 2, blue: 3 };
  bracket: Bracket | null = null;
  private selected: Slot | null = null;
  private timer = new RunTimer();
  private timerSlot: Slot | null = null;
  private startUs: number | null = null;
  private seen = new Set<string>();
  private recentList: Finished[] = [];
  readonly offset = new OffsetEstimator();
  /** Sätts av senaste impulsen: true om den redan var känd. */
  lastImpulseDuplicate = false;
  version = 0;

  apply(e: CompetitionEvent): void {
    switch (e.t) {
      case 'setup': {
        if (!e.fresh && this.bracket && this.bracket.heats.some(h => h.runs[0])) throw new Error('Tävlingen har redan börjat. Välj Ny tävling för att börja om.');
        const b = createBracket(e.racers, e.penaltyUs);
        this.name = e.name; this.penaltyUs = e.penaltyUs; this.channels = e.channels;
        this.bracket = b;
        this.selected = null; this.timer = new RunTimer(); this.timerSlot = null; this.startUs = null;
        this.recentList = [];
        break;
      }
      case 'channels':
        if (e.channels.red === e.channels.blue) throw new Error('Röd och blå bana kan inte ha samma kanal');
        this.channels = e.channels;
        break;
      case 'select': {
        const b = this.need();
        const ok = upcoming(b, 64).some(s => s.heatId === e.heatId && s.runIndex === e.runIndex);
        if (!ok) throw new Error('Det åket kan inte köras nu');
        if (this.timerSlot && this.timerBusy()) throw new Error('Bekräfta eller backa aktuellt åk först');
        this.selected = { heatId: e.heatId, runIndex: e.runIndex };
        break;
      }
      case 'swapLanes': {
        const b = this.need();
        if (this.isCurrent(e.heatId) && this.timerBusy()) throw new Error('Backa till start innan banorna byts');
        swapLanes(b, e.heatId);
        break;
      }
      case 'arm': {
        const slot = this.slot();
        if (!slot) throw new Error('Inget åk att köra');
        this.timer.arm();
        this.timerSlot = slot; this.startUs = null;
        break;
      }
      case 'reset':
        this.timer.reset();
        this.timerSlot = null; this.startUs = null;
        break;
      case 'impulse': this.impulse(e.time); break;
      case 'manualFinish': {
        if (!this.timerSlot) throw new Error('Tryck Tidtagning redo först');
        const id = impulseKey('manuell', this.version, e.stampUs);
        this.timer.addUnpaired({ lane: e.lane, stampUs: e.stampUs, seq: -1, manual: true, id, channel: 0 });
        this.timer.assignUnpairedById(id, e.lane);
        break;
      }
      case 'assign': {
        this.timer.assignUnpairedById(e.unpairedId, e.lane);
        break;
      }
      case 'status':
        if (!this.timerSlot) throw new Error('Tryck Tidtagning redo först');
        this.timer.setStatus(e.lane, e.status);
        break;
      case 'confirm': this.confirm(e.juryWinner); break;
      case 'undo': {
        const b = this.need();
        if (this.timerBusy()) throw new Error('Backa aktuellt åk till start först');
        const h = getHeat(b, e.heatId);
        const idx = h.runs[1] ? 1 : 0;
        undoRun(b, e.heatId);
        this.recentList = this.recentList.filter(r => !(r.heatId === e.heatId && r.runIndex === idx));
        this.selected = { heatId: e.heatId, runIndex: idx };
        break;
      }
    }
    this.version++;
  }

  private impulse(t: ClockTime): void {
    const key = impulseKey(t.source, t.seq, t.stampUs);
    this.lastImpulseDuplicate = this.seen.has(key);
    if (this.lastImpulseDuplicate) return; // dubblett (omsändning eller nedladdning)
    this.seen.add(key);
    this.offset.add(t.stampUs, t.receivedAtMs * 1000);
    if (t.channel === this.channels.start) {
      if (this.timerSlot && this.timer.view().phase === 'armed') this.startUs = t.stampUs;
      return;
    }
    const lane: Lane | null = t.channel === this.channels.red ? 'red' : t.channel === this.channels.blue ? 'blue' : null;
    const imp: Impulse = { lane: lane ?? 'red', stampUs: t.stampUs, seq: t.seq, manual: t.manual, receivedAtMs: t.receivedAtMs, id: key, channel: t.channel };
    if (lane) this.timer.onImpulse(imp); else this.timer.addUnpaired(imp);
  }


  private confirm(juryWinner?: Lane): void {
    const b = this.need();
    const slot = this.timerSlot;
    if (!slot) throw new Error('Inget åk pågår');
    const v = this.timer.view();
    if (v.phase !== 'both-finished') throw new Error('Båda banorna måste ha tid eller status');
    const h = getHeat(b, slot.heatId);
    const lanes = lanesFor(b, h, slot.runIndex);
    const run: RunRecord = { red: lanes.red, blue: lanes.blue, redResult: v.red, blueResult: v.blue, ...(juryWinner ? { juryWinner } : {}) };
    try {
      confirmRun(b, slot.heatId, slot.runIndex, run);
    } catch (err) {
      if (err instanceof JuryRequiredError) throw new Error(err.message);
      throw err;
    }
    this.recentList.unshift({
      heatId: h.id, heatLabel: this.heatLabel(h), runIndex: slot.runIndex,
      red: { racerId: lanes.red, result: v.red }, blue: { racerId: lanes.blue, result: v.blue },
      diffUs: v.diffUs, first: v.first,
    });
    this.recentList.length = Math.min(this.recentList.length, RECENT_MAX);
    this.timer = this.timer.next();
    this.timerSlot = null; this.startUs = null; this.selected = null;
  }

  private need(): Bracket {
    if (!this.bracket) throw new Error('Ingen startlista inläst');
    return this.bracket;
  }

  private timerBusy(): boolean {
    return this.timerSlot !== null && this.timer.view().phase !== 'idle';
  }

  private isCurrent(heatId: string): boolean {
    return this.slot()?.heatId === heatId;
  }

  /** Åket som står på tur: pågående, valt av operatören, eller nästa i körordningen. */
  slot(): Slot | null {
    if (this.timerSlot) return this.timerSlot;
    if (!this.bracket) return null;
    const next = upcoming(this.bracket, 64);
    if (this.selected && next.some(s => s.heatId === this.selected!.heatId && s.runIndex === this.selected!.runIndex)) return this.selected;
    return next[0] ?? null;
  }

  heatLabel(h: Heat): string {
    if (!this.bracket) return h.id;
    if (h.bronze) return 'Lilla finalen';
    return `${roundName(this.bracket.size, h.round)} heat ${h.index + 1}`;
  }

  snapshot(): Snapshot {
    const b = this.bracket;
    const slot = this.slot();
    let current: Snapshot['current'] = null;
    if (b && slot) {
      const h = getHeat(b, slot.heatId);
      current = {
        slot, heatLabel: this.heatLabel(h), lanes: lanesFor(b, h, slot.runIndex),
        view: this.timerSlot ? this.timer.view() : idleView(),
        startUs: this.startUs,
      };
    }
    const lanesByChannel = (ch: number): Lane | null => ch === this.channels.red ? 'red' : ch === this.channels.blue ? 'blue' : null;
    return {
      name: this.name, penaltyUs: this.penaltyUs, channels: this.channels, bracket: b, current,
      upcoming: b ? upcoming(b, 8).filter(s => !(slot && s.heatId === slot.heatId && s.runIndex === slot.runIndex)) : [],
      unpaired: this.timer.unpaired.map(imp => ({
        id: imp.id ?? '', stampUs: imp.stampUs, channel: imp.channel ?? 0,
        lane: lanesByChannel(imp.channel ?? 0), manual: imp.manual ?? false,
      })),
      recent: this.recentList,
      ranking: b ? ranking(b) : [],
      clockOffsetUs: this.offset.offsetUs,
      version: this.version,
    };
  }
}

function idleView(): RunView {
  return { phase: 'idle', red: { status: 'OK' }, blue: { status: 'OK' }, first: null, diffUs: null, referenceUs: null, reordered: false };
}
