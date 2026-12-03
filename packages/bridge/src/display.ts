/**
 * Skyltläge: bryggan lyssnar på skyltens bytes från servern och skriver dem
 * till en serieport (t.ex. EMIT via USB–RS485, 4800 baud).
 *
 * Servern bygger bytes (EMIT-protokollet eller en egen mall, se @psl/core
 * emit.ts) så att webbens kopia av skylten ritas ur exakt samma bytes.
 * Bryggan skickar om dem med jämna mellanrum, som SSF Timing gör.
 */
import WebSocket from 'ws';
import { SerialTransport } from './serial.js';

export interface DisplayOptions { server: string; port: string; baud: number; repeatMs: number }

export async function runDisplay(opt: DisplayOptions): Promise<void> {
  const serial = new SerialTransport(opt.port, opt.baud, false);
  await serial.open();
  console.log(`Skylt på ${opt.port}, ${opt.baud} baud`);
  serial.onClose(r => { console.log(`Skyltens port stängdes: ${r}`); process.exit(1); });
  let bytes: Uint8Array | null = null;
  const send = async () => {
    if (!bytes) return;
    try { await serial.write(bytes); }
    catch (err) { console.log(`Kunde inte skriva till skylten: ${(err as Error).message}`); }
  };
  if (opt.repeatMs > 0) setInterval(() => void send(), opt.repeatMs);
  let retry = 500;
  const connect = () => {
    const ws = new WebSocket(opt.server);
    ws.on('open', () => { retry = 500; ws.send(JSON.stringify({ type: 'hello', role: 'viewer' })); });
    ws.on('message', d => {
      let m: { type: string; bytes?: number[] };
      try { m = JSON.parse(String(d)); } catch { return; }
      if (m.type === 'display' && Array.isArray(m.bytes)) { bytes = Uint8Array.from(m.bytes); void send(); }
    });
    ws.on('close', () => { setTimeout(connect, retry); retry = Math.min(retry * 2, 5000); });
    ws.on('error', () => { /* close följer */ });
  };
  connect();
}
