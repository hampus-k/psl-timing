/**
 * Servern startar och övervakar bryggan som en egen process.
 *
 * Bryggan är fortfarande en separat process (krasch i en
 * USB-drivrutin river inte servern), men operatören behöver aldrig starta den
 * själv: klockans anslutning väljs i webbläsaren och sparas i en inställningsfil.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { ChannelMap } from './events.js';

export type ClockProtocol = 'none' | 'fds-binary' | 'fds-timer' | 'sim' | 'sim-alpine';

export interface ClockConfig {
  protocol: ClockProtocol;
  /** Serieport, t.ex. COM3. */
  port?: string;
  baud?: number;
  /**
   * Klockans kanaler: start (valfri), mål röd och blå. Gäller nya tävlingar,
   * och den öppna tävlingen när de sparas.
   */
  channels?: ChannelMap;
}

/** Standard (Hampus 2026-12-04): ingen startkanal, röd 1, blå 4. */
export const DEFAULT_CHANNELS: ChannelMap = { red: 1, blue: 4 };

/** Kontrollera kanalerna; kanal 0 eller tomt för start betyder ingen startkanal. */
export function checkChannels(c: ChannelMap): ChannelMap {
  const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 99;
  if (!ok(c.red) || !ok(c.blue)) throw new Error('Mål röd och blå bana ska vara kanal 1–99');
  if (c.red === c.blue) throw new Error('Röd och blå bana kan inte ha samma kanal');
  const start = c.start && ok(c.start) ? c.start : undefined;
  if (start !== undefined && (start === c.red || start === c.blue)) throw new Error('Startkanalen kan inte vara samma som en målkanal');
  return { ...(start !== undefined ? { start } : {}), red: c.red, blue: c.blue };
}

export interface PortInfo { path: string; label: string }

const DEFAULT: ClockConfig = { protocol: 'none' };

export class BridgeManager {
  private child: ChildProcess | null = null;
  private stopping = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private backoff = 1000;
  config: ClockConfig;

  constructor(
    private script: string,
    private settingsPath: string,
    private serverUrl: string,
    private log: (m: string) => void = console.log,
  ) {
    this.config = this.load();
  }

  private load(): ClockConfig {
    try {
      if (existsSync(this.settingsPath)) {
        const c = { ...DEFAULT, ...(JSON.parse(readFileSync(this.settingsPath, 'utf8')) as { clock?: ClockConfig }).clock };
        // Bluetooth stöds inte längre (0.8.2); en sparad BLE-inställning blir "ingen klocka".
        return (['none', 'fds-binary', 'fds-timer', 'sim', 'sim-alpine'] as string[]).includes(c.protocol) ? c : { ...DEFAULT };
      }
    } catch (err) { this.log(`Kunde inte läsa ${this.settingsPath}: ${(err as Error).message}`); }
    return { ...DEFAULT };
  }

  private save(): void {
    writeFileSync(this.settingsPath, JSON.stringify({ clock: this.config }, null, 2));
  }

  static args(c: ClockConfig, serverUrl: string): string[] | null {
    const base = ['--server', serverUrl];
    switch (c.protocol) {
      case 'none': return null;
      case 'sim': return [...base, '--protocol', 'sim'];
      case 'sim-alpine': return [...base, '--protocol', 'sim-alpine'];
      case 'fds-binary':
      case 'fds-timer':
        if (!c.port) return null;
        return [...base, '--protocol', c.protocol, '--port', c.port, ...(c.baud ? ['--baud', String(c.baud)] : [])];
    }
  }

  start(): void {
    this.stopping = false;
    const args = BridgeManager.args(this.config, this.serverUrl);
    if (!args) { this.log('Ingen klocka vald. Välj anslutning under Klocka och skylt.'); return; }
    const child = spawn(process.execPath, ['--no-warnings', this.script, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    const pipe = (d: Buffer) => { for (const l of String(d).split(/\r?\n/)) if (l) this.log(`[brygga] ${l}`); };
    child.stdout?.on('data', pipe);
    child.stderr?.on('data', pipe);
    const started = Date.now();
    child.on('exit', code => {
      if (this.child === child) this.child = null;
      if (this.stopping) return;
      if (Date.now() - started > 30_000) this.backoff = 1000;
      this.log(`[brygga] avslutades (kod ${code}), startar om om ${this.backoff / 1000} s`);
      this.restartTimer = setTimeout(() => this.start(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    const c = this.child;
    if (!c) return;
    await new Promise<void>(res => { c.once('exit', () => res()); c.kill(); setTimeout(res, 3000); });
    this.child = null;
  }

  /** Spara inställningen. Bryggan startas om bara om anslutningen ändrats. */
  async apply(c: ClockConfig): Promise<void> {
    const before = this.config;
    const channels = c.channels ? checkChannels(c.channels) : before.channels;
    this.config = { ...DEFAULT, ...c, ...(channels ? { channels } : {}) };
    this.save();
    const same = before.protocol === this.config.protocol && before.port === this.config.port && before.baud === this.config.baud;
    if (same && this.child) return;
    await this.stop();
    this.backoff = 1000;
    this.start();
  }

  /** Lista serieportar genom att fråga bryggan (servern beror inte på serialport). */
  listPorts(): Promise<PortInfo[]> {
    return new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ['--no-warnings', this.script, '--list', '--json'], { windowsHide: true });
      let out = '';
      p.stdout.on('data', d => (out += String(d)));
      p.on('error', reject);
      p.on('exit', code => {
        try { resolve(JSON.parse(out) as PortInfo[]); }
        catch { reject(new Error(`Kunde inte lista portar (kod ${code})`)); }
      });
    });
  }
}
