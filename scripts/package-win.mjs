/**
 * Bygger ett färdigt paket för Windows: en zip som packas upp och startas
 * med "Starta PSL-tid.cmd". Node.js följer med, inget behöver installeras.
 *
 *   npm run package:win
 *
 * Resultat: release/PSL-tid-<version>-win-x64.zip
 * Fungerar på Windows, Linux och macOS (allt i JavaScript, inga zip-verktyg).
 */
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const NODE_VERSION = process.env.PSL_NODE_VERSION ?? '22.23.5';
const name = `PSL-tid-${pkg.version}-win-x64`;
const out = join(root, 'release', name);
const cache = join(root, '.cache');

const step = m => console.log(`\n▸ ${m}`);

step('Bygger TypeScript och webbklienten');
execSync('npm run build', { cwd: root, stdio: 'inherit' });

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'app'), { recursive: true });

step('Paketerar server och brygga');
// ws m.fl. använder require(); ge ESM-paketet en riktig require.
const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" };
const common = { bundle: true, platform: 'node', format: 'esm', target: 'node22', banner, logLevel: 'warning', external: ['bufferutil', 'utf-8-validate'] };
await build({ ...common, entryPoints: [join(root, 'packages/server/dist/cli.js')], outfile: join(out, 'app/server.mjs') });
await build({ ...common, entryPoints: [join(root, 'packages/bridge/dist/cli.js')], outfile: join(out, 'app/bridge.mjs'), external: [...common.external, 'serialport', '@stoprocent/noble'] });

step('Installerar drivrutinsmoduler för Windows (serialport, BLE)');
const bridgePkg = JSON.parse(readFileSync(join(root, 'packages/bridge/package.json'), 'utf8'));
writeFileSync(join(out, 'app/package.json'), JSON.stringify({
  name: 'psl-tid-app', private: true, type: 'module',
  dependencies: { serialport: bridgePkg.dependencies.serialport, '@stoprocent/noble': bridgePkg.optionalDependencies['@stoprocent/noble'] },
}, null, 2));
// --omit=optional: Linux-delarna av BLE (bluetooth-hci-socket, usb) behövs inte på Windows.
execSync('npm install --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund --os=win32 --cpu=x64', { cwd: join(out, 'app'), stdio: 'inherit' });
rmSync(join(out, 'app/package-lock.json'), { force: true });
// Behåll bara förbyggda binärer för win32-x64.
const prune = dir => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (!statSync(p).isDirectory()) continue;
    if (e === 'prebuilds') { for (const plat of readdirSync(p)) if (plat !== 'win32-x64') rmSync(join(p, plat), { recursive: true, force: true }); }
    else prune(p);
  }
};
prune(join(out, 'app/node_modules'));

// Behåll bara paket som behövs när programmet körs. patch-package (ett
// installationsverktyg som noble listar) drar in ett 40-tal paket i onödan.
// Färre filer gör zip-filen mindre och uppackningen i Utforskaren säkrare.
const SKIP = new Set(['patch-package']);
const appDir = join(out, 'app');
const keep = new Set();
const resolvePkg = (name, from) => {
  for (let d = from; d.startsWith(appDir); d = dirname(d)) {
    const p = join(d, 'node_modules', name);
    if (existsSync(join(p, 'package.json'))) return p;
    if (d === appDir) break;
  }
  return null;
};
const visit = dir => {
  if (keep.has(dir)) return;
  keep.add(dir);
  const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  for (const dep of Object.keys(pj.dependencies ?? {})) {
    if (SKIP.has(dep)) continue;
    const p = resolvePkg(dep, dir);
    if (p) visit(p);
  }
};
for (const dep of ['serialport', '@stoprocent/noble']) visit(resolvePkg(dep, appDir));
const sweep = nm => {
  if (!existsSync(nm)) return;
  for (const e of readdirSync(nm)) {
    const dirs = e.startsWith('@') ? readdirSync(join(nm, e)).map(x => join(nm, e, x)) : [join(nm, e)];
    for (const d of dirs) {
      if (!statSync(d).isDirectory() || e === '.bin') { rmSync(d, { recursive: true, force: true }); continue; }
      if (!keep.has(d)) rmSync(d, { recursive: true, force: true });
      else sweep(join(d, 'node_modules'));
    }
    if (e.startsWith('@') && existsSync(join(nm, e)) && readdirSync(join(nm, e)).length === 0) rmSync(join(nm, e), { recursive: true });
  }
};
sweep(join(appDir, 'node_modules'));
// Typer, källkartor och dokumentation behövs inte för att köra.
const strip = dir => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { if (['test', 'tests', 'docs', 'example', 'examples', '.github'].includes(e) && !p.includes('prebuilds')) rmSync(p, { recursive: true, force: true }); else strip(p); }
    else if (/\.(d\.ts|map|md|markdown|ts|cc|cpp|h|gyp|gypi)$/i.test(e) && !/^license/i.test(e)) rmSync(p, { force: true });
  }
};
strip(join(appDir, 'node_modules'));
for (const d of keep) {
  const pj = JSON.parse(readFileSync(join(d, 'package.json'), 'utf8'));
  const main = join(d, pj.main ?? 'index.js');
  if (![main, `${main}.js`, join(main, 'index.js')].some(existsSync)) throw new Error(`Saknar ${relative(appDir, main)} efter rensning`);
}

step(`Hämtar Node.js ${NODE_VERSION} för Windows`);
mkdirSync(cache, { recursive: true });
const nodeZip = join(cache, `node-v${NODE_VERSION}-win-x64.zip`);
if (!existsSync(nodeZip)) {
  const res = await fetch(`https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-win-x64.zip`);
  if (!res.ok) throw new Error(`Kunde inte hämta Node.js: HTTP ${res.status}`);
  writeFileSync(nodeZip, Buffer.from(await res.arrayBuffer()));
}
const wanted = `node-v${NODE_VERSION}-win-x64/node.exe`;
const files = unzipSync(readFileSync(nodeZip), { filter: f => f.name === wanted || f.name.endsWith('/LICENSE') && f.name.split('/').length === 2 });
mkdirSync(join(out, 'node'), { recursive: true });
for (const [f, data] of Object.entries(files)) writeFileSync(join(out, 'node', f.split('/').pop()), data);
if (!existsSync(join(out, 'node/node.exe'))) throw new Error('node.exe saknas i zip-filen');

step('Kopierar webbklient, exempel och startfil');
cpSync(join(root, 'packages/web/dist'), join(out, 'web'), { recursive: true });
cpSync(join(root, 'exempel'), join(out, 'exempel'), { recursive: true });
for (const f of readdirSync(join(root, 'packaging'))) {
  const text = readFileSync(join(root, 'packaging', f), 'utf8').replace(/\r?\n/g, '\r\n'); // Windows-radslut
  writeFileSync(join(out, f), f.endsWith('.txt') ? '\uFEFF' + text : text);
}
mkdirSync(join(out, 'data'), { recursive: true });
writeFileSync(join(out, 'data', 'LÄS MIG.txt'), '\uFEFFHär sparas tävlingarna. Ta en kopia av mappen efter tävlingen.\r\n');
writeFileSync(join(out, 'VERSION.txt'), `PSL-tid ${pkg.version}\r\nNode.js ${NODE_VERSION}\r\nByggd ${new Date().toISOString()}\r\n`);

step('Packar zip');
const tree = {};
const walk = dir => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p);
    else tree[`${name}/${relative(out, p).split('\\').join('/')}`] = readFileSync(p);
  }
};
walk(out);
const zipPath = join(root, 'release', `${name}.zip`);
writeFileSync(zipPath, zipSync(tree, { level: 6 }));
console.log(`\nKlart: ${relative(root, zipPath)} (${(statSync(zipPath).size / 1e6).toFixed(1)} MB)`);
