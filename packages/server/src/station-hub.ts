/**
 * Molnläge: servern i molnet och tidtagarstationen på tidtagardatorn.
 *
 * Stationen (se station.ts) ansluter utgående över WebSocket (wss://) med
 * tävlingens stationsnyckel. Den kör klockbryggan och skyltbryggan lokalt
 * och skickar klocktider hit. Härifrån styrs dess utrustning precis som när
 * servern själv startar bryggorna: klockans och skyltens inställningar och
 * portlistan går som förfrågningar till stationen.
 *
 * StationHub ger servern samma gränssnitt som BridgeManager och
 * DisplayManager (ClockControl och DisplayControl), så server.ts behöver inte
 * veta om utrustningen sitter på samma dator eller på en station.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WebSocket } from 'ws';
import type { ClockConfig, PortInfo } from './bridge-manager.js';
import { sanitizeMode, type DisplayConfig, type DisplayMode } from './display-manager.js';

/** Det servern behöver av klockans styrning (BridgeManager lokalt, stationen i molnet). */
export interface ClockControl {
  /** null = ingen utrustning att styra just nu (t.ex. stationen inte ansluten). */
  readonly config: ClockConfig | null;
  apply(c: ClockConfig): Promise<void>;
  listPorts(): Promise<PortInfo[]>;
}

/** Det servern behöver av skyltens styrning. */
export interface DisplayControl {
  readonly config: DisplayConfig | null;
  readonly mode: DisplayMode;
  apply(c: DisplayConfig): Promise<void>;
  setMode(m: DisplayMode): void;
}

/** Stationens läge som de inloggade ser. */
export interface StationStatus {
  connected: boolean;
  /** Datorns namn och programversion, från stationen. */
  host?: string;
  version?: string;
  sinceMs?: number;
  /** Tidtagarstationens klocka minus serverns, ms (uppmätt av stationen). */
  skewMs?: number;
  /** Okvitterade tider i stationens utkorg. */
  pending?: number;
}

/** Stationen → servern. */
export type StationMessage =
  | { type: 'station-config'; clock: ClockConfig | null; display: DisplayConfig | null; host?: string; version?: string; skewMs?: number; pending?: number }
  | { type: 'station-reply'; id: number; ok: boolean; error?: string; ports?: PortInfo[] };

/** Servern → stationen. */
export type StationRequest =
  | { type: 'station-rpc'; id: number; op: 'clock-config'; config: ClockConfig }
  | { type: 'station-rpc'; id: number; op: 'display-config'; config: DisplayConfig }
  | { type: 'station-rpc'; id: number; op: 'list-ports' };

type Reply = Extract<StationMessage, { type: 'station-reply' }>;
type RpcBody = { op: 'clock-config'; config: ClockConfig } | { op: 'display-config'; config: DisplayConfig } | { op: 'list-ports' };

const NOT_CONNECTED = 'Tidtagarstationen är inte ansluten. Starta "Starta tidtagarstation" på tidtagardatorn.';

export class StationHub {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private waiting = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private listeners = new Set<() => void>();
  private clockCfg: ClockConfig | null = null;
  /**
   * Manuell simulering utan tidtagarstation (Hampus 2026-12-10: gick inte att
   * välja på webben). Impulserna kommer från webbläsaren, så ingen station behövs.
   * En station som ansluter tar över med sin egen klocka.
   */
  private cloudSim = false;
  private displayCfg: DisplayConfig | null = null;
  private displayMode: DisplayMode = sanitizeMode(null);
  private readonly modePath: string | null;
  status: StationStatus = { connected: false };

  constructor(dataDir: string | null, private log: (m: string) => void = console.log, private timeoutMs = 15_000) {
    this.makeControls();
    this.modePath = dataDir ? join(dataDir, 'skylt-lage.json') : null;
    try {
      if (this.modePath && existsSync(this.modePath)) this.displayMode = sanitizeMode(JSON.parse(readFileSync(this.modePath, 'utf8')) as Partial<DisplayMode>);
    } catch { /* standardläget */ }
  }

  get connected(): boolean { return this.ws !== null; }

  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private changed(): void { for (const l of this.listeners) l(); }

  /** En station har anslutit med rätt nyckel. En tidigare station kopplas bort. */
  attach(ws: WebSocket): void {
    if (this.ws && this.ws !== ws) {
      this.log('En ny tidtagarstation anslöt; den tidigare kopplas bort.');
      this.ws.close(4000, 'Ersatt av en annan tidtagarstation');
    }
    this.ws = ws;
    this.cloudSim = false;
    this.status = { connected: true, sinceMs: Date.now() };
    this.changed();
  }

  /** Förbindelsen stängd (eller nyckeln gäller inte längre). */
  detach(ws: WebSocket): void {
    if (this.ws !== ws) return;
    this.ws = null;
    this.clockCfg = null;
    this.displayCfg = null;
    for (const [, w] of this.waiting) { clearTimeout(w.timer); w.reject(new Error('Tidtagarstationen kopplades från')); }
    this.waiting.clear();
    this.status = { connected: false };
    this.changed();
  }

  /** Koppla bort stationen, t.ex. när en annan tävling öppnas. */
  kick(reason: string): void {
    const ws = this.ws;
    if (!ws) return;
    ws.close(4401, reason.slice(0, 120));
    this.detach(ws);
  }

  /** Meddelanden som bara stationen skickar. */
  handle(m: StationMessage): void {
    if (m.type === 'station-config') {
      this.clockCfg = m.clock;
      this.displayCfg = m.display;
      this.status = {
        ...this.status,
        ...(m.host ? { host: m.host } : {}), ...(m.version ? { version: m.version } : {}),
        ...(m.skewMs !== undefined ? { skewMs: m.skewMs } : {}), ...(m.pending !== undefined ? { pending: m.pending } : {}),
      };
      this.changed();
    } else if (m.type === 'station-reply') {
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      clearTimeout(w.timer);
      w.resolve(m);
    }
  }

  private rpc(body: RpcBody): Promise<Reply> {
    const ws = this.ws;
    if (!ws) return Promise.reject(new Error(NOT_CONNECTED));
    const id = this.nextId++;
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('Tidtagarstationen svarar inte')); }, this.timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ type: 'station-rpc', id, ...body } satisfies StationRequest));
    }).then(r => { if (!r.ok) throw new Error(r.error ?? 'Tidtagarstationen kunde inte'); return r; });
  }

  clock!: ClockControl;
  display!: DisplayControl;

  private makeControls(): void {
    const hub = this;
    this.clock = {
      get config() { return hub.ws ? hub.clockCfg : hub.cloudSim ? { protocol: 'manual' as const } : null; },
      apply: async c => {
        if (!hub.ws && (c.protocol === 'manual' || c.protocol === 'none')) { hub.cloudSim = c.protocol === 'manual'; hub.changed(); return; }
        await hub.rpc({ op: 'clock-config', config: c });
      },
      listPorts: async () => (await hub.rpc({ op: 'list-ports' })).ports ?? [],
    };
    this.display = {
      get config() { return hub.displayCfg; },
      get mode() { return hub.displayMode; },
      apply: async c => { await hub.rpc({ op: 'display-config', config: c }); },
      setMode: m => hub.setMode(m),
    };
  }

  private setMode(m: DisplayMode): void {
    this.displayMode = sanitizeMode(m);
    try { if (this.modePath) writeFileSync(this.modePath, JSON.stringify(this.displayMode, null, 2)); }
    catch (err) { this.log(`Kunde inte spara skyltens läge: ${(err as Error).message}`); }
  }
}
