/**
 * Skyltläge: bryggan lyssnar på skyltens rader från servern och skriver dem
 * till en serieport (t.ex. EMIT 2 × 24 tecken via USB–RS485, 4800 baud).
 *
 * Två protokoll:
 * - emit (standard): EMIT-skyltens eget protokoll, avläst från SSF Timing.
 * - mall: egen ramning där {1} och {2} ersätts med raderna och \r \n \t
 *   \xNN blir styrtecken. Texten kodas som Latin-1, eller ASCII med --ascii.
 *
 * EMIT-ramen (avlyssnad 2026-12-03, kontrollsumman stämmer på alla 50 ramar):
 *   FF <adress> A2 { D2 <x> D3 <y> D4 <teckensnitt> <text> }... <summa> FF
 * - adress: SSF Timing skickar samma text till 06 och 07 (troligen två
 *   skyltar eller skyltsidor, inte två rader).
 * - D2 x, D3 y: position. Rad 1 har y = 00, rad 2 y = 12 (hex).
 * - D4: teckensnitt eller färg. Klockan skickas med 6B (gul), tömning med 70.
 *   Displaymotionering i SSF Timing skickar D4 63 och byten 94 (hela skylten
 *   tänd), omväxlande med ett mellanslag var 5:e sekund, bara till adress 06.
 *   Bytes från 0x80 är alltså tecken i skyltens teckensnitt, inte kommandon.
 * - summa: de låga 8 bitarna av summan av alla bytes från adressen till
 *   sista texttecknet.
 */
import WebSocket from 'ws';
import { SerialTransport } from './serial.js';

const ASCII: Record<string, string> = { Å: 'A', Ä: 'A', Ö: 'O', å: 'a', ä: 'a', ö: 'o', É: 'E', é: 'e', Ü: 'U', ü: 'u', '–': '-' };

/** Bygg bytes för skylten ur mallen och raderna. */
export function renderFrame(template: string, lines: [string, string], ascii = false): Uint8Array {
  const enc = (s: string) => (ascii ? [...s].map(ch => ASCII[ch] ?? (ch.charCodeAt(0) < 128 ? ch : '?')).join('') : s.replace(/–/g, '-'));
  const out: number[] = [];
  const pushText = (s: string) => { for (const b of Buffer.from(enc(s), 'latin1')) out.push(b); };
  const re = /\{([12])\}|\\x([0-9a-fA-F]{2})|\\r|\\n|\\t|\\\\/g;
  let last = 0;
  for (const m of template.matchAll(re)) {
    pushText(template.slice(last, m.index));
    const t = m[0];
    if (m[1]) pushText(lines[Number(m[1]) - 1] ?? '');
    else if (m[2]) out.push(parseInt(m[2], 16));
    else out.push(t === '\\r' ? 13 : t === '\\n' ? 10 : t === '\\t' ? 9 : 92);
    last = m.index! + t.length;
  }
  pushText(template.slice(last));
  return Uint8Array.from(out);
}

/** text är vanlig text; raw är bytes som skickas som de är (t.ex. 0x94, helt tänt tecken). */
export interface EmitSegment { x: number; y: number; font: number; text: string; raw?: number[] }

/** Rad 2 börjar på y = 0x12 enligt SSF Timing. */
export const EMIT_ROW2_Y = 0x12;
export const EMIT_DEFAULT_FONT = 0x6b;

/** Text till EMIT: bara 7-bitars tecken, eftersom 0x80 och uppåt är kommandon och FF är ramtecken. */
function emitText(s: string): number[] {
  return [...s.replace(/–/g, '-')].map(ch => {
    const a = ASCII[ch] ?? ch;
    const c = a.charCodeAt(0);
    return c >= 0x20 && c < 0x7f ? c : 0x3f;
  });
}

/** En EMIT-ram till en adress. */
export function emitFrame(address: number, segments: EmitSegment[]): Uint8Array {
  const body: number[] = [address & 0xff, 0xa2];
  for (const g of segments) body.push(0xd2, g.x & 0xff, 0xd3, g.y & 0xff, 0xd4, g.font & 0xff, ...(g.raw ?? emitText(g.text)));
  let sum = body.reduce((a, b) => (a + b) & 0xff, 0);
  // FF är ramtecknet. Blir summan FF tas ett avslutande mellanslag bort (gissning:
  // vi vet inte hur skylten själv hanterar det, så vi undviker det).
  if (sum === 0xff) {
    const i = body.lastIndexOf(0x20);
    if (i > 1 && body[i - 1] !== 0xd4) { body.splice(i, 1); sum = (sum - 0x20) & 0xff; }
  }
  return Uint8Array.from([0xff, ...body, sum, 0xff]);
}

/** Båda raderna (24 tecken var) till en adress. */
export function emitLines(address: number, lines: [string, string], font = EMIT_DEFAULT_FONT): Uint8Array {
  return emitFrame(address, [
    { x: 0, y: 0, font, text: lines[0] },
    { x: 0, y: EMIT_ROW2_Y, font, text: lines[1] },
  ]);
}

/** "Display På" i SSF Timing: tömmer båda raderna. */
export function emitOn(address: number): Uint8Array {
  return emitFrame(address, [{ x: 0, y: 0, font: 0x70, text: ' ' }, { x: 0, y: EMIT_ROW2_Y, font: 0x70, text: ' ' }]);
}

/** Displaymotionering i SSF Timing: alla lysdioder tända. */
export function emitAllLit(address: number): Uint8Array {
  return emitFrame(address, [{ x: 0, y: 0, font: 0x63, text: '', raw: [0x94] }]);
}

/** "Display Av" i SSF Timing. */
export function emitOff(address: number): Uint8Array {
  return emitFrame(address, [{ x: 0, y: 0, font: 0x70, text: ' ' }, { x: 0x4a, y: 0, font: 0x70, text: '     ' }, { x: 0, y: EMIT_ROW2_Y, font: 0x70, text: ' ' }]);
}

/** "06,07" -> [6, 7] (hex). */
export function parseAddresses(s: string): number[] {
  const out = s.split(/[\s,;]+/).filter(Boolean).map(a => parseInt(a, 16)).filter(n => Number.isInteger(n) && n >= 0 && n < 0x80);
  return out.length ? out : [6, 7];
}

export interface DisplayOptions {
  server: string; port: string; baud: number; template: string; ascii: boolean; repeatMs: number;
  protocol?: 'emit' | 'mall'; addresses?: number[]; font?: number;
}

/** Bytes för en uppdatering av skylten med valt protokoll. */
export function renderDisplay(opt: Pick<DisplayOptions, 'protocol' | 'template' | 'ascii' | 'addresses' | 'font'>, lines: [string, string], pattern?: 'alla'): Uint8Array {
  if (opt.protocol === 'mall') return renderFrame(opt.template, pattern === 'alla' ? ['', ''] : lines, opt.ascii);
  const parts = (opt.addresses ?? [6, 7]).map(a => (pattern === 'alla' ? emitAllLit(a) : emitLines(a, lines, opt.font ?? EMIT_DEFAULT_FONT)));
  return Uint8Array.from(parts.flatMap(p => [...p]));
}

export async function runDisplay(opt: DisplayOptions): Promise<void> {
  const serial = new SerialTransport(opt.port, opt.baud, false);
  await serial.open();
  const emit = opt.protocol !== 'mall';
  console.log(`Skylt på ${opt.port}, ${opt.baud} baud, ${emit ? `EMIT-protokoll, adress ${(opt.addresses ?? [6, 7]).map(a => a.toString(16).padStart(2, '0')).join(' och ')}` : 'egen mall'}`);
  if (emit) {
    try { for (const a of opt.addresses ?? [6, 7]) await serial.write(emitOn(a)); }
    catch (err) { console.log(`Kunde inte skriva till skylten: ${(err as Error).message}`); }
  }
  serial.onClose(r => { console.log(`Skyltens port stängdes: ${r}`); process.exit(1); });
  let lines: [string, string] | null = null;
  let pattern: 'alla' | undefined;
  const send = async () => {
    if (!lines) return;
    try { await serial.write(renderDisplay(opt, lines, pattern)); }
    catch (err) { console.log(`Kunde inte skriva till skylten: ${(err as Error).message}`); }
  };
  if (opt.repeatMs > 0) setInterval(() => void send(), opt.repeatMs);
  let retry = 500;
  const connect = () => {
    const ws = new WebSocket(opt.server);
    ws.on('open', () => { retry = 500; ws.send(JSON.stringify({ type: 'hello', role: 'viewer' })); });
    ws.on('message', d => {
      let m: { type: string; lines?: [string, string]; pattern?: 'alla' };
      try { m = JSON.parse(String(d)); } catch { return; }
      if (m.type === 'display' && m.lines) { lines = m.lines; pattern = m.pattern; void send(); }
    });
    ws.on('close', () => { setTimeout(connect, retry); retry = Math.min(retry * 2, 5000); });
    ws.on('error', () => { /* close följer */ });
  };
  connect();
}
