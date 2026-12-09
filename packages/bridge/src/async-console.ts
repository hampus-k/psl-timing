/**
 * Skriv till konsolfönstret utan att programmet kan stå still.
 *
 * I Windows skrivs det synkront till konsolen. Klickar man i det svarta
 * fönstret hamnar det i markeringsläge ("Välj" i titeln) och då väntar varje
 * utskrift tills man trycker Esc; servern hängde (Hampus 2026-12-09). Här går
 * utskriften via en egen tråd, så att bara den tråden väntar. Ordningen behålls.
 * stderr skrivs som förut (fel ska synas även om programmet avslutas direkt).
 *
 * Gäller bara när stdout är ett konsolfönster i Windows (eller PSL_ASYNC_CONSOLE=1).
 */
import { Worker } from 'node:worker_threads';

export function useAsyncConsole(): boolean {
  const force = process.env.PSL_ASYNC_CONSOLE === '1';
  if (!force && (process.platform !== 'win32' || !process.stdout.isTTY)) return false;
  let worker: Worker;
  try {
    worker = new Worker(
      "const { parentPort } = require('node:worker_threads'); const fs = require('node:fs');" +
      "parentPort.on('message', s => { try { fs.writeSync(1, s); } catch {} });",
      { eval: true },
    );
  } catch { return false; }
  worker.unref();
  worker.on('error', () => {});
  const out = process.stdout as unknown as { write: (...a: unknown[]) => boolean };
  out.write = (chunk: unknown, enc?: unknown, cb?: unknown): boolean => {
    const s = typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString(typeof enc === 'string' ? (enc as BufferEncoding) : 'utf8');
    worker.postMessage(s);
    const done = typeof enc === 'function' ? enc : cb;
    if (typeof done === 'function') queueMicrotask(() => (done as () => void)());
    return true;
  };
  return true;
}
