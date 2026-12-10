/**
 * Simulerad TBox som talar FDS-Binary. För att prova hela kedjan utan klocka.
 *
 * Reglerna för hur tiderna genereras går att ställa in (SimRules, flaggor till
 * bryggan Hampus 2026-12-09). Bara för utveckling (npm run demo); i appen ersatt av manuell simulering (0.22.0).
 *
 * PSL: varje heat målgång röd och blå bana (standardkanalerna 1 och 4) efter
 * åktiden, med en liten differens. Var N:e heat kommer målgångarna i omvänd
 * ordning, och var M:e "tappas" en så att bryggan måste hämta den med
 * nedladdning (som en riktig radiolucka).
 *
 * Alpint: en start på kanal 1 med slumpat startintervall, mellantider på kanal
 * 2 och 3 jämnt fördelade och mål på kanal 4 efter den slumpade åktiden. Var
 * N:e åkare kommer inte i mål (DNF): tidtagaren måste trycka DNF innan nästa
 * åkare går i mål, annars får fel åkare måltiden.
 */
import { encodeFrame, FrameDecoder, Msg } from '@psl/fds';
import type { Transport } from './types.js';

interface Stored { seq: number; stampUs: number; channel: number }

/** Ett intervall i sekunder, [min, max]; slumpas jämnt. */
export type Span = [number, number];

export interface SimRules {
  mode: 'psl' | 'alpine';
  /** Tid mellan starter (alpint) eller heat (PSL), s. */
  interval: Span;
  /** Åktid, s. */
  run: Span;
  /** Alpint: antal mellantider (0–2, kanal 2 och 3). */
  splits: number;
  /** Alpint: var N:e åkare kommer inte i mål (0 = aldrig). */
  dnfEvery: number;
  /** PSL: största differens mellan banorna, s. */
  diff: number;
  /** PSL: var N:e heat kommer målgångarna i omvänd ordning (0 = aldrig). */
  reverseEvery: number;
  /** PSL: var N:e heat tappas en målgång (0 = aldrig). */
  dropEvery: number;
  /** Antal åkare/heat innan simulatorn slutar (0 = utan slut). */
  count: number;
  /** Kanaler. */
  channels: { start: number; split: [number, number]; finish: number; red: number; blue: number };
}

export const DEFAULT_ALPINE_RULES: SimRules = {
  mode: 'alpine', interval: [6, 10], run: [7, 13], splits: 2, dnfEvery: 11, diff: 0, reverseEvery: 0, dropEvery: 0, count: 0,
  channels: { start: 1, split: [2, 3], finish: 4, red: 1, blue: 4 },
};

export const DEFAULT_PSL_RULES: SimRules = {
  mode: 'psl', interval: [10, 10], run: [4, 6], splits: 0, dnfEvery: 0, diff: 0.3, reverseEvery: 3, dropEvery: 5, count: 0,
  channels: { start: 1, split: [2, 3], finish: 4, red: 1, blue: 4 },
};

/** "8" → [8, 8], "6-10" → [6, 10]. Decimalkomma går också. */
export function parseSpan(text: string): Span {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(?:[-–]\s*(\d+(?:[.,]\d+)?))?\s*$/.exec(text);
  if (!m) throw new Error(`Kan inte tolka "${text}". Skriv t.ex. 8 eller 6-10.`);
  const a = Number(m[1]!.replace(',', '.')), b = m[2] ? Number(m[2].replace(',', '.')) : a;
  if (b < a) throw new Error(`${text}: det första talet ska vara minst`);
  return [a, b];
}

const pick = ([a, b]: Span) => a + Math.random() * (b - a);

/** Kort beskrivning av reglerna för konsolen. */
export function describeRules(r: SimRules): string {
  const span = ([a, b]: Span) => (a === b ? `${a}` : `${a}–${b}`);
  const every = (n: number, what: string) => (n > 0 ? `, var ${n}:e ${what}` : '');
  return r.mode === 'alpine'
    ? `Alpint: start var ${span(r.interval)} s, åktid ${span(r.run)} s, ${r.splits} mellantider${every(r.dnfEvery, 'åkare kommer inte i mål')}${r.count ? `, ${r.count} åkare` : ''}.`
    : `PSL: heat var ${span(r.interval)} s, åktid ${span(r.run)} s, differens upp till ${r.diff} s${every(r.reverseEvery, 'heat i omvänd ordning')}${every(r.dropEvery, 'heat tappas en målgång')}${r.count ? `, ${r.count} heat` : ''}.`;
}

export class SimTransport implements Transport {
  readonly description = 'simulerad TBox';
  private dataFns: ((c: Uint8Array) => void)[] = [];
  private timers: ReturnType<typeof setTimeout>[] = [];
  private seq = 0;
  private stored: Stored[] = [];
  private cycle = 0;
  private readonly rules: SimRules;

  /** `rules` eller bara läget (då standardreglerna). */
  constructor(rules: SimRules | 'psl' | 'alpine' = 'psl', private log: (m: string) => void = () => {}) {
    this.rules = typeof rules === 'string' ? (rules === 'alpine' ? DEFAULT_ALPINE_RULES : DEFAULT_PSL_RULES) : rules;
  }

  async open(): Promise<void> {
    const loop = () => {
      if (this.rules.count && this.cycle >= this.rules.count) { this.log(this.rules.mode === 'alpine' ? 'Klart: alla åkare har startat.' : 'Klart: alla heat är körda.'); return; }
      if (this.rules.mode === 'alpine') this.runAlpine(); else this.runPair();
      this.timers.push(setTimeout(loop, pick(this.rules.interval) * 1000));
    };
    this.timers.push(setTimeout(loop, 1000));
  }

  async write(data: Uint8Array): Promise<void> {
    new FrameDecoder(f => {
      if (f.payload[0] === Msg.DOWNLOAD_RUN) {
        this.emitFrame(encodeFrame({ seq: f.seq, flags: 0x10, payload: Uint8Array.of() }));
        for (const s of this.stored) this.emit(s, Msg.RECALLED_TIME);
      }
    }).push(data);
  }

  async close(): Promise<void> { for (const t of this.timers) clearTimeout(t); }
  onData(fn: (c: Uint8Array) => void): void { this.dataFns.push(fn); }
  onClose(): void {}

  /** Klocktid i µs sedan 2001-01-01, lokal tid som en TBox. */
  private nowUs(): number {
    const ms = Date.now() - new Date().getTimezoneOffset() * 60_000 - Date.UTC(2001, 0, 1);
    return ms * 1000 + Math.floor(Math.random() * 1000);
  }

  private stamp(channel: number, atUs: number): Stored {
    const s = { seq: ++this.seq & 0xffff, stampUs: atUs, channel };
    this.stored.push(s);
    return s;
  }

  private runPair(): void {
    const r = this.rules;
    this.cycle++;
    const runMs = pick(r.run) * 1000;
    const diffMs = (Math.random() * 2 - 1) * r.diff * 1000;
    const reverse = r.reverseEvery > 0 && this.cycle % r.reverseEvery === 0;
    const drop = r.dropEvery > 0 && this.cycle % r.dropEvery === 0;
    const n = this.cycle;
    this.timers.push(setTimeout(() => {
      const base = this.nowUs();
      const red = this.stamp(r.channels.red, base + Math.round(Math.min(0, diffMs) * -1000));
      const blue = this.stamp(r.channels.blue, base + Math.round(Math.max(0, diffMs) * 1000));
      const [a, b] = red.stampUs <= blue.stampUs ? [red, blue] : [blue, red];
      const order = reverse ? [b, a] : [a, b];
      // Den senare stämpeln skickas efter sin egen tid, den tidigare direkt.
      this.emit(order[0]!, Msg.NEW_TIME);
      this.log(`Heat ${n}: mål röd och blå, differens ${(Math.abs(diffMs) / 1000).toFixed(2)} s${reverse ? ', omvänd ordning' : ''}${drop ? ', en målgång tappas' : ''}`);
      this.timers.push(setTimeout(() => {
        if (!drop) this.emit(order[1]!, Msg.NEW_TIME);
        // Tappad målgång: nästa impuls avslöjar luckan.
      }, Math.abs(diffMs) + 20));
    }, runMs));
  }

  private runAlpine(): void {
    const r = this.rules;
    this.cycle++;
    const n = this.cycle;
    const start = this.nowUs();
    this.emit(this.stamp(r.channels.start, start), Msg.NEW_TIME);
    const dnf = r.dnfEvery > 0 && n % r.dnfEvery === 0;
    const runMs = pick(r.run) * 1000;
    this.log(`Åkare ${n}: start${dnf ? ', kommer inte i mål' : `, åktid ${(runMs / 1000).toFixed(2)} s`}`);
    if (dnf) return; // DNF: inga fler impulser
    const at = (frac: number, channel: number) => this.timers.push(setTimeout(() => {
      this.emit(this.stamp(channel, start + Math.round(runMs * frac * 1000)), Msg.NEW_TIME);
    }, runMs * frac));
    const k = Math.max(0, Math.min(2, r.splits));
    for (let i = 0; i < k; i++) at((i + 1) / (k + 1), r.channels.split[i]!);
    at(1, r.channels.finish);
  }

  private emit(s: Stored, id: number): void {
    const p = new Uint8Array(18); const dv = new DataView(p.buffer);
    const day = Math.floor(s.stampUs / 86_400_000_000);
    const inDay = s.stampUs - day * 86_400_000_000;
    const sec = Math.floor(inDay / 1e6), rest = inDay % 1e6, ms = Math.floor(rest / 1000), us = rest % 1000;
    p[0] = id; dv.setUint32(2, sec, true); dv.setUint16(6, day, true);
    dv.setUint16(8, ms | ((us >> 8) << 12), true); p[10] = us & 0xff;
    p[11] = s.channel; dv.setUint16(12, s.seq, true); p[16] = 0;
    this.emitFrame(encodeFrame({ seq: 0, flags: 0, payload: p }));
  }

  private emitFrame(f: Uint8Array): void { for (const fn of this.dataFns) fn(f); }
}
