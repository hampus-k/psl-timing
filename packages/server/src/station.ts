/**
 * Tidtagarstationen: körs på tidtagardatorn när tävlingsservern ligger i molnet.
 *
 *   tidtagardator                                   molnet (Azure)
 *   ┌─────────────────────────────────────────┐      ┌──────────────┐
 *   │ klockbrygga ─┐                          │ wss  │              │
 *   │ (TBox, USB)  ├─ ws://127.0.0.1 ─ station ├─────►│  PSL-server  │
 *   │ skyltbrygga ─┘   (lokal relä)            │ ut-  │              │
 *   │ (EMIT, RS485)                            │ gående│              │
 *   └─────────────────────────────────────────┘      └──────────────┘
 *
 * - Bryggorna är exakt samma program som i lokalt läge; de ansluter till ett
 *   litet lokalt relä i stationen i stället för till servern.
 * - Stationen ansluter utgående (inga öppna portar på tidtagardatorn) med
 *   tävlingens stationsnyckel.
 * - Varje klocktid läggs i en utkorg på disk (station-utkorg.json) innan
 *   bryggan får kvittens. Den skickas till molnet och tas bort först när
 *   molnet kvitterat att den ligger på disk där. Vid nätavbrott eller omstart
 *   skickas allt okvitterat när förbindelsen är tillbaka; servern tar bort
 *   dubbletter. Tiderna kommer från TBoxens klocka, så inget blir fel av att
 *   de kommer sent.
 * - Stationen mäter skillnaden mellan sin klocka och serverns (som webbens
 *   tidssynk) och räknar om mottagningstiden till serverns klocka. Då blir
 *   den rullande tiden rätt även om tidtagardatorns klocka går fel.
 */
import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import WebSocket, { WebSocketServer } from 'ws';
import { BridgeManager, type ClockConfig } from './bridge-manager.js';
import { DisplayManager, type DisplayConfig } from './display-manager.js';
import type { ClockTime } from './events.js';
import type { BridgeStatus } from './protocol.js';
import type { StationRequest } from './station-hub.js';
import { ClockLog } from './clock-log.js';

export interface StationOptions {
  /** Molnserverns adress, t.ex. https://psl.sundsvallsslalomklubb.se */
  cloudUrl: string;
  key: string;
  dataDir: string;
  /** Bryggans skript (bridge.mjs); null = inga bryggor (test). */
  bridgeScript: string | null;
  version: string;
  log?: (m: string) => void;
  /** Lokal port för reläet; 0 = valfri ledig. */
  localPort?: number;
}

/** wss://värd/ws från https://värd (eller ws:// från http://). */
export function cloudWsUrl(u: string): string {
  const url = new URL(/^[a-z]+:\/\//i.test(u) ? u : `https://${u}`);
  url.protocol = url.protocol === 'http:' || url.protocol === 'ws:' ? 'ws:' : 'wss:';
  url.pathname = '/ws'; url.search = ''; url.hash = '';
  return url.toString();
}

interface OutItem { id: number; time: ClockTime }

export class Station {
  private log: (m: string) => void;
  private http: Server;
  private local: WebSocketServer;
  private up: WebSocket | null = null;
  private upReady = false;
  private stopped = false;
  private retryMs = 1000;
  private outbox: OutItem[] = [];
  private nextId = 1;
  private readonly outboxPath: string;
  private readonly clockLog: ClockLog;
  private bridgeStatus: BridgeStatus | null = null;
  private lastDisplay: string | null = null;
  /** Serverns klocka − stationens klocka, ms (null tills första pong). */
  private deltaMs: number | null = null;
  private bestRtt = Infinity;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private inFlight = new Set<number>();
  bridge: BridgeManager | null = null;
  display: DisplayManager | null = null;
  /** Senaste besked från molnet om varför stationen inte släpptes in. */
  rejected: string | null = null;
  port = 0;

  constructor(private opt: StationOptions) {
    this.log = opt.log ?? console.log;
    this.outboxPath = join(opt.dataDir, 'station-utkorg.json');
    this.clockLog = new ClockLog(join(opt.dataDir, 'klocklogg'));
    try {
      if (existsSync(this.outboxPath)) {
        this.outbox = (JSON.parse(readFileSync(this.outboxPath, 'utf8')) as { items: OutItem[] }).items ?? [];
        this.nextId = Math.max(0, ...this.outbox.map(i => i.id)) + 1;
        if (this.outbox.length) this.log(`${this.outbox.length} tider i utkorgen från förra körningen skickas när molnet svarar.`);
      }
    } catch (err) { this.log(`Kunde inte läsa utkorgen: ${(err as Error).message}`); }
    this.http = createServer((_, res) => { res.writeHead(404).end(); });
    this.local = new WebSocketServer({ server: this.http, path: '/ws' });
    this.local.on('connection', ws => this.onLocal(ws));
  }

  get pending(): number { return this.outbox.length; }
  get skewMs(): number | null { return this.deltaMs === null ? null : -this.deltaMs; }

  async start(): Promise<void> {
    // Fast lokal port (8080 från startskriptet) så att en fristående klocksimulator
    // hittar stationen; är porten upptagen tas en ledig.
    await new Promise<void>((res, rej) => {
      const listen = (port: number) => this.http.listen(port, '127.0.0.1', () => res());
      this.http.once('error', (e: NodeJS.ErrnoException) => {
        if (e.code === 'EADDRINUSE' && this.opt.localPort) { this.log(`Port ${this.opt.localPort} är upptagen; klocksimulatorn hittar inte stationen.`); listen(0); }
        else rej(e);
      });
      listen(this.opt.localPort ?? 0);
    });
    this.port = (this.http.address() as { port: number }).port;
    const localUrl = `ws://127.0.0.1:${this.port}/ws`;
    if (this.opt.bridgeScript) {
      this.bridge = new BridgeManager(this.opt.bridgeScript, join(this.opt.dataDir, 'installningar.json'), localUrl, m => this.log(m));
      this.display = new DisplayManager(this.opt.bridgeScript, join(this.opt.dataDir, 'skylt.json'), localUrl, m => this.log(m));
      this.bridge.start();
      this.display.start();
    }
    this.connect();
    this.pingTimer = setInterval(() => this.ping(), 5000);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.up?.close();
    await this.bridge?.stop();
    await this.display?.stop();
    for (const c of this.local.clients) c.terminate();
    this.local.close();
    await new Promise<void>(r => this.http.close(() => r()));
  }

  // ---- lokalt: bryggorna -------------------------------------------------

  private onLocal(ws: WebSocket): void {
    if (this.lastDisplay) ws.send(this.lastDisplay);
    ws.on('message', raw => {
      let m: { type: string; id?: number; role?: string; time?: ClockTime; status?: BridgeStatus; t0?: number };
      try { m = JSON.parse(String(raw)); } catch { return; }
      switch (m.type) {
        case 'hello':
          ws.send(JSON.stringify({ type: 'access', role: m.role === 'bridge' ? 'bridge' : 'viewer', local: true }));
          break;
        case 'ping':
          ws.send(JSON.stringify({ type: 'pong', t0: m.t0, serverMs: Date.now() }));
          break;
        case 'time': {
          if (!m.time || m.id === undefined) break;
          // Klockloggen på tidtagardatorn, även om förbindelsen till molnet är nere.
          this.clockLog.write(m.time, 'skickad till molnet');
          const item = { id: this.nextId++, time: m.time };
          this.outbox.push(item);
          this.saveOutbox();
          // Kvittens till bryggan: tiden ligger på disk här.
          ws.send(JSON.stringify({ type: 'ack', id: m.id, ok: true }));
          this.sendItem(item);
          this.reportConfig();
          break;
        }
        case 'bridge-status':
          if (!m.status) break;
          this.bridgeStatus = m.status;
          this.upSend({ type: 'bridge-status', status: m.status });
          break;
      }
    });
  }

  private saveOutbox(): void {
    try {
      const tmp = `${this.outboxPath}.tmp`;
      writeFileSync(tmp, JSON.stringify({ items: this.outbox }));
      renameSync(tmp, this.outboxPath);
    } catch (err) { this.log(`KRITISKT: kunde inte spara utkorgen: ${(err as Error).message}`); }
  }

  // ---- uppåt: molnet -----------------------------------------------------

  private connect(): void {
    if (this.stopped) return;
    const url = cloudWsUrl(this.opt.cloudUrl);
    const ws = new WebSocket(url, { handshakeTimeout: 15_000 });
    this.up = ws; this.upReady = false; this.inFlight.clear();
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'hello', role: 'station', key: this.opt.key, version: this.opt.version }));
    });
    ws.on('message', raw => this.onUp(String(raw)));
    ws.on('close', (code, reason) => {
      if (this.up === ws) { this.up = null; this.upReady = false; }
      if (this.stopped) return;
      const why = String(reason) || (code === 1006 ? 'förbindelsen bröts' : `kod ${code}`);
      const wait = code === 4401 ? 10_000 : this.retryMs;
      this.log(`Ingen förbindelse med ${url} (${why}). Försöker igen om ${Math.round(wait / 1000)} s. ${this.outbox.length ? `${this.outbox.length} tider väntar i utkorgen.` : ''}`);
      setTimeout(() => this.connect(), wait);
      this.retryMs = Math.min(this.retryMs * 2, 10_000);
    });
    ws.on('error', () => { /* close följer */ });
  }

  private onUp(raw: string): void {
    let m: { type: string; [k: string]: unknown };
    try { m = JSON.parse(raw); } catch { return; }
    switch (m.type) {
      case 'access':
        if (m.role !== 'station') { this.rejected = String(m.error ?? 'Nekad'); this.log(`Molnet släppte inte in stationen: ${this.rejected}`); return; }
        this.rejected = null; this.upReady = true; this.retryMs = 1000; this.bestRtt = Infinity;
        this.log(`Ansluten till ${this.opt.cloudUrl}.`);
        for (let i = 0; i < 5; i++) setTimeout(() => this.ping(), i * 200);
        if (this.bridgeStatus) this.upSend({ type: 'bridge-status', status: this.bridgeStatus });
        this.reportConfig();
        // Skicka utkorgen när klockskillnaden är uppmätt (eller efter 2 s).
        setTimeout(() => this.flush(), 2000);
        break;
      case 'pong': {
        const now = Date.now(); const t0 = Number(m.t0); const rtt = now - t0;
        this.bestRtt = Math.min(this.bestRtt * 1.05, this.bestRtt + 5);
        if (rtt <= this.bestRtt) {
          this.bestRtt = rtt;
          const first = this.deltaMs === null;
          this.deltaMs = Number(m.serverMs) - (t0 + rtt / 2);
          if (first) this.flush();
        }
        break;
      }
      case 'ack': {
        const id = Number(m.id);
        const i = this.outbox.findIndex(x => x.id === id);
        if (i < 0) break;
        if (!m.ok) this.log(`Molnet avvisade en tid: ${String(m.error)}`);
        this.outbox.splice(i, 1);
        this.inFlight.delete(id);
        this.saveOutbox();
        if (!this.outbox.length) this.reportConfig();
        break;
      }
      case 'display':
        this.lastDisplay = raw;
        for (const c of this.local.clients) if (c.readyState === WebSocket.OPEN) c.send(raw);
        break;
      case 'station-rpc':
        void this.rpc(m as unknown as StationRequest);
        break;
    }
  }

  private async rpc(r: StationRequest): Promise<void> {
    try {
      if (r.op === 'list-ports') {
        if (!this.bridge) throw new Error('Stationen styr inga bryggor');
        const ports = await this.bridge.listPorts();
        this.upSend({ type: 'station-reply', id: r.id, ok: true, ports });
        return;
      }
      if (r.op === 'clock-config') {
        if (!this.bridge) throw new Error('Stationen styr inga bryggor');
        await this.bridge.apply(r.config as ClockConfig);
      } else if (r.op === 'display-config') {
        if (!this.display) throw new Error('Stationen styr ingen skylt');
        await this.display.apply(r.config as DisplayConfig);
      }
      // Inställningen först, sedan svaret: servern läser den nya inställningen när svaret kommit.
      this.reportConfig();
      this.upSend({ type: 'station-reply', id: r.id, ok: true });
    } catch (err) {
      this.upSend({ type: 'station-reply', id: r.id, ok: false, error: (err as Error).message });
    }
  }

  private reportConfig(): void {
    this.upSend({
      type: 'station-config',
      clock: this.bridge?.config ?? null,
      display: this.display?.config ?? null,
      host: hostname(),
      version: this.opt.version,
      ...(this.skewMs !== null ? { skewMs: Math.round(this.skewMs) } : {}),
      pending: this.outbox.length,
    });
  }

  private flush(): void {
    for (const item of this.outbox) this.sendItem(item);
  }

  private sendItem(item: OutItem): void {
    if (!this.upReady || this.inFlight.has(item.id)) return;
    // Mottagningstiden räknas om till serverns klocka (se ovan).
    const time = this.deltaMs === null ? item.time : { ...item.time, receivedAtMs: Math.round(item.time.receivedAtMs + this.deltaMs) };
    if (this.upSend({ type: 'time', id: item.id, time })) this.inFlight.add(item.id);
  }

  private ping(): void { this.upSend({ type: 'ping', t0: Date.now() }); }

  private upSend(m: unknown): boolean {
    const ws = this.up;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    // Allt utom hello väntar tills molnet släppt in stationen.
    if (!this.upReady && (m as { type: string }).type !== 'hello') return false;
    ws.send(JSON.stringify(m));
    return true;
  }
}
