/**
 * FDS-Timer, Tag Heuer-kompatibelt textprotokoll (v1.14, kap. 3).
 *
 *   TN NNNN QQQQ CC HH:MM:SS.FFFFF DDDDD<TAB>XXXX<CR><LF>
 *
 * N = startnummer, Q = löpnummer, C = kanal (1–99 eller M1–M9 för manuella),
 * F = 1/100000 s, D = dagar sedan 2000-01-01, XXXX = 16-bitars summa (hex) av
 * alla bytes i data utom '#'. Utan checksumma (TAB CR LF) accepteras raden.
 *
 * Fälten har fast bredd och tomma fält är mellanslag. En riktig TBox
 * (avlyssnad 2026-12-04) skickar utan startnummer och med timmen utan nolla:
 *   "TN        10 M2  8:17:39.07500  9834<TAB>06A4"
 */
import { DAYS_2000_TO_2001, stampUs } from './time.js';

export interface TimerLine {
  kind: 'new' | 'recalled';
  bib: number;
  seq: number;
  channel: number;
  manual: boolean;
  stampUs: number;
}

export function cs16(data: string): number {
  let s = 0;
  for (const ch of Buffer.from(data, 'latin1')) if (ch !== 0x23) s = (s + ch) & 0xffff;
  return s;
}

export function withChecksum(data: string): string {
  return `${data}\t${cs16(data).toString(16).toUpperCase().padStart(4, '0')}\r\n`;
}

/** Fasta kolumner: TN, startnummer (4), löpnummer (4), kanal (2), tid och dagar. */
const FIXED = /^([TA])N ([ \d]{4}) ([ \d]{4}) ([ M\d]{2}) +(\d{1,2}):(\d{2}):(\d{2})\.(\d{1,5}) +(\d{1,5})\s*$/;
/** Reserv om fälten inte står i sina kolumner. */
const RE = /^([TA])N\s+(\d{1,4})\s+(\d{1,4})\s+(M?\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\.(\d{1,5})\s+(\d{1,5})\s*$/;

/** Tolka en rad (utan CR LF). Returnerar null för andra meddelanden. Kastar vid fel checksumma. */
export function parseTimerLine(line: string): TimerLine | null {
  const tab = line.indexOf('\t');
  const data = tab >= 0 ? line.slice(0, tab) : line;
  const cs = tab >= 0 ? line.slice(tab + 1).trim() : '';
  if (cs && parseInt(cs, 16) !== cs16(data)) throw new Error(`Fel checksumma på rad: ${data}`);
  const m = FIXED.exec(data) ?? RE.exec(data);
  if (!m || !m[3]!.trim() || !m[4]!.trim()) return null;
  const frac = (m[8]! + '00000').slice(0, 5); // 1/100000 s
  const manual = m[4]!.trim().startsWith('M');
  return {
    kind: m[1] === 'T' ? 'new' : 'recalled',
    bib: +(m[2]!.trim() || 0), seq: +m[3]!.trim(),
    channel: +m[4]!.trim().replace('M', ''), manual,
    stampUs: stampUs(+m[9]! - DAYS_2000_TO_2001, +m[5]! * 3600 + +m[6]! * 60 + +m[7]!, 0, +frac * 10),
  };
}

/** Delar upp en byteström i rader (CR LF eller LF). */
export class LineSplitter {
  private buf = '';
  constructor(private onLine: (l: string) => void) {}
  push(chunk: string): void {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, '');
      this.buf = this.buf.slice(i + 1);
      if (line) this.onLine(line);
    }
  }
}

export const TimerCommands = {
  downloadRun: (run = 0) => withChecksum(`#DL ${String(run).padStart(4, '0')}`),
  manualInput: (input: number) => withChecksum(`#WC 008 ${String(input).padStart(2, '0')}`),
} as const;
