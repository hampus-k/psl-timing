/**
 * Bygger paketet för molnet (Azure App Service, Node 22 eller 24):
 *
 *   npm run package:azure
 *
 * Resultat: release/PSL-tid-<version>-azure.zip med
 *   server.mjs     servern i en fil (ws ingår, inga node_modules)
 *   web/           webbklienten
 *   package.json   "npm start" startar i molnläge
 *   web.config     för App Service på Windows (iisnode); ignoreras på Linux
 *   iisnode.cjs    startfil för iisnode (laddar server.mjs)
 *
 * Bryggan och serialport behövs inte i molnet: klockan sitter på
 * tidtagardatorn (Starta tidtagarstation.cmd i Windows-paketet).
 */
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const name = `PSL-tid-${pkg.version}-azure`;
const out = join(root, 'release', name);

if (!process.argv.includes('--no-build')) execSync('npm run build', { cwd: root, stdio: 'inherit' });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" };
await build({
  bundle: true, platform: 'node', format: 'esm', target: 'node22', banner, logLevel: 'warning',
  external: ['bufferutil', 'utf-8-validate'],
  define: { 'process.env.PSL_VERSION': JSON.stringify(pkg.version) },
  entryPoints: [join(root, 'packages/server/dist/cli.js')], outfile: join(out, 'server.mjs'),
});
cpSync(join(root, 'packages/web/dist'), join(out, 'web'), { recursive: true });

writeFileSync(join(out, 'package.json'), JSON.stringify({
  name: 'psl-tid-moln', version: pkg.version, private: true, type: 'module',
  scripts: { start: 'node --no-warnings server.mjs --cloud' },
  engines: { node: '>=22.13' },
}, null, 2));

// Windows App Service: iisnode kan inte starta en ES-modul direkt.
writeFileSync(join(out, 'iisnode.cjs'), `// Startfil för iisnode (App Service på Windows). PORT är en namngiven pipe.
process.env.PSL_MODE = 'cloud';
import('./server.mjs');
`);
writeFileSync(join(out, 'web.config'), `<?xml version="1.0" encoding="utf-8"?>
<!-- App Service på Windows: IIS skickar allt till Node via iisnode. På Linux används inte filen. -->
<configuration>
  <system.webServer>
    <!-- Node sköter WebSocket själv; IIS:s egen WebSocket-modul måste vara av. -->
    <webSocket enabled="false" />
    <handlers>
      <add name="iisnode" path="iisnode.cjs" verb="*" modules="iisnode" />
    </handlers>
    <rewrite>
      <rules>
        <rule name="psl" stopProcessing="true">
          <match url=".*" />
          <action type="Rewrite" url="iisnode.cjs" />
        </rule>
      </rules>
    </rewrite>
    <!-- Låt serverns egna svar (t.ex. 401 vid fel lösenord) gå igenom oförändrade. -->
    <httpErrors existingResponse="PassThrough" />
    <!-- En process: tävlingens läge finns i minnet. Starta inte om när datafiler ändras. -->
    <iisnode nodeProcessCountPerApplication="1" loggingEnabled="true" watchedFiles="web.config;iisnode.cjs;server.mjs" />
  </system.webServer>
</configuration>
`);
writeFileSync(join(out, 'VERSION.txt'), `PSL-tid ${pkg.version} (molnet)\nByggd ${new Date().toISOString()}\n`);

// Zip utan toppmapp: App Service packar upp den direkt i wwwroot.
const tree = {};
const walk = dir => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p);
    else tree[relative(out, p).split('\\').join('/')] = readFileSync(p);
  }
};
walk(out);
const zipPath = join(root, 'release', `${name}.zip`);
writeFileSync(zipPath, zipSync(tree, { level: 6 }));
console.log(`Klart: ${relative(root, zipPath)} (${(statSync(zipPath).size / 1e6).toFixed(1)} MB)`);
