/**
 * Förbindelse bryggan → server över WebSocket.
 *
 * Varje tid ligger kvar i utkorgen tills servern kvitterat den (kvittensen
 * skickas först när tiden ligger på disk). Vid avbrott återansluts och allt
 * okvitterat skickas om; servern tar bort dubbletter.
 */
import WebSocket from 'ws';
import type { ClockTime } from './types.js';

export interface LinkStatus { connected: boolean; description: string; message?: string; missing?: number[]; updatedAtMs: number }

export class ServerLink {
  private ws: WebSocket | null = null;
  private outbox = new Map<number, ClockTime>();
  private nextId = 1;
  private status: LinkStatus | null = null;
  private stopped = false;
  private retryMs = 500;

  constructor(private url: string, private log: (m: string) => void = console.log) {}

  start(): void { this.connect(); }

  stop(): void { this.stopped = true; this.ws?.close(); }

  get pending(): number { return this.outbox.size; }

  sendTime(t: ClockTime): void {
    const id = this.nextId++;
    this.outbox.set(id, t);
    this.flushOne(id, t);
  }

  setStatus(s: LinkStatus): void {
    this.status = s;
    this.raw({ type: 'bridge-status', status: s });
  }

  private connect(): void {
    if (this.stopped) return;
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.on('open', () => {
      this.retryMs = 500;
      this.log(`Ansluten till servern ${this.url}`);
      this.raw({ type: 'hello', role: 'bridge' });
      if (this.status) this.raw({ type: 'bridge-status', status: this.status });
      for (const [id, t] of this.outbox) this.flushOne(id, t);
    });
    ws.on('message', d => {
      let m: { type: string; id?: number; ok?: boolean; error?: string };
      try { m = JSON.parse(String(d)); } catch { return; }
      if (m.type === 'ack' && m.id !== undefined && this.outbox.has(m.id)) {
        if (!m.ok) this.log(`Servern avvisade tid: ${m.error}`);
        this.outbox.delete(m.id);
      }
    });
    ws.on('close', () => {
      this.ws = null;
      if (this.stopped) return;
      setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 5000);
    });
    ws.on('error', () => { /* close följer */ });
  }

  private flushOne(id: number, t: ClockTime): void {
    this.raw({ type: 'time', id, time: t });
  }

  private raw(m: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
}
