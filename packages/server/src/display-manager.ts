/**
 * Servern startar bryggan i skyltläge som en egen process (samma skript som
 * klockbryggan, med --display). Inställningen sparas i skylt.json.
 *
 * Standard är EMIT-skyltens protokoll (avläst från SSF Timing). Som reserv
 * finns en egen mall: {1} och {2} är raderna (24 tecken), \r \n \xNN är styrtecken.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { emitAllLit, emitFrame, emitOn, emitRows, parseAddresses, templateFrame } from '@psl/core';
import { rowsToLines, type DisplayRows } from './display.js';

export interface DisplayConfig {
  enabled: boolean;
  port?: string;
  baud: number;
  /** emit = EMIT-skyltens protokoll, mall = egen ramning enligt template. */
  protocol: 'emit' | 'mall';
  /** EMIT: adresser i hex, t.ex. "06" (SSF Timing skickar resultat till 06, klockan även till 07). */
  emitAddresses: string;
  /** EMIT: teckensnitt i hex efter D4. SSF Timing skickar resultat med 70. */
  emitFont: string;
  /** T.ex. "{1}\r\n{2}\r\n" eller "\x02{1}{2}\x03". */
  template: string;
  /** Ersätt ÅÄÖ med AAO om skylten saknar dem. */
  ascii: boolean;
  /** Skicka om texten så här ofta även utan ändring (ms, 0 = bara vid ändring). */
  repeatMs: number;
}

export const DEFAULT_DISPLAY: DisplayConfig = { enabled: false, baud: 4800, protocol: 'emit', emitAddresses: '06', emitFont: '70', template: '{1}\\r\\n{2}\\r\\n', ascii: false, repeatMs: 2000 };

/**
 * Vad tidtagaren valt att visa:
 * - tavling: heatet före start och resultatet efter åket (preStart väljer
 *   namn och bana eller heatnummer före start),
 * - klocka: aktuell tid som SSF Timing visar den (pauser, före tävlingen),
 * - text: två egna rader, t.ex. "PAUS 15 MIN",
 * - slackt: tom skylt.
 */
export interface DisplayMode {
  mode: 'tavling' | 'klocka' | 'text' | 'slackt';
  preStart: 'banor' | 'heat';
  text: [string, string];
  /** Klockans tid: datorns (standard) eller tidtagarklockans. */
  clock: 'dator' | 'tidtagarklocka';
}
export const DEFAULT_MODE: DisplayMode = { mode: 'tavling', preStart: 'banor', text: ['', ''], clock: 'dator' };

/** Det som ska ut på skylten. */
export type DisplayContent =
  | { kind: 'rows'; rows: DisplayRows }
  | { kind: 'clock'; text: string }
  | { kind: 'blank' }
  | { kind: 'all' };

/** SSF Timing skriver klockan med teckensnitt 6B och tre inledande mellanslag. */
export const CLOCK_FONT = 0x6b;
export const clockText = (hms: string) => `   ${hms}`;

/** Raderna som förhandsvisningen och en egen mall visar. */
export function contentRows(c: DisplayContent): DisplayRows {
  switch (c.kind) {
    case 'rows': return c.rows;
    case 'clock': return [{ left: c.text, right: '' }, { left: '', right: '' }];
    case 'blank': return [{ left: '', right: '' }, { left: '', right: '' }];
    case 'all': return [{ left: '█'.repeat(24), right: '' }, { left: '█'.repeat(24), right: '' }];
  }
}

/** Bytes till skylten, med valt protokoll. Samma bytes ritas i webbens kopia. */
export function displayBytes(c: DisplayConfig, content: DisplayContent): number[] {
  if (c.protocol === 'mall') return templateFrame(c.template, rowsToLines(contentRows(content)), c.ascii);
  const font = parseInt(c.emitFont, 16);
  return parseAddresses(c.emitAddresses).flatMap(a => {
    switch (content.kind) {
      case 'all': return emitAllLit(a);
      case 'blank': return emitOn(a);
      case 'clock': return emitFrame(a, [{ x: 0, y: 0, font: CLOCK_FONT, text: content.text }]);
      case 'rows': return emitRows(a, content.rows, Number.isFinite(font) ? font : 0x70);
    }
  });
}

export class DisplayManager {
  private child: ChildProcess | null = null;
  private stopping = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  config: DisplayConfig;
  mode: DisplayMode;
  private readonly modePath: string;

  constructor(private script: string, private settingsPath: string, private serverUrl: string, private log: (m: string) => void = console.log) {
    this.config = this.load();
    this.modePath = join(dirname(settingsPath), 'skylt-lage.json');
    this.mode = { ...DEFAULT_MODE };
    try {
      if (existsSync(this.modePath)) this.mode = { ...DEFAULT_MODE, ...(JSON.parse(readFileSync(this.modePath, 'utf8')) as Partial<DisplayMode>) };
    } catch { /* standardläget */ }
  }

  private load(): DisplayConfig {
    try {
      if (existsSync(this.settingsPath)) return { ...DEFAULT_DISPLAY, ...(JSON.parse(readFileSync(this.settingsPath, 'utf8')) as Partial<DisplayConfig>) };
    } catch (err) { this.log(`Kunde inte läsa ${this.settingsPath}: ${(err as Error).message}`); }
    return { ...DEFAULT_DISPLAY };
  }

  static args(c: DisplayConfig, serverUrl: string): string[] | null {
    if (!c.enabled || !c.port) return null;
    return ['--server', serverUrl, '--display', '--port', c.port, '--baud', String(c.baud), '--repeat', String(c.repeatMs)];
  }

  start(): void {
    this.stopping = false;
    const args = DisplayManager.args(this.config, this.serverUrl);
    if (!args) return;
    const child = spawn(process.execPath, ['--no-warnings', this.script, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    const pipe = (d: Buffer) => { for (const l of String(d).split(/\r?\n/)) if (l) this.log(`[skylt] ${l}`); };
    child.stdout?.on('data', pipe);
    child.stderr?.on('data', pipe);
    child.on('exit', code => {
      if (this.child === child) this.child = null;
      if (this.stopping) return;
      this.log(`[skylt] avslutades (kod ${code}), startar om om 5 s`);
      this.restartTimer = setTimeout(() => this.start(), 5000);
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

  /** Byt visningsläge utan att starta om bryggan. */
  setMode(m: DisplayMode): void {
    const t = Array.isArray(m.text) ? m.text : ['', ''];
    this.mode = {
      mode: (['tavling', 'klocka', 'text', 'slackt'] as const).includes(m.mode) ? m.mode : 'tavling',
      preStart: m.preStart === 'heat' ? 'heat' : 'banor',
      text: [String(t[0] ?? '').slice(0, 24), String(t[1] ?? '').slice(0, 24)],
      clock: m.clock === 'tidtagarklocka' ? 'tidtagarklocka' : 'dator',
    };
    try { writeFileSync(this.modePath, JSON.stringify(this.mode, null, 2)); }
    catch (err) { this.log(`Kunde inte spara skyltens läge: ${(err as Error).message}`); }
  }

  async apply(c: DisplayConfig): Promise<void> {
    this.config = { ...DEFAULT_DISPLAY, ...c };
    writeFileSync(this.settingsPath, JSON.stringify(this.config, null, 2));
    await this.stop();
    this.start();
  }
}
