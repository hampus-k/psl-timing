/**
 * Servern startar bryggan i skyltläge som en egen process (samma skript som
 * klockbryggan, med --display). Inställningen sparas i skylt.json.
 *
 * Standard är EMIT-skyltens protokoll (avläst från SSF Timing). Som reserv
 * finns en egen mall: {1} och {2} är raderna (24 tecken), \r \n \xNN är styrtecken.
 */
import { ChildSupervisor } from './child-supervisor.js';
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
 * Vad tidtagaren valt att visa (Hampus 2026-12-10, inspirerat av SSF Timings resultattavla):
 * - tavling: PSL heatet före start och resultatet efter åket; alpint enligt
 *   layout.alpineRows (på start, i banan med rullande tid, senast i mål, ledaren),
 * - resultat: bläddrar resultat (alpint: klassernas resultat två rader per sida;
 *   PSL: de senaste åken),
 * - klocka: aktuell tid som SSF Timing visar den (pauser, före tävlingen),
 * - text: två egna rader, t.ex. "PAUS 15 MIN",
 * - slackt: tom skylt.
 */
export interface DisplayMode {
  mode: 'tavling' | 'resultat' | 'klocka' | 'text' | 'slackt';
  preStart: 'banor' | 'heat';
  text: [string, string];
  /** Klockans tid: datorns (standard) eller tidtagarklockans. */
  clock: 'dator' | 'tidtagarklocka';
  /** Hur texten byggs. */
  layout: DisplayLayout;
}

/** Vad en rad visar i alpint tävlingsläge. */
export type AlpineRowKind = 'start' | 'banan' | 'mal' | 'ledare' | 'tom';

export interface DisplayLayout {
  /** Namnets form på skylten. */
  name: 'efternamn' | 'efternamn-f' | 'f-efternamn' | 'efternamn-fornamn' | 'fornamn-e';
  /** Före namnet: plats (efter åk), startnummer eller inget. */
  mark: 'plats' | 'startnr' | 'inget';
  /** Placering inom parentes, "(3)". */
  parens: boolean;
  /** Alpint tävlingsläge: rad 1 och rad 2. */
  alpineRows: [AlpineRowKind, AlpineRowKind];
  /** Rullande åktid för åkaren i banan (vändpunktsskylt: hela sekunder rekommenderas). */
  rolling: 'av' | 'sekunder' | 'tiondelar';
  /** Senast i mål: åktiden (åk 2: totaltiden) eller tid efter ledaren. */
  finishTime: 'tid' | 'diff';
  /** Efter en målgång (alpint): målgången på rad 1 och ledaren på rad 2 i så många sekunder (0 = av). */
  holdS: number;
  /** Resultatvisning: sekunder per sida. */
  pageS: number;
  /** Resultatvisning: klassens namn på en egen sida före resultaten. */
  classHeader: boolean;
}

export const DEFAULT_LAYOUT: DisplayLayout = {
  name: 'efternamn-fornamn', mark: 'plats', parens: false, alpineRows: ['banan', 'mal'],
  rolling: 'sekunder', finishTime: 'tid', holdS: 8, pageS: 4, classHeader: true,
};
export const DEFAULT_MODE: DisplayMode = { mode: 'tavling', preStart: 'banor', text: ['', ''], clock: 'dator', layout: DEFAULT_LAYOUT };

const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
const num = (v: unknown, min: number, max: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d);
const ROWS = ['start', 'banan', 'mal', 'ledare', 'tom'] as const;

/** Kontrollera ett läge från webben eller en sparad fil; okänt blir standard. */
export function sanitizeMode(m: Partial<DisplayMode> | null | undefined): DisplayMode {
  const x = m ?? {};
  const t = Array.isArray(x.text) ? x.text : ['', ''];
  const l: Partial<DisplayLayout> = x.layout ?? {};
  const rows = Array.isArray(l.alpineRows) ? l.alpineRows : DEFAULT_LAYOUT.alpineRows;
  const d = DEFAULT_LAYOUT;
  return {
    mode: pick(x.mode, ['tavling', 'resultat', 'klocka', 'text', 'slackt'] as const, 'tavling'),
    preStart: x.preStart === 'heat' ? 'heat' : 'banor',
    text: [String(t[0] ?? '').slice(0, 24), String(t[1] ?? '').slice(0, 24)],
    clock: x.clock === 'tidtagarklocka' ? 'tidtagarklocka' : 'dator',
    layout: {
      name: pick(l.name, ['efternamn', 'efternamn-f', 'f-efternamn', 'efternamn-fornamn', 'fornamn-e'] as const, d.name),
      mark: pick(l.mark, ['plats', 'startnr', 'inget'] as const, d.mark),
      parens: typeof l.parens === 'boolean' ? l.parens : d.parens,
      alpineRows: [pick(rows[0], ROWS, d.alpineRows[0]), pick(rows[1], ROWS, d.alpineRows[1])],
      rolling: pick(l.rolling, ['av', 'sekunder', 'tiondelar'] as const, d.rolling),
      finishTime: pick(l.finishTime, ['tid', 'diff'] as const, d.finishTime),
      holdS: num(l.holdS, 0, 60, d.holdS),
      pageS: num(l.pageS, 2, 30, d.pageS),
      classHeader: typeof l.classHeader === 'boolean' ? l.classHeader : d.classHeader,
    },
  };
}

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
  private readonly proc: ChildSupervisor;
  config: DisplayConfig;
  mode: DisplayMode;
  private readonly modePath: string;

  constructor(private script: string, private settingsPath: string, private serverUrl: string, private log: (m: string) => void = console.log) {
    this.config = this.load();
    this.proc = new ChildSupervisor({ script, label: 'skylt', log, delayMs: () => 5000 });
    this.modePath = join(dirname(settingsPath), 'skylt-lage.json');
    this.mode = sanitizeMode(null);
    try {
      if (existsSync(this.modePath)) this.mode = sanitizeMode(JSON.parse(readFileSync(this.modePath, 'utf8')) as Partial<DisplayMode>);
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

  start(): void { this.proc.start(DisplayManager.args(this.config, this.serverUrl)); }

  stop(): Promise<void> { return this.proc.stop(); }

  /** Byt visningsläge utan att starta om bryggan. */
  setMode(m: DisplayMode): void {
    this.mode = sanitizeMode(m);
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
