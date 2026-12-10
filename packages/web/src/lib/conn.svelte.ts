/**
 * Anslutning till servern. Ett enda reaktivt objekt som vyerna läser.
 *
 * - Hela läget kommer som 'state' efter varje ändring.
 * - Kommandon kvitteras först när händelsen ligger på disk.
 * - Tidssynk mot servern (NTP-liknande ping) så att den rullande tiden blir
 *   rätt även på en mobil eller surfplatta vars klocka går fel.
 */
import type { CompetitionEvent, ServerMessage, Snapshot, BridgeStatus, ClockConfig, PortInfo, LibraryAction, LibraryView, DisplayConfig, DisplayMode, Session, StationStatus } from '@psl/server';

type Cmd = Exclude<CompetitionEvent, { t: 'impulse' }>;

class Connection {
  state = $state<Snapshot | null>(null);
  bridge = $state<BridgeStatus | null>(null);
  /** Klockans anslutning som servern startar bryggan med (null = servern styr inte bryggan). */
  clock = $state<ClockConfig | null>(null);
  /** Tävlingslistan (null om servern inte har någon). */
  library = $state<LibraryView | null>(null);
  /** Skyltens två rader just nu, och om det är en testtext. */
  display = $state<{ lines: [string, string]; bytes: number[]; protocol: 'emit' | 'mall'; test: boolean; motionUntilMs?: number } | null>(null);
  displayConfig = $state<DisplayConfig | null>(null);
  displayMode = $state<DisplayMode | null>(null);
  private portWaiters = new Map<number, (r: { ports: PortInfo[]; error?: string }) => void>();
  online = $state(false);
  error = $state<string | null>(null);
  /** Serverns Date.now() − klientens Date.now(), ms. */
  serverDeltaMs = $state(0);
  /** Rollen klienten bad om; servern avgör (se role). */
  readonly requested: 'operator' | 'viewer';
  /** Rollen servern gav. Bara den egna datorn kan vara operatör. */
  role = $state<'operator' | 'viewer'>('viewer');
  /** Samma dator som servern? null tills servern svarat. */
  local = $state<boolean | null>(null);
  /** Molnläge (inloggning krävs för att ändra)? null tills servern svarat. */
  cloud = $state<boolean | null>(null);
  /** Inloggad tidtagare i molnläge. */
  user = $state<Session | null>(null);
  /** Molnläge: tidtagarstationen (klocka och skylt på tidtagardatorn). */
  station = $state<StationStatus | null>(null);

  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
  private bestRtt = Infinity;
  private retry = 500;

  constructor(role: 'operator' | 'viewer') {
    this.requested = role;
    this.connect();
    setInterval(() => this.ping(), 5000);
  }

  private connect(): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.online = true; this.retry = 500; this.bestRtt = Infinity;
      ws.send(JSON.stringify({ type: 'hello', role: this.requested }));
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
      case 'state': {
        // Oförändrade alpina inställningar skickas inte; behåll de vi har.
        if (m.sameSetup && m.state.alpine && this.state?.alpine) m.state.alpine.setup = this.state.alpine.setup;
        this.state = m.state;
        break;
      }
      case 'bridge': this.bridge = m.status; break;
      case 'clock-config': this.clock = m.config; break;
      case 'library': this.library = m.view; break;
      case 'display': this.display = { lines: m.lines, bytes: m.bytes ?? [], protocol: m.protocol ?? 'mall', test: m.test, ...(m.motionUntilMs ? { motionUntilMs: m.motionUntilMs } : {}) }; break;
      case 'display-config': this.displayConfig = m.config; break;
      case 'display-mode': this.displayMode = m.mode; break;
      case 'access':
        this.role = m.role === 'operator' ? 'operator' : 'viewer'; this.local = m.local;
        this.cloud = m.cloud ?? false; this.user = m.user ?? null;
        for (const w of this.accessWaiters.splice(0)) w();
        break;
      case 'station': this.station = m.status; break;
      case 'ports': {
        const w = this.portWaiters.get(m.id);
        this.portWaiters.delete(m.id);
        w?.({ ports: m.ports, ...(m.error ? { error: m.error } : {}) });
        break;
      }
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
  send(event: Cmd): Promise<void> {
    return this.request(id => ({ type: 'cmd', id, event }));
  }

  /** Skapa, öppna, stänga eller avsluta en tävling. */
  libraryAction(action: LibraryAction): Promise<void> {
    return this.request(id => ({ type: 'library', id, action }));
  }

  setDisplay(config: DisplayConfig): Promise<void> {
    return this.request(id => ({ type: 'display-config', id, config }));
  }

  setDisplayMode(mode: DisplayMode): Promise<void> {
    return this.request(id => ({ type: 'display-mode', id, mode }));
  }
  /** Motionera skylten i så många minuter; null stoppar. */
  displayMotion(minutes: number | null): Promise<void> {
    return this.request(id => ({ type: 'display-motion', id, minutes }));
  }
  displayTest(lines: [string, string] | null, pattern?: 'alla'): Promise<void> {
    return this.request(id => ({ type: 'display-test', id, lines, ...(pattern ? { pattern } : {}) }));
  }

  /** Manuell klocksimulering är vald: tangenterna 1–4 i tidtagningen ger impulser. */
  get simulating(): boolean { return this.role === 'operator' && this.clock?.protocol === 'manual'; }

  /**
   * En simulerad impuls på kanalen, stämplad med datorns lokala tid som en TBox
   * (µs sedan 2001-01-01, ingen tidszon).
   */
  simImpulse(channel: number): Promise<void> {
    const d = new Date();
    const stampUs = (d.getTime() - d.getTimezoneOffset() * 60_000 - Date.UTC(2001, 0, 1)) * 1000;
    return this.request(id => ({ type: 'sim-impulse', id, channel, stampUs }));
  }

  /** Välj klockans anslutning; servern startar om bryggan. */
  setClock(config: ClockConfig): Promise<void> {
    return this.request(id => ({ type: 'clock-config', id, config }));
  }

  async listPorts(): Promise<{ ports: PortInfo[]; error?: string }> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return { ports: [], error: 'Ingen förbindelse med servern' };
    const id = this.nextId++;
    return new Promise(res => {
      this.portWaiters.set(id, res);
      ws.send(JSON.stringify({ type: 'list-ports', id }));
      setTimeout(() => { if (this.portWaiters.delete(id)) res({ ports: [], error: 'Inget svar från servern' }); }, 8000);
    });
  }

  private async request(make: (id: number) => unknown): Promise<void> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) { this.error = 'Ingen förbindelse med servern'; throw new Error(this.error); }
    const id = this.nextId++;
    try {
      await new Promise<void>((resolve, reject) => {
        // Svarar inte servern låses inte sidan (knapparna väntar annars för evigt).
        const timer = setTimeout(() => { if (this.pending.delete(id)) reject(new Error('Servern svarade inte. Kontrollera det svarta fönstret och ladda om sidan (F5).')); }, 20_000);
        this.pending.set(id, { resolve: () => { clearTimeout(timer); resolve(); }, reject: e => { clearTimeout(timer); reject(e); } });
        ws.send(JSON.stringify(make(id)));
      });
      this.error = null;
    } catch (e) {
      this.error = (e as Error).message;
      throw e;
    }
  }

  /** Ny förbindelse, t.ex. efter inloggning (kakan följer med). */
  private accessWaiters: (() => void)[] = [];
  /** Ny förbindelse; löses när servern sagt vilken roll klienten fått (högst 5 s). */
  reconnect(): Promise<void> {
    const done = new Promise<void>(r => { this.accessWaiters.push(r); setTimeout(r, 5000); });
    this.retry = 50; this.ws?.close();
    return done;
  }

  /** Molnläge: logga in. Kastar med serverns felmeddelande. */
  async login(name: string, password: string): Promise<void> {
    const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password }) });
    const b = await r.json().catch(() => ({})) as { error?: string };
    if (!r.ok) throw new Error(b.error ?? `Fel ${r.status}`);
    await this.reconnect();
  }

  async logout(): Promise<void> {
    await fetch('/api/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    this.user = null; this.role = 'viewer';
    await this.reconnect();
  }

  /** Molnläge: anrop till servern med inloggningen. */
  async api<T>(path: string, body?: unknown): Promise<T> {
    const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const b = await r.json().catch(() => ({})) as T & { error?: string };
    if (!r.ok) throw new Error(b.error ?? `Fel ${r.status}`);
    return b;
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
