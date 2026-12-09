#!/usr/bin/env node
/**
 * Starta bryggan.
 *
 *   psl-bridge --list
 *   psl-bridge --protocol fds-binary --port COM3
 *   psl-bridge --protocol fds-timer --port COM4 --baud 9600
 *   psl-bridge --protocol sim [regler]          simulerad klocka för test (parallell, mål röd 1 och blå 4)
 *   psl-bridge --protocol sim-alpine [regler]   simulerad klocka, alpint (start 1, mellantid 2 och 3, mål 4)
 *     Regler (tider i sekunder, "8" eller "6-10" = slumpat mellan):
 *       --interval 6-10   mellan starter (alpint, standard 6-10) eller heat (PSL, standard 10)
 *       --run 7-13        åktid (alpint 7-13, PSL 4-6)
 *       --splits 2        antal mellantider, alpint (0-2)
 *       --dnf 11          var N:e åkare kommer inte i mål, alpint (0 = aldrig)
 *       --diff 0.3        största differens mellan banorna, PSL
 *       --reverse 3       var N:e heat kommer målgångarna i omvänd ordning, PSL (0 = aldrig)
 *       --drop 5          var N:e heat tappas en målgång, PSL (0 = aldrig)
 *       --count 0         antal åkare/heat, sedan slutar simulatorn (0 = utan slut)
 *       --verbose         skriv varje åkare/heat i fönstret
 *   psl-bridge --sniff --port COM9 --baud 4800 [--out avlyssning.txt]   avlyssna en port
 *   psl-bridge --display --port COM5 --baud 4800 [--repeat 2000]   skylt (bytes från servern)
 */
import { parseArgs } from 'node:util';
import { useAsyncConsole } from './async-console.js';
import { Bridge } from './bridge.js';
import { ServerLink } from './link.js';
import { FdsBinaryProtocol, FdsTimerProtocol } from './protocols.js';
import { SerialTransport } from './serial.js';
import { DEFAULT_ALPINE_RULES, DEFAULT_PSL_RULES, describeRules, parseSpan, SimTransport, type SimRules } from './sim.js';
import { runDisplay } from './display.js';
import { runSniff } from './sniff.js';
import type { Protocol, Transport } from './types.js';

// Konsolen får inte kunna stoppa programmet (markeringsläge i Windows).
useAsyncConsole();

const { values } = parseArgs({
  options: {
    list: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
    protocol: { type: 'string', default: 'fds-binary' },
    port: { type: 'string' },
    baud: { type: 'string', default: '9600' },
    server: { type: 'string', default: 'ws://127.0.0.1:8080/ws' },
    clock: { type: 'string', default: 'tbox' },
    period: { type: 'string' },
    interval: { type: 'string' },
    run: { type: 'string' },
    splits: { type: 'string' },
    dnf: { type: 'string' },
    diff: { type: 'string' },
    reverse: { type: 'string' },
    drop: { type: 'string' },
    count: { type: 'string' },
    verbose: { type: 'boolean', default: false },
    display: { type: 'boolean', default: false },
    sniff: { type: 'boolean', default: false },
    out: { type: 'string', default: 'avlyssning.txt' },
    gap: { type: 'string', default: '30' },
    repeat: { type: 'string', default: '2000' },
  },
});

if (values.list) {
  const ports = await SerialTransport.list();
  if (values.json) console.log(JSON.stringify(ports));
  else for (const p of ports) console.log(`${p.path}\t${p.label}`);
  process.exit(0);
}

if (values.sniff) {
  if (!values.port) {
    console.error('Ange --port, t.ex. --port COM9. Portar på datorn:');
    for (const p of await SerialTransport.list()) console.error(`  ${p.path}\t${p.label}`);
    process.exit(2);
  }
  await runSniff({ port: values.port, baud: Number(values.baud), out: values.out!, gapMs: Number(values.gap) });
} else if (values.display) {
  if (!values.port) { console.error('Ange --port för skylten'); process.exit(2); }
  await runDisplay({ server: values.server!, port: values.port, baud: Number(values.baud), repeatMs: Number(values.repeat) });
} else {
let protocol: Protocol;
let make: () => Transport;
switch (values.protocol) {
  case 'fds-binary':
  case 'fds-timer':
    if (!values.port) { console.error('Ange --port, t.ex. --port COM3 (lista med --list)'); process.exit(2); }
    protocol = values.protocol === 'fds-binary' ? new FdsBinaryProtocol() : new FdsTimerProtocol();
    make = () => new SerialTransport(values.port!, Number(values.baud));
    break;
  case 'sim':
  case 'sim-alpine':
    protocol = new FdsBinaryProtocol();
    {
      let rules: SimRules;
      try { rules = simRules(values.protocol === 'sim-alpine' ? 'alpine' : 'psl'); }
      catch (e) { console.error((e as Error).message); process.exit(2); }
      console.log(describeRules(rules));
      make = () => new SimTransport(rules, values.verbose ? m => console.log(`${new Date().toLocaleTimeString('sv-SE')}  ${m}`) : undefined);
    }
    break;
  default:
    console.error(`Okänt protokoll ${values.protocol}. Välj fds-binary, fds-timer, sim eller sim-alpine.`);
    process.exit(2);
}

const link = new ServerLink(values.server!);
link.start();
const bridge = new Bridge(make, protocol, link, { clockId: values.clock! });
process.on('SIGINT', () => { void bridge.stop(); link.stop(); process.exit(0); });
await bridge.start();
}

/** Simulatorns regler från flaggorna; det som inte anges får standardvärdet. */
function simRules(mode: 'psl' | 'alpine'): SimRules {
  const r: SimRules = structuredClone(mode === 'alpine' ? DEFAULT_ALPINE_RULES : DEFAULT_PSL_RULES);
  const int = (name: string, v: string | undefined, max = 1e6): number | undefined => {
    if (v === undefined || v.trim() === '') return undefined;
    const n = Number(v.replace(',', '.'));
    if (!Number.isInteger(n) || n < 0 || n > max) throw new Error(`--${name} ska vara ett heltal 0–${max}`);
    return n;
  };
  if (values.period) r.interval = [Number(values.period) / 1000, Number(values.period) / 1000];
  if (values.interval?.trim()) r.interval = parseSpan(values.interval);
  if (values.run?.trim()) r.run = parseSpan(values.run);
  if (r.interval[0] <= 0) throw new Error('--interval måste vara mer än 0 s');
  r.splits = int('splits', values.splits, 2) ?? r.splits;
  r.dnfEvery = int('dnf', values.dnf) ?? r.dnfEvery;
  r.reverseEvery = int('reverse', values.reverse) ?? r.reverseEvery;
  r.dropEvery = int('drop', values.drop) ?? r.dropEvery;
  r.count = int('count', values.count) ?? r.count;
  if (values.diff?.trim()) {
    const d = Number(values.diff.replace(',', '.'));
    if (!(d >= 0 && d < 60)) throw new Error('--diff ska vara 0–60 s');
    r.diff = d;
  }
  return r;
}
