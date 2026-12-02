#!/usr/bin/env node
/**
 * Starta tävlingsservern.
 *
 *   psl-server --data ./data/tavling.db --port 8080 --web ../web/dist
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { networkInterfaces } from 'node:os';
import { parseArgs } from 'node:util';
import { App } from './app.js';
import { EventStore } from './store.js';
import { startServer } from './server.js';

const { values } = parseArgs({
  options: {
    data: { type: 'string', default: 'data/tavling.db' },
    port: { type: 'string', default: '8080' },
    web: { type: 'string' },
    token: { type: 'string' },
  },
});

mkdirSync(dirname(values.data!), { recursive: true });
const store = new EventStore(values.data!);
const app = new App(store);
const token = values.token ?? randomBytes(4).toString('hex');
const port = Number(values.port);
startServer(app, { port, operatorToken: token, ...(values.web ? { webRoot: values.web } : {}) });

const addrs = Object.values(networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a!.address);
console.log(`PSL-tidtagning: ${store.count()} händelser inlästa från ${values.data}`);
console.log(`  På den här datorn:     http://localhost:${port}/`);
for (const a of addrs) {
  console.log(`  Läsare i nätverket:    http://${a}:${port}/`);
  console.log(`  Operatör i nätverket:  http://${a}:${port}/?token=${token}`);
}
