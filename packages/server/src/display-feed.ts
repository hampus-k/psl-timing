/**
 * Vad skylten visar just nu: rader från tävlingens läge, klockan, en egen
 * text, släckt, eller en testtext en stund. Meddelandet skickas bara ut när
 * det har ändrats (servern sköter själva utskicket).
 */
import type { App } from './app.js';
import { DEFAULT_DISPLAY, sanitizeMode, clockText, contentRows, displayBytes, type DisplayContent, type DisplayMode } from './display-manager.js';
import { displayRows, pslPages, rowsToLines, text, DISPLAY_WIDTH, type DisplayRows } from './display.js';
import { alpinePages, alpineRows } from './display-alpine.js';
import type { ServerMessage } from './protocol.js';
import type { DisplayControl } from './station-hub.js';

const TEST_MS = 15_000;
/** Längsta motionering av skylten, minuter. */
export const MAX_MOTION_MIN = 240;
/** Motionering: alla punkter vänds hit och dit, så här länge i varje läge. */
export const MOTION_FLIP_MS = 2_000;

export class DisplayFeed {
  private test: { lines: [string, string]; until: number; pattern?: 'alla' } | null = null;
  private last = '';
  /**
   * Motionering (Hampus 2026-12-10): skylten har vändbara punkter som kan fastna.
   * Alla punkter vänds växelvis till tänd och släckt tills tiden gått ut.
   */
  private motion: { from: number; until: number } | null = null;
  /** Senaste målgången i alpint och när den syntes (för att visa den en stund). */
  private lastDone = '';
  private holdUntil = 0;
  /** När resultatvisningen började (sidorna räknas härifrån). */
  private pagesFrom = Date.now();
  /** Läget när servern inte styr någon skylt (inget displayManager). */
  private memMode: DisplayMode = sanitizeMode(null);
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    private readonly app: App,
    private readonly dm: DisplayControl | undefined,
    private readonly broadcast: (m: ServerMessage) => void,
  ) {
    app.onChange(() => this.push());
    // Klockan och testtextens slut behöver en uppdatering varje sekund.
    this.timer = setInterval(() => { if ((this.test && Date.now() >= this.test.until) || this.motion || this.ticking()) this.push(); }, 250);
  }

  mode(): DisplayMode { return this.dm?.mode ?? this.memMode; }

  /** Ändras skylten med tiden (klocka, bläddring, rullande tid, slut på en målgång)? */
  private ticking(): boolean {
    const m = this.mode();
    if (m.mode === 'klocka' || m.mode === 'resultat') return true;
    if (m.mode !== 'tavling') return false;
    const a = this.app.comp.alpine;
    return !!a && ((m.layout.rolling !== 'av' && a.course.length > 0) || this.holdUntil > 0);
  }

  setMode(m: DisplayMode): void {
    if (this.dm) this.dm.setMode(m);
    else this.memMode = sanitizeMode(m);
    this.test = null;
    this.pagesFrom = Date.now();
    this.motion = null;
  }

  /** Starta motionering i så många minuter, eller stoppa den (null). */
  startMotion(minutes: number | null): void {
    this.test = null;
    if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) { this.motion = null; return; }
    const now = Date.now();
    this.motion = { from: now, until: now + Math.min(minutes, MAX_MOTION_MIN) * 60_000 };
  }

  /** Visa en testtext (eller alla punkter tända) i 15 s; null slutar. */
  showTest(lines: [string, string] | null, pattern?: 'alla'): void {
    this.motion = null;
    const fitLine = (x: string) => String(x ?? '').slice(0, DISPLAY_WIDTH).trimEnd();
    const all = '█'.repeat(DISPLAY_WIDTH);
    this.test = pattern === 'alla' ? { lines: [all, all], until: Date.now() + TEST_MS, pattern: 'alla' }
      : lines ? { lines: [fitLine(lines[0]), fitLine(lines[1])], until: Date.now() + TEST_MS } : null;
  }

  /**
   * Klockan på skylten: datorns tid, eller tidtagarklockans (samma tid som
   * tiderna, tid på dygnet i µs) om den valts och är ansluten.
   */
  private clockHms(): string {
    const off = this.mode().clock === 'tidtagarklocka' ? this.app.comp.snapshot().clockOffsetUs : null;
    let us: number;
    if (off !== null && off !== undefined) us = Date.now() * 1000 + off;
    else { const d = new Date(); us = ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1e6; }
    const s = Math.floor((((us % 86_400e6) + 86_400e6) % 86_400e6) / 1e6);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
  }

  /** Skyltens meddelande just nu. */
  message(): ServerMessage {
    const cfg = this.dm?.config ?? DEFAULT_DISPLAY;
    const make = (content: DisplayContent, isTest: boolean): ServerMessage => {
      const rows = contentRows(content);
      return { type: 'display', rows, lines: rowsToLines(rows), bytes: displayBytes(cfg, content), protocol: cfg.protocol, test: isTest, ...(content.kind === 'all' ? { pattern: 'alla' as const } : {}) };
    };
    const mo = this.motion;
    if (mo && Date.now() < mo.until) {
      const lit = Math.floor((Date.now() - mo.from) / MOTION_FLIP_MS) % 2 === 0;
      return { ...make(lit ? { kind: 'all' } : { kind: 'blank' }, true), motionUntilMs: mo.until } as ServerMessage;
    }
    this.motion = null;
    const test = this.test;
    if (test && Date.now() < test.until) {
      return make(test.pattern === 'alla' ? { kind: 'all' } : { kind: 'rows', rows: [{ left: test.lines[0], right: '' }, { left: test.lines[1], right: '' }] }, true);
    }
    this.test = null;
    const mode = this.mode();
    switch (mode.mode) {
      case 'klocka': return make({ kind: 'clock', text: clockText(this.clockHms()) }, false);
      case 'text': return make({ kind: 'rows', rows: [{ left: mode.text[0], right: '' }, { left: mode.text[1], right: '' }] }, false);
      case 'slackt': return make({ kind: 'blank' }, false);
      case 'resultat': return make({ kind: 'rows', rows: this.page(mode) }, false);
      default: return make({ kind: 'rows', rows: this.competitionRows(mode) }, false);
    }
  }

  private competitionRows(mode: DisplayMode): DisplayRows {
    const s = this.app.comp.snapshot();
    const a = s.alpine;
    if (!a) return displayRows(s, { preStart: mode.preStart, layout: mode.layout });
    // En ny målgång visas en stund (målgången och ledaren), sedan raderna som valts.
    const d = a.done.at(-1);
    const key = d ? `${a.done.length}:${d.run}:${d.racerId}` : '';
    const now = Date.now();
    if (key !== this.lastDone) {
      if (this.lastDone !== '' || a.done.length === 1) this.holdUntil = key && mode.layout.holdS > 0 ? now + mode.layout.holdS * 1000 : 0;
      this.lastDone = key;
    }
    if (this.holdUntil && now >= this.holdUntil) this.holdUntil = 0;
    const off = s.clockOffsetUs;
    return alpineRows(a, { layout: mode.layout, nowClockUs: off === null || off === undefined ? null : now * 1000 + off, hold: this.holdUntil > 0 });
  }

  /** Resultatvisning: sidan som gäller nu. */
  private page(mode: DisplayMode): DisplayRows {
    const s = this.app.comp.snapshot();
    const pages = s.alpine ? alpinePages(s.alpine, mode.layout) : pslPages(s, mode.layout);
    if (!pages.length) return [text(s.name.toUpperCase()), text('INGA RESULTAT ÄN')];
    return pages[Math.floor((Date.now() - this.pagesFrom) / (mode.layout.pageS * 1000)) % pages.length]!;
  }

  /** Skicka meddelandet om det ändrats; force skickar alltid (ny skylt eller station). */
  push(force = false): void {
    const m = this.message();
    const key = JSON.stringify(m);
    if (key === this.last && !force) return;
    this.last = key;
    this.broadcast(m);
  }

  close(): void { clearInterval(this.timer); }
}
