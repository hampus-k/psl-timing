/**
 * Klockloggen: varje tid som kommer från klockan, med allt klockan skickade,
 * i en fil per dag (Hampus 2026-12-10). Oberoende av tävlingen: tiden loggas
 * även om ingen tävling är öppen eller om den är en dubblett.
 *
 * Format: CSV med semikolon och UTF-8 med BOM, så att den öppnas rätt i Excel.
 * Filen heter ÅÅÅÅ-MM-DD.csv efter datorns datum när tiden togs emot.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ClockTime } from './events.js';

const US_PER_DAY = 86_400_000_000;
const DAY_2001_MS = Date.UTC(2001, 0, 1);
const HEADER = ['Mottagen', 'Klockans datum', 'Klocktid', 'Kanal', 'Löpnummer', 'Manuell', 'Hämtad i efterhand', 'Källa', 'Utfall', 'Övrigt från klockan', 'Rådata'];

const pad = (n: number, l = 2) => String(n).padStart(l, '0');

/** Lokalt datum ÅÅÅÅ-MM-DD för en tidpunkt i ms. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function localDateTime(ms: number): string {
  const d = new Date(ms);
  return `${localDay(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** Klockans stämpel (µs sedan 2001-01-01 i klockans tid) som datum och klockslag med µs. */
export function clockStamp(stampUs: number): { day: string; time: string } {
  const days = Math.floor(stampUs / US_PER_DAY);
  const us = stampUs - days * US_PER_DAY;
  const d = new Date(DAY_2001_MS + days * 86_400_000);
  const s = Math.floor(us / 1e6);
  return {
    day: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}.${pad(us % 1e6, 6)}`,
  };
}

const cell = (v: unknown): string => {
  const s = String(v ?? '');
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const yn = (b: boolean) => (b ? 'ja' : 'nej');

export function clockLogLine(t: ClockTime, outcome: string): string {
  const c = clockStamp(t.stampUs);
  const info = Object.entries(t.info ?? {}).map(([k, v]) => `${k}=${typeof v === 'boolean' ? yn(v) : v}`).join(', ');
  return [localDateTime(t.receivedAtMs || Date.now()), c.day, c.time, t.channel, t.seq, yn(t.manual), yn(t.recalled), t.source, outcome, info, t.raw ?? '']
    .map(cell).join(';');
}

export interface ClockLogDay { day: string; file: string; bytes: number; rows: number }

export class ClockLog {
  constructor(readonly dir: string, private now: () => number = Date.now) {}

  /** Skriv en tid. Fel (t.ex. full disk) får aldrig stoppa tidtagningen; de rapporteras via log. */
  write(t: ClockTime, outcome: string, log: (m: string) => void = console.error): void {
    try {
      mkdirSync(this.dir, { recursive: true });
      const path = join(this.dir, `${localDay(this.now())}.csv`);
      const head = existsSync(path) ? '' : '﻿' + HEADER.join(';') + '\r\n';
      appendFileSync(path, head + clockLogLine(t, outcome) + '\r\n');
    } catch (err) { log(`Kunde inte skriva klockloggen: ${(err as Error).message}`); }
  }

  /** Dagarna som har en logg, senaste först. */
  days(): ClockLogDay[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir).filter(f => /^\d{4}-\d{2}-\d{2}\.csv$/.test(f)).sort().reverse().map(file => {
      const p = join(this.dir, file);
      const text = readFileSync(p, 'utf8');
      const rows = Math.max(0, text.split('\n').filter(l => l.trim()).length - 1);
      return { day: file.slice(0, 10), file, bytes: statSync(p).size, rows };
    });
  }

  /** Filens innehåll, eller null om dagen saknas. Bara giltiga datum (ingen sökväg utanför mappen). */
  read(day: string): Buffer | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    const p = join(this.dir, `${day}.csv`);
    return existsSync(p) ? readFileSync(p) : null;
  }
}
