#!/usr/bin/env node
/**
 * Starta tävlingsservern.
 *
 *   psl-server --data ./data/tavling.db --port 8080 --web ../web/dist [--open]
 *
 * Bryggan startas av servern om den hittas (bredvid servern som bridge.mjs,
 * eller i packages/bridge/dist). Klockans anslutning väljs i webbläsaren.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { App } from './app.js';
import { BridgeManager } from './bridge-manager.js';
import { DisplayManager } from './display-manager.js';
import { Library } from './library.js';
import { startServer } from './server.js';

const { values } = parseArgs({
  options: {
    data: { type: 'string', default: 'data/tavling.db' },
    port: { type: 'string', default: '8080' },
    web: { type: 'string' },
    token: { type: 'string' },
    bridge: { type: 'string' },
    'no-bridge': { type: 'boolean', default: false },
    open: { type: 'boolean', default: false },
  },
});

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = dirname(resolve(values.data!));
mkdirSync(dataDir, { recursive: true });

const app = new App(null);
// Tävlingarna ligger i datamappen; en äldre ensam tävlingsfil (--data) läggs in i listan.
const library = new Library(dataDir, app, resolve(values.data!));
const token = values.token ?? randomBytes(4).toString('hex');
const port = Number(values.port);

let bridgeManager: BridgeManager | undefined;
let displayManager: DisplayManager | undefined;
if (!values['no-bridge']) {
  const script = [values.bridge, join(here, 'bridge.mjs'), resolve(here, '../../bridge/dist/cli.js')].find(p => p && existsSync(p));
  if (script) {
    bridgeManager = new BridgeManager(script, join(dataDir, 'installningar.json'), `ws://127.0.0.1:${port}/ws`);
    displayManager = new DisplayManager(script, join(dataDir, 'skylt.json'), `ws://127.0.0.1:${port}/ws`);
  }
  else console.log('Hittar inte bryggan; starta den separat med psl-bridge.');
}

const srv = startServer(app, {
  port, operatorToken: token,
  ...(values.web ? { webRoot: values.web } : {}),
  ...(bridgeManager ? { bridgeManager } : {}),
  ...(displayManager ? { displayManager } : {}),
  library,
});

srv.http.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') console.error(`Port ${port} används redan. Kör PSL-tid redan i ett annat fönster?`);
  else console.error(err);
  process.exit(1);
});

srv.http.on('listening', () => {
  const addrs = Object.values(networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a!.address);
  const v = library.view();
  const open = v.list.find(c => c.id === v.open);
  console.log(`PSL-tid: ${v.list.length} tävlingar i ${dataDir}. ${open ? `Öppen: ${open.name}` : 'Ingen tävling öppen.'}`);
  console.log(`  Tidtagning (den här datorn): http://localhost:${port}/`);
  for (const a of addrs) {
    console.log(`  Speaker och resultat:        http://${a}:${port}/#/speaker`);
    console.log(`  Operatör på annan dator:     http://${a}:${port}/?token=${token}`);
  }
  console.log('Stäng det här fönstret för att avsluta.');
  bridgeManager?.start();
  displayManager?.start();
  if (values.open) openBrowser(`http://localhost:${port}/`);
});

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }).unref(); } catch { /* öppna själv */ }
}

const shutdown = async () => { await bridgeManager?.stop(); await displayManager?.stop(); await srv.close(); library.closeAll(); process.exit(0); };
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
