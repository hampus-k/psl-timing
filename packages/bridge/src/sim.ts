/**
 * Simulerad TBox som talar FDS-Binary. För att prova hela kedjan utan klocka.
 *
 * Varje period: startimpuls på kanal 1, sedan målgång röd (kanal 2) och blå
 * (kanal 3) efter ca 4–6 s med en liten differens. Ibland skickas målgångarna
 * i omvänd ordning, och ibland "tappas" en så att bryggan måste hämta den
 * med nedladdning (som en riktig radiolucka).
 */
import { encodeFrame, FrameDecoder, Msg } from '@psl/fds';
import type { Transport } from './types.js';

interface Stored { seq: number; stampUs: number; channel: number }

export class SimTransport implements Transport {
  readonly description = 'simulerad TBox';
  private dataFns: ((c: Uint8Array) => void)[] = [];
  private timers: ReturnType<typeof setTimeout>[] = [];
  private seq = 0;
  private stored: Stored[] = [];
  private cycle = 0;

  constructor(private periodMs = 10_000) {}

  async open(): Promise<void> {
    const loop = () => { this.runPair(); this.timers.push(setTimeout(loop, this.periodMs)); };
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
    this.cycle++;
    this.emit(this.stamp(1, this.nowUs()), Msg.NEW_TIME);
    const runMs = 4000 + Math.random() * 2000;
    const diffMs = (Math.random() - 0.5) * 600;
    const reverse = this.cycle % 3 === 0;
    const drop = this.cycle % 5 === 0;
    this.timers.push(setTimeout(() => {
      const base = this.nowUs();
      const red = this.stamp(2, base + Math.round(Math.min(0, diffMs) * -1000));
      const blue = this.stamp(3, base + Math.round(Math.max(0, diffMs) * 1000));
      const [a, b] = red.stampUs <= blue.stampUs ? [red, blue] : [blue, red];
      const order = reverse ? [b, a] : [a, b];
      // Den senare stämpeln skickas efter sin egen tid, den tidigare direkt.
      this.emit(order[0]!, Msg.NEW_TIME);
      this.timers.push(setTimeout(() => {
        if (!drop) this.emit(order[1]!, Msg.NEW_TIME);
        // Tappad målgång: nästa impuls avslöjar luckan.
      }, Math.abs(diffMs) + 20));
    }, runMs));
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
