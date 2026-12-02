/**
 * Anslutning till servern. Ett enda reaktivt objekt som vyerna läser.
 *
 * - Hela läget kommer som 'state' efter varje ändring.
 * - Kommandon kvitteras först när händelsen ligger på disk.
 * - Tidssynk mot servern (NTP-liknande ping) så att den rullande tiden blir
 *   rätt även på en mobil eller surfplatta vars klocka går fel.
 */
import type { CompetitionEvent, ServerMessage, Snapshot, BridgeStatus } from '@psl/server';

type Cmd = Exclude<CompetitionEvent, { t: 'impulse' }>;

class Connection {
  state = $state<Snapshot | null>(null);
  bridge = $state<BridgeStatus | null>(null);
  online = $state(false);
  error = $state<string | null>(null);
  /** Serverns Date.now() − klientens Date.now(), ms. */
  serverDeltaMs = $state(0);
  readonly role: 'operator' | 'viewer';

  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
  private bestRtt = Infinity;
  private retry = 500;

  constructor(role: 'operator' | 'viewer') {
    this.role = role;
    this.connect();
    setInterval(() => this.ping(), 5000);
  }

  private connect(): void {
    const token = new URLSearchParams(location.search).get('token');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`);
    this.ws = ws;
    ws.onopen = () => {
      this.online = true; this.retry = 500; this.bestRtt = Infinity;
      ws.send(JSON.stringify({ type: 'hello', role: this.role, ...(token ? { token } : {}) }));
      for (let i = 0; i < 5; i++) setTimeout(() => this.ping(), i * 200);
    };
    ws.onmessage = ev => this.onMessage(JSON.parse(ev.data as string) as ServerMessage);
    ws.onclose = () => {
      this.online = false; this.ws = null;
      for (const p of this.pending.values()) p.reject(new Error('Förbindelsen till servern bröts'));
      this.pending.clear();
      setTimeout(() => this.connect(), this.retry);
      this.retry = Math.min(this.retry * 2, 4000);
    };
  }

  private onMessage(m: ServerMessage): void {
    switch (m.type) {
      case 'state': this.state = m.state; break;
      case 'bridge': this.bridge = m.status; break;
      case 'ack': {
        const p = this.pending.get(m.id);
        if (!p) break;
        this.pending.delete(m.id);
        if (m.ok) p.resolve(); else p.reject(new Error(m.error ?? 'Okänt fel'));
        break;
      }
      case 'pong': {
        const now = Date.now();
        const rtt = now - m.t0;
        // Bästa provet (kortast tur och retur) ger säkrast skillnad. Glöm långsamt så att drift följs.
        this.bestRtt = Math.min(this.bestRtt * 1.05, this.bestRtt + 5);
        if (rtt <= this.bestRtt) { this.bestRtt = rtt; this.serverDeltaMs = m.serverMs - (m.t0 + rtt / 2); }
        break;
      }
    }
  }

  private ping(): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'ping', t0: Date.now() }));
  }

  /** Skicka ett kommando. Felet visas i gränssnittet och kastas vidare. */
  async send(event: Cmd): Promise<void> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) { this.error = 'Ingen förbindelse med servern'; throw new Error(this.error); }
    const id = this.nextId++;
    try {
      await new Promise<void>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ type: 'cmd', id, event }));
      });
      this.error = null;
    } catch (e) {
      this.error = (e as Error).message;
      throw e;
    }
  }

  /** Klockans aktuella tid i µs, uppskattad lokalt (för rullande tid). */
  clockNowUs(): number | null {
    const off = this.state?.clockOffsetUs;
    if (off === null || off === undefined) return null;
    return (Date.now() + this.serverDeltaMs) * 1000 + off;
  }
}

let conn: Connection | null = null;
export function connection(role: 'operator' | 'viewer'): Connection {
  conn ??= new Connection(role);
  return conn;
}
export type { Connection };
