/**
 * Servern startar och övervakar bryggan som en egen process.
 *
 * Bryggan är fortfarande en separat process (krasch i en
 * USB-drivrutin river inte servern), men operatören behöver aldrig starta den
 * själv: klockans anslutning väljs i webbläsaren och sparas i en inställningsfil.
 */
import { spawn } from 'node:child_process';
import { backoffDelay, ChildSupervisor } from './child-supervisor.js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { ChannelMap } from './events.js';

/**
 * 'manual' = ingen klocka, manuell simulering: tangenterna 1–4 i tidtagningen
 * ger impulser (Hampus 2026-12-10). Ersätter den simulerade klockan i bryggan.
 */
export type ClockProtocol = 'none' | 'manual' | 'fds-binary' | 'fds-timer';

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
  private readonly delay = backoffDelay();
  private readonly proc: ChildSupervisor;
  config: ClockConfig;

  constructor(
    private script: string,
    private settingsPath: string,
    private serverUrl: string,
    private log: (m: string) => void = console.log,
  ) {
    this.config = this.load();
    this.proc = new ChildSupervisor({ script, label: 'brygga', log, delayMs: this.delay.delayMs });
  }

  private load(): ClockConfig {
    try {
      if (existsSync(this.settingsPath)) {
        const c = { ...DEFAULT, ...(JSON.parse(readFileSync(this.settingsPath, 'utf8')) as { clock?: ClockConfig }).clock };
        // Den simulerade klockan i bryggan finns inte längre (0.22.0): blir manuell simulering.
        if ((c.protocol as string) === 'sim' || (c.protocol as string) === 'sim-alpine') return { ...c, protocol: 'manual' };
        // Bluetooth stöds inte längre (0.8.2); en sparad BLE-inställning blir "ingen klocka".
        return (['none', 'manual', 'fds-binary', 'fds-timer'] as string[]).includes(c.protocol) ? c : { ...DEFAULT };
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
      case 'none':
      case 'manual': return null;
      case 'fds-binary':
      case 'fds-timer':
        if (!c.port) return null;
        return [...base, '--protocol', c.protocol, '--port', c.port, ...(c.baud ? ['--baud', String(c.baud)] : [])];
    }
  }

  start(): void {
    const args = BridgeManager.args(this.config, this.serverUrl);
    if (!args) this.log(this.config.protocol === 'manual' ? 'Ingen klocka: manuell simulering med tangenterna 1–4 i tidtagningen.' : 'Ingen klocka vald. Välj anslutning under Klocka och skylt.');
    this.proc.start(args);
  }

  stop(): Promise<void> { return this.proc.stop(); }

  /** Spara inställningen. Bryggan startas om bara om anslutningen ändrats. */
  async apply(c: ClockConfig): Promise<void> {
    const before = this.config;
    const channels = c.channels ? checkChannels(c.channels) : before.channels;
    this.config = { ...DEFAULT, ...c, ...(channels ? { channels } : {}) };
    this.save();
    const same = before.protocol === this.config.protocol && before.port === this.config.port && before.baud === this.config.baud;
    if (same && this.proc.running) return;
    await this.stop();
    this.delay.reset();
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
