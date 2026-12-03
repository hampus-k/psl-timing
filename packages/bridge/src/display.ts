/**
 * Skyltläge: bryggan lyssnar på skyltens rader från servern och skriver dem
 * till en serieport (t.ex. EMIT 2 × 24 tecken via USB–RS485, 4800 baud).
 *
 * Ramningen är en mall eftersom skyltens protokoll inte är känt i förväg:
 * {1} och {2} ersätts med raderna, \r \n \t och \xNN blir styrtecken.
 * Texten kodas som Latin-1 (Å = 0xC5), eller som ren ASCII med --ascii.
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

export async function runDisplay(opt: { server: string; port: string; baud: number; template: string; ascii: boolean; repeatMs: number }): Promise<void> {
  const serial = new SerialTransport(opt.port, opt.baud, false);
  await serial.open();
  console.log(`Skylt på ${opt.port}, ${opt.baud} baud`);
  serial.onClose(r => { console.log(`Skyltens port stängdes: ${r}`); process.exit(1); });
  let lines: [string, string] | null = null;
  const send = async () => {
    if (!lines) return;
    try { await serial.write(renderFrame(opt.template, lines, opt.ascii)); }
    catch (err) { console.log(`Kunde inte skriva till skylten: ${(err as Error).message}`); }
  };
  if (opt.repeatMs > 0) setInterval(() => void send(), opt.repeatMs);
  let retry = 500;
  const connect = () => {
    const ws = new WebSocket(opt.server);
    ws.on('open', () => { retry = 500; ws.send(JSON.stringify({ type: 'hello', role: 'viewer' })); });
    ws.on('message', d => {
      let m: { type: string; lines?: [string, string] };
      try { m = JSON.parse(String(d)); } catch { return; }
      if (m.type === 'display' && m.lines) { lines = m.lines; void send(); }
    });
    ws.on('close', () => { setTimeout(connect, retry); retry = Math.min(retry * 2, 5000); });
    ws.on('error', () => { /* close följer */ });
  };
  connect();
}
