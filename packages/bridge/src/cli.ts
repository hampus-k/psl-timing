#!/usr/bin/env node
/**
 * Starta bryggan.
 *
 *   psl-bridge --list
 *   psl-bridge --protocol fds-binary --port COM3
 *   psl-bridge --protocol fds-timer --port COM4 --baud 9600
 *   psl-bridge --protocol ble [--name TBox-1234]
 *   psl-bridge --protocol sim [--period 10000]     simulerad klocka för test
 */
import { parseArgs } from 'node:util';
import { BleTransport } from './ble.js';
import { Bridge } from './bridge.js';
import { ServerLink } from './link.js';
import { FdsBinaryProtocol, FdsBleProtocol, FdsTimerProtocol } from './protocols.js';
import { SerialTransport } from './serial.js';
import { SimTransport } from './sim.js';
import type { Protocol, Transport } from './types.js';

const { values } = parseArgs({
  options: {
    list: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
    protocol: { type: 'string', default: 'fds-binary' },
    port: { type: 'string' },
    baud: { type: 'string', default: '9600' },
    name: { type: 'string', default: '' },
    server: { type: 'string', default: 'ws://127.0.0.1:8080/ws' },
    clock: { type: 'string', default: 'tbox' },
    period: { type: 'string', default: '10000' },
  },
});

if (values.list) {
  const ports = await SerialTransport.list();
  if (values.json) console.log(JSON.stringify(ports));
  else for (const p of ports) console.log(`${p.path}\t${p.label}`);
  process.exit(0);
}

let protocol: Protocol;
let make: () => Transport;
switch (values.protocol) {
  case 'fds-binary':
  case 'fds-timer':
    if (!values.port) { console.error('Ange --port, t.ex. --port COM3 (lista med --list)'); process.exit(2); }
    protocol = values.protocol === 'fds-binary' ? new FdsBinaryProtocol() : new FdsTimerProtocol();
    make = () => new SerialTransport(values.port!, Number(values.baud));
    break;
  case 'ble':
    protocol = new FdsBleProtocol();
    make = () => new BleTransport(values.name!);
    break;
  case 'sim':
    protocol = new FdsBinaryProtocol();
    make = () => new SimTransport(Number(values.period));
    break;
  default:
    console.error(`Okänt protokoll ${values.protocol}. Välj fds-binary, fds-timer, ble eller sim.`);
    process.exit(2);
}

const link = new ServerLink(values.server!);
link.start();
const bridge = new Bridge(make, protocol, link, { clockId: values.clock! });
process.on('SIGINT', () => { void bridge.stop(); link.stop(); process.exit(0); });
await bridge.start();
