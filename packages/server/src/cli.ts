#!/usr/bin/env node
/**
 * Starta tävlingsservern.
 *
 * Lokalt läge (som tidigare, tidtagardatorn är server):
 *   psl-server --data ./data/tavling.db --port 8080 --web ../web/dist [--open]
 *   Bryggan startas av servern om den hittas (bredvid servern som bridge.mjs,
 *   eller i packages/bridge/dist). Klockans anslutning väljs i webbläsaren.
 *
 * Molnläge (servern i t.ex. Azure App Service):
 *   psl-server --cloud --web ./web
 *   Miljövariabler:
 *     PORT                  porten (Azure sätter den)
 *     PSL_DATA              datamappen (standard $HOME/data, i Azure /home/data)
 *     PSL_ADMIN_PASSWORD    lösenordet för kontot admin
 *     PSL_SESSION_SECRET    valfri; annars skapas en nyckel i datamappen
 *     PSL_BACKUP_URL        valfri; SAS-adress till en Blob-container för kopior
 *
 * Tidtagarstation (på tidtagardatorn när servern ligger i molnet):
 *   psl-server --station [--url https://psl.example.se] [--key ABCD-EFGH-...]
 *   Saknas adress eller nyckel frågar programmet och sparar svaren i station.json.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { useAsyncConsole } from './async-console.js';
import { App } from './app.js';
import { Auth } from './auth.js';
import { BlobBackup } from './blob.js';
import { BridgeManager } from './bridge-manager.js';
import { DisplayManager } from './display-manager.js';
import { Library } from './library.js';
import { startServer } from './server.js';
import { ClockLog } from './clock-log.js';
import { Station } from './station.js';
import { StationHub } from './station-hub.js';
import { EventStore } from './store.js';

// Konsolen får inte kunna stoppa programmet (markeringsläge i Windows).
useAsyncConsole();

const VERSION = process.env.PSL_VERSION ?? 'dev';

// allowPositionals: iisnode (App Service på Windows) startar med skriptets sökväg som argument.
const { values } = parseArgs({
  allowPositionals: true,
  options: {
    data: { type: 'string' },
    port: { type: 'string' },
    web: { type: 'string' },
    bridge: { type: 'string' },
    'no-bridge': { type: 'boolean', default: false },
    open: { type: 'boolean', default: false },
    cloud: { type: 'boolean', default: false },
    station: { type: 'boolean', default: false },
    url: { type: 'string' },
    key: { type: 'string' },
  },
});

const here = dirname(fileURLToPath(import.meta.url));
const findBridge = () => [values.bridge, join(here, 'bridge.mjs'), resolve(here, '../../bridge/dist/cli.js')].find(p => p && existsSync(p));

if (values.station) await runStation();
else if (values.cloud || process.env.PSL_MODE === 'cloud') await runCloud();
else runLocal();

// ---------------------------------------------------------------------------

function runLocal(): void {
  const dataFile = resolve(values.data ?? 'data/tavling.db');
  const dataDir = dirname(dataFile);
  mkdirSync(dataDir, { recursive: true });

  const app = new App(null);
  // Tävlingarna ligger i datamappen; en äldre ensam tävlingsfil (--data) läggs in i listan.
  const library = new Library(dataDir, app, dataFile);
  const port = Number(values.port ?? '8080');

  let bridgeManager: BridgeManager | undefined;
  let displayManager: DisplayManager | undefined;
  if (!values['no-bridge']) {
    const script = findBridge();
    if (script) {
      bridgeManager = new BridgeManager(script, join(dataDir, 'installningar.json'), `ws://127.0.0.1:${port}/ws`);
      displayManager = new DisplayManager(script, join(dataDir, 'skylt.json'), `ws://127.0.0.1:${port}/ws`);
    }
    else console.log('Hittar inte bryggan; starta den separat med psl-bridge.');
  }

  const srv = startServer(app, {
    port,
    ...(values.web ? { webRoot: values.web } : {}),
    ...(bridgeManager ? { bridgeManager } : {}),
    ...(displayManager ? { displayManager } : {}),
    library,
    clockLog: new ClockLog(join(dataDir, 'klocklogg')),
  });

  srv.http.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') console.error(`Port ${port} används redan. Kör AlpinTiming redan i ett annat fönster?`);
    else console.error(err);
    process.exit(1);
  });

  srv.http.on('listening', () => {
    const addrs = Object.values(networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a!.address);
    const v = library.view();
    const open = v.list.find(c => c.id === v.open);
    console.log(`AlpinTiming: ${v.list.length} tävlingar i ${dataDir}. ${open ? `Öppen: ${open.name}` : 'Ingen tävling öppen.'}`);
    console.log(`  Tidtagning (den här datorn): http://localhost:${port}/`);
    for (const a of addrs) {
      console.log(`  Speaker, resultat, schema:   http://${a}:${port}/#/speaker  (andra datorer kan bara läsa)`);
    }
    console.log('Stäng det här fönstret för att avsluta.');
    bridgeManager?.start();
    displayManager?.start();
    if (values.open) openBrowser(`http://localhost:${port}/`);
  });

  const shutdown = async () => { await bridgeManager?.stop(); await displayManager?.stop(); await srv.close(); library.closeAll(); process.exit(0); };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

// ---------------------------------------------------------------------------

async function runCloud(): Promise<void> {
  // Skyltens klocka visar serverns tid på dygnet; molnet går annars i UTC.
  process.env.TZ ??= 'Europe/Stockholm';
  const dataDir = resolve(values.data ?? process.env.PSL_DATA ?? join(process.env.HOME ?? homedir(), 'data'));
  mkdirSync(dataDir, { recursive: true });
  // /home i App Service är en nätverksdisk: lås filen en gång och använd inget delat minne.
  EventStore.exclusive = true;

  let blob: BlobBackup | null = null;
  if (process.env.PSL_BACKUP_URL) {
    blob = new BlobBackup(process.env.PSL_BACKUP_URL);
    try {
      const n = await blob.restoreIfEmpty(dataDir);
      if (n) console.log(`Återställde ${n} tävlingar från Azure Blob.`);
    } catch (err) { console.error(`Kunde inte läsa säkerhetskopiorna i Azure Blob: ${(err as Error).message}`); }
  } else console.log('PSL_BACKUP_URL saknas: inga kopior till Azure Blob (bara lokala kopior i datamappen).');

  const auth = new Auth(dataDir, {
    ...(process.env.PSL_ADMIN_PASSWORD ? { adminPassword: process.env.PSL_ADMIN_PASSWORD } : {}),
    ...(process.env.PSL_SESSION_SECRET ? { sessionSecret: process.env.PSL_SESSION_SECRET } : {}),
  });
  if (!auth.hasUsers) console.error('Inga konton finns. Sätt miljövariabeln PSL_ADMIN_PASSWORD (appinställning i Azure) och starta om.');

  const app = new App(null);
  const library = new Library(dataDir, app);
  if (blob) {
    const b = blob;
    library.onBackup = (info, file) => void b.backupCompetition(info.id, file, library.indexFile);
  }
  const station = new StationHub(dataDir);
  const port = values.port ?? process.env.PORT ?? '8080';
  const web = values.web ?? [join(here, '..', 'web'), join(here, 'web'), resolve(here, '../../web/dist')].find(p => existsSync(join(p, 'index.html')));

  const srv = startServer(app, {
    port,
    ...(web ? { webRoot: web } : {}),
    bridgeManager: station.clock,
    displayManager: station.display,
    library,
    auth,
    station,
    clockLog: new ClockLog(join(dataDir, 'klocklogg')),
  });
  srv.http.on('error', err => { console.error(err); process.exit(1); });
  srv.http.on('listening', () => {
    console.log(`AlpinTiming ${VERSION} i molnläge på ${port}. Data i ${dataDir}. Webb: ${web ?? 'saknas'}`);
  });

  const shutdown = async () => {
    library.backupNow();
    await srv.close(); library.closeAll();
    // Låt sista uppladdningen bli klar (högst 10 s).
    if (blob) await Promise.race([blob.upload('tavlingar.json', library.indexFile, 'application/json'), new Promise(r => setTimeout(r, 10_000))]);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

// ---------------------------------------------------------------------------

async function runStation(): Promise<void> {
  const dataDir = resolve(values.data ? dirname(values.data) : 'data');
  mkdirSync(dataDir, { recursive: true });
  const cfgPath = join(dataDir, 'station.json');
  const saved = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, 'utf8')) as { url?: string; key?: string } : {};
  let url = values.url ?? saved.url ?? '';
  let key = values.key ?? saved.key ?? '';

  if (!values.url || !values.key) {
    // Fråga, med det sparade som förval (Enter behåller det).
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log('Tidtagarstation: klocka och skylt på den här datorn, tävlingen i molnet.');
    console.log('Stationsnyckeln står under Klocka och skylt när du är inloggad på webbplatsen.\n');
    url = (await rl.question(`Webbplatsens adress${url ? ` [${url}]` : ' (t.ex. https://psl.sundsvallsslalomklubb.se)'}: `)).trim() || url;
    key = (await rl.question(`Stationsnyckel${key ? ` [${key}]` : ''}: `)).trim() || key;
    rl.close();
  }
  if (!url || !key) { console.error('Både adress och nyckel behövs.'); process.exit(2); }
  writeFileSync(cfgPath, JSON.stringify({ url, key }, null, 2));

  const st = new Station({ cloudUrl: url, key, dataDir, bridgeScript: findBridge() ?? null, version: VERSION, localPort: Number(values.port ?? '8080') });
  await st.start();
  console.log(`\nTidtagarstationen kör. Klocka och skylt ställs in på ${url} under Klocka och skylt.`);
  console.log('Stäng det här fönstret för att avsluta.\n');
  const shutdown = async () => { await st.stop(); process.exit(0); };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }).unref(); } catch { /* öppna själv */ }
}
