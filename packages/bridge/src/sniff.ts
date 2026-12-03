/**
 * Avlyssna en serieport: skriv allt som kommer in som hex och text med tidsstämpel.
 * Används för att se vad t.ex. SSF Timing skickar till en EMIT-skylt, via ett
 * virtuellt portpar (com0com) eller en USB–RS485-adapter parallellt på bussen.
 *
 * Bytes som kommer tätt (inom gapMs) samlas till en rad, så att varje
 * meddelande från programmet hamnar på en egen rad.
 */
import { appendFileSync } from 'node:fs';
import { SerialTransport } from './serial.js';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const stamp = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;

/** "02 48 45 4A 0D" och "<STX>HEJ<CR>" för en följd bytes. */
export function describeBytes(b: Uint8Array): { hex: string; text: string } {
  const names: Record<number, string> = { 0: 'NUL', 1: 'SOH', 2: 'STX', 3: 'ETX', 4: 'EOT', 5: 'ENQ', 6: 'ACK', 7: 'BEL', 8: 'BS', 9: 'TAB', 10: 'LF', 13: 'CR', 21: 'NAK', 23: 'ETB', 27: 'ESC', 127: 'DEL' };
  const hex = [...b].map(x => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');
  const text = [...b].map(x => (x >= 32 && x < 127) || x >= 160 ? Buffer.from([x]).toString('latin1') : `<${names[x] ?? `x${x.toString(16).toUpperCase().padStart(2, '0')}`}>`).join('');
  return { hex, text };
}

export async function runSniff(opt: { port: string; baud: number; out: string; gapMs: number }): Promise<void> {
  const serial = new SerialTransport(opt.port, opt.baud, false);
  await serial.open();
  const head = `# Avlyssning av ${opt.port}, ${opt.baud} baud 8N1, startad ${new Date().toLocaleString('sv-SE')}\n`;
  appendFileSync(opt.out, head);
  console.log(head.trim());
  console.log(`Skriver till ${opt.out}. Stäng fönstret (eller Ctrl+C) för att sluta.`);
  let buf: number[] = [];
  let first: Date | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let count = 0;
  const flush = () => {
    if (!buf.length || !first) return;
    const { hex, text } = describeBytes(Uint8Array.from(buf));
    const line = `${stamp(first)}  [${buf.length}]  ${text}\n              ${hex}\n`;
    appendFileSync(opt.out, line);
    process.stdout.write(line);
    count++;
    buf = []; first = null;
  };
  serial.onData(chunk => {
    if (!first) first = new Date();
    buf.push(...chunk);
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, opt.gapMs);
  });
  serial.onClose(r => { flush(); console.log(`Porten stängdes: ${r}. ${count} meddelanden sparade.`); process.exit(0); });
  process.on('SIGINT', () => { flush(); console.log(`${count} meddelanden sparade i ${opt.out}`); process.exit(0); });
}
