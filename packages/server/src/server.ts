/**
 * HTTP + WebSocket. Serverar webbklienten och pushar läget till alla klienter.
 *
 * Behörighet, lokalt läge (som tidigare):
 *  - Bara anslutningar från den egna datorn (127.0.0.1 eller datorns egen
 *    adress) får vara operatör och brygga.
 *  - Andra datorer är alltid läsare: de ser speaker, resultat och tidsschema,
 *    och servern nekar alla kommandon som ändrar något från dem.
 *
 * Molnläge (opt.auth satt):
 *  - Inloggade tidtagare är operatörer, oavsett dator. Alla andra är läsare.
 *  - Ingen brygga på servern; tidtagarstationen ansluter med tävlingens
 *    stationsnyckel (se station-hub.ts) och skickar klocktiderna.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { App } from './app.js';
import { publicSnapshot, type Snapshot } from './competition.js';
import { COOKIE, parseCookies, sameKey, sessionCookie, type Auth, type Session, type UserRole } from './auth.js';
import type { ClockControl, DisplayControl, StationHub, StationMessage } from './station-hub.js';
import type { Library } from './library.js';
import { DisplayFeed } from './display-feed.js';
import type { BridgeStatus, ClientMessage, Role, ServerMessage } from './protocol.js';
import type { ClockLog } from './clock-log.js';
import type { ClockTime } from './events.js';

export interface ServerOptions {
  /** Port, eller en namngiven pipe (IIS på Windows App Service sätter PORT till en pipe). */
  port: number | string;
  host?: string;
  /** Katalog med byggd webbklient. */
  webRoot?: string;
  /** Startar och styr bryggan; saknas den väljs klockan inte från webben. */
  bridgeManager?: ClockControl;
  /** Flera tävlingar; saknas den finns bara den tävling App har. */
  library?: Library;
  /** Skylten (t.ex. EMIT 2 × 24) via bryggan i skyltläge. */
  displayManager?: DisplayControl;
  /** Molnläge: inloggning krävs för att ändra. */
  auth?: Auth;
  /** Molnläge: tidtagarstationen (klocka och skylt på tidtagardatorn). */
  station?: StationHub;
  /** Klockloggen: alla tider från klockan, en fil per dag. */
  clockLog?: ClockLog;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

interface Client {
  ws: WebSocket; role: Role; local: boolean; session: Session | null; token: string | undefined;
  /** Alpina inställningarna (källobjektet) och om de skickades hela, i senaste 'state' till klienten. */
  sentSetup?: { setup: object; full: boolean } | undefined;
}

/** Webbläsarens Origin måste vara samma värd som servern (skydd mot andra sidor som använder kakan). */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // inte en webbläsare (t.ex. stationen)
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

const isHttps = (req: IncomingMessage) => String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]!.trim() === 'https';
const clientIp = (req: IncomingMessage) => String(req.headers['x-forwarded-for'] ?? '').split(',')[0]!.trim().replace(/:\d+$/, '') || req.socket.remoteAddress || '';

function readJson(req: IncomingMessage, limit = 16_384): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks: Buffer[] = [];
    req.on('data', (d: Buffer) => { size += d.length; if (size > limit) { reject(new Error('För stor förfrågan')); req.destroy(); } else chunks.push(d); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>); } catch { reject(new Error('Felaktig JSON')); } });
    req.on('error', reject);
  });
}

/** Samma dator som servern: loopback, eller datorns egen adress (t.ex. http://192.168.1.10:8080 på servern). */
export function isLocal(req: Pick<IncomingMessage, 'socket'>): boolean {
  const norm = (a: string | undefined) => (a ?? '').replace(/^::ffff:/, '');
  const remote = norm(req.socket.remoteAddress);
  if (remote === '127.0.0.1' || remote === '::1') return true;
  return !!remote && remote === norm(req.socket.localAddress);
}

export function startServer(app: App, opt: ServerOptions): { http: Server; close: () => Promise<void> } {
  const root = opt.webRoot ? resolve(opt.webRoot) : null;
  const auth = opt.auth;
  const http = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (auth) {
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('referrer-policy', 'same-origin');
      if (isHttps(req)) res.setHeader('strict-transport-security', 'max-age=31536000');
    }
    if (url.pathname === '/api/klocklogg' || url.pathname.startsWith('/api/klocklogg/')) {
      clockLogApi(req, res, url.pathname);
      return;
    }
    if (url.pathname.startsWith('/api/') && url.pathname !== '/api/state') {
      await api(req, res, url.pathname);
      return;
    }
    if (url.pathname === '/api/state') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(publicSnapshot(app.comp.snapshot())));
      return;
    }
    if (!root) { res.writeHead(404).end('Webbklienten är inte byggd'); return; }
    let path = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!path.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      if ((await stat(path)).isDirectory()) path = join(path, 'index.html');
    } catch { path = join(root, 'index.html'); } // SPA: okända vägar → index.html
    try {
      const body = await readFile(path);
      res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });

  const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };

  /** Klockloggen: lista dagarna och ladda ner en dag. Bara tidtagardatorn (lokalt) eller inloggade (molnet). */
  function clockLogApi(req: IncomingMessage, res: ServerResponse, path: string): void {
    const ok = auth ? !!auth.fromRequest(req) : isLocal(req);
    if (!ok) { json(res, 403, { error: auth ? 'Logga in först' : 'Klockloggen kan bara hämtas på tidtagardatorn' }); return; }
    const log = opt.clockLog;
    if (!log) { json(res, 404, { error: 'Servern har ingen klocklogg' }); return; }
    if (path === '/api/klocklogg') { json(res, 200, { days: log.days() }); return; }
    const day = decodeURIComponent(path.slice('/api/klocklogg/'.length)).replace(/\.csv$/, '');
    const body = log.read(day);
    if (!body) { json(res, 404, { error: 'Ingen klocklogg för den dagen' }); return; }
    res.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store',
      'content-disposition': `attachment; filename="klocklogg-${day}.csv"`,
    });
    res.end(body);
  }

  /** Ta emot en klocktid: in i tävlingen och i klockloggen (även om tävlingen nekar den). */
  function clockTime(time: ClockTime): { ok: true } | { ok: false; error: string } {
    // Rådata och övriga fält hör bara till klockloggen, inte tävlingens händelselogg.
    const { info: _info, raw: _raw, ...t } = time;
    let outcome: string;
    let result: { ok: true } | { ok: false; error: string };
    try { outcome = app.dispatch({ t: 'impulse', time: t }) ? 'ny' : 'inte använd (dubblett eller mellantid utan åkare)'; result = { ok: true }; }
    catch (err) { outcome = `nekad: ${(err as Error).message}`; result = { ok: false, error: (err as Error).message }; }
    opt.clockLog?.write(time, outcome);
    return result;
  }
  let simSeq = 0;

  /** Inloggning och konton (bara molnläge). */
  async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    if (path === '/api/me') {
      json(res, 200, { cloud: !!auth, user: auth?.fromRequest(req) ?? null });
      return;
    }
    if (!auth) { json(res, 404, { error: 'Finns bara i molnläge' }); return; }
    if (req.method !== 'GET' && (!sameOrigin(req) || !String(req.headers['content-type'] ?? '').startsWith('application/json'))) {
      json(res, 403, { error: 'Nekad' }); return;
    }
    try {
      if (path === '/api/login' && req.method === 'POST') {
        const b = await readJson(req);
        let r;
        try { r = auth.login(String(b.name ?? ''), String(b.password ?? ''), clientIp(req)); }
        catch (err) { await new Promise(ok => setTimeout(ok, 500)); json(res, 401, { error: (err as Error).message }); return; }
        json(res, 200, { user: r.session }, { 'set-cookie': sessionCookie(r.token, isHttps(req)) });
        return;
      }
      if (path === '/api/logout' && req.method === 'POST') {
        json(res, 200, { ok: true }, { 'set-cookie': sessionCookie(null, isHttps(req)) });
        return;
      }
      const me = auth.fromRequest(req);
      if (!me) { json(res, 401, { error: 'Logga in först' }); return; }
      if (path === '/api/password' && req.method === 'POST') {
        const b = await readJson(req);
        auth.login(me.name, String(b.old ?? ''), clientIp(req)); // kontrollera det gamla lösenordet
        auth.setPassword(me.name, String(b.password ?? ''));
        json(res, 200, { ok: true });
        return;
      }
      if (path === '/api/station-key') {
        const lib = opt.library;
        if (!lib) { json(res, 404, { error: 'Ingen tävlingslista' }); return; }
        if (req.method === 'POST') { lib.newStationKey(); opt.station?.kick('Ny stationsnyckel'); }
        json(res, 200, { key: lib.stationKey() });
        return;
      }
      if (path === '/api/users') {
        if (me.role !== 'admin') { json(res, 403, { error: 'Bara admin kan hantera konton' }); return; }
        if (req.method === 'POST') {
          const b = await readJson(req);
          const name = String(b.name ?? '');
          switch (b.op) {
            case 'add': auth.add(name, String(b.password ?? ''), b.role === 'admin' ? 'admin' : 'tidtagare' as UserRole); break;
            case 'remove': auth.remove(name, me.name); break;
            case 'password': auth.setPassword(name, String(b.password ?? '')); break;
            default: throw new Error('Okänd åtgärd');
          }
        }
        json(res, 200, { users: auth.list() });
        return;
      }
      json(res, 404, { error: 'Finns inte' });
    } catch (err) {
      json(res, 400, { error: (err as Error).message });
    }
  }

  const wss = new WebSocketServer({ server: http, path: '/ws' });
  const clients = new Set<Client>();
  /** Får klienten ändra? Lokalt: den egna datorn. Molnet: inloggad (kontot finns kvar). */
  const mayOperate = (c: Client): boolean => (auth ? auth.verify(c.token) !== null : c.local);
  const stationStatus = (): ServerMessage => ({ type: 'station', status: opt.station?.status ?? null });
  let bridge: BridgeStatus | null = null;

  const send = (c: Client, m: ServerMessage) => { if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(m)); };
  // Stationen får bara skyltens bytes; läget och listorna behöver den inte.
  const broadcast = (m: ServerMessage) => {
    const s = JSON.stringify(m);
    for (const c of clients) if (c.ws.readyState === c.ws.OPEN && (c.role !== 'station' || m.type === 'display')) c.ws.send(s);
  };
  const toOperators = (m: ServerMessage) => { for (const c of clients) if (c.role === 'operator') send(c, m); };

  // Operatörerna får hela läget; övriga får det publika (utan dolda U8-tider och personuppgifter).
  // De alpina inställningarna (anmälningarna, ungefär halva läget) skickas bara när de ändrats
  // sedan förra 'state' till samma klient; annars utelämnas de och klienten behåller sina.
  // Varje sorts meddelande byggs en gång per läge, och bara om någon klient behöver det.
  const stateMessages = (s: Snapshot) => {
    let pub: Snapshot | null = null;
    const built = new Map<string, string>();
    return (c: Client): string => {
      const full = c.role === 'operator';
      const setup = s.alpine?.setup;
      const same = !!setup && c.sentSetup?.setup === setup && c.sentSetup.full === full;
      c.sentSetup = setup ? { setup, full } : undefined;
      const key = `${full}/${same}`;
      let m = built.get(key);
      if (m === undefined) {
        const state = full ? s : (pub ??= publicSnapshot(s));
        m = JSON.stringify(same ? { type: 'state', state: { ...state, alpine: { ...state.alpine, setup: undefined } }, sameSetup: true } : { type: 'state', state });
        built.set(key, m);
      }
      return m;
    };
  };
  const sendState = (c: Client) => { if (c.ws.readyState === c.ws.OPEN) c.ws.send(stateMessages(app.comp.snapshot())(c)); };
  app.onChange(() => {
    const msg = stateMessages(app.comp.snapshot());
    for (const c of clients) if (c.ws.readyState === c.ws.OPEN && c.role !== 'station') c.ws.send(msg(c));
  });
  opt.library?.onChange(() => {
    broadcast({ type: 'library', view: opt.library!.view() });
    // Stationsnyckeln hör till den öppna tävlingen: byts tävlingen kopplas stationen bort.
    if (opt.station?.connected && stationKeyFor !== opt.library!.view().open) opt.station.kick('En annan tävling har öppnats');
  });
  /** Tävlingen som den anslutna stationen har nyckel till. */
  let stationKeyFor: string | null = null;
  opt.station?.onChange(() => {
    toOperators(stationStatus());
    toOperators({ type: 'clock-config', config: opt.bridgeManager?.config ?? null });
    toOperators({ type: 'display-config', config: opt.displayManager?.config ?? null });
    if (!opt.station!.connected && bridge) { bridge = { ...bridge, connected: false, message: 'Tidtagarstationen är inte ansluten', updatedAtMs: Date.now() }; broadcast({ type: 'bridge', status: bridge }); }
    display.push(true);
  });

  const display = new DisplayFeed(app, opt.displayManager, broadcast);

  wss.on('connection', (ws, req) => {
    const local = !auth && isLocal(req);
    const token = auth && sameOrigin(req) ? parseCookies(req.headers.cookie)[COOKIE] : undefined;
    const c: Client = { ws, role: 'viewer', local, session: token ? auth!.verify(token) : null, token };
    clients.add(c);
    sendState(c);
    send(c, { type: 'bridge', status: bridge });
    send(c, { type: 'clock-config', config: opt.bridgeManager?.config ?? null });
    send(c, { type: 'library', view: opt.library?.view() ?? null });
    send(c, display.message());
    send(c, { type: 'display-config', config: opt.displayManager?.config ?? null });
    send(c, { type: 'display-mode', mode: display.mode() });

    /** Operatör, och (i molnet) kontot finns kvar. Annars blir klienten läsare. */
    const operator = (x: Client): boolean => {
      if (x.role !== 'operator') return false;
      if (mayOperate(x)) return true;
      x.role = 'viewer';
      send(x, { type: 'access', role: 'viewer', local: x.local, cloud: !!auth, user: null });
      return false;
    };
    ws.on('message', raw => {
      let m: ClientMessage;
      try { m = JSON.parse(String(raw)) as ClientMessage; } catch { return; }
      switch (m.type) {
        case 'hello':
          if (m.role === 'station') {
            const lib = opt.library;
            const ok = !!opt.station && !!lib && sameKey(m.key, lib.stationKey() ?? undefined);
            if (!ok) {
              const why = !opt.station ? 'Servern tar inte emot tidtagarstationer (den kör inte i molnläge)'
                : !lib?.view().open ? 'Ingen tävling är öppen på servern' : 'Fel stationsnyckel för den öppna tävlingen';
              setTimeout(() => { send(c, { type: 'access', role: 'viewer', local: false, cloud: true, user: null, error: why }); ws.close(4401, 'Fel nyckel'); }, 1000);
              break;
            }
            c.role = 'station';
            stationKeyFor = lib!.view().open;
            opt.station!.attach(ws);
            send(c, { type: 'access', role: 'station', local: false, cloud: true, user: null });
            send(c, display.message());
            break;
          }
          if (m.role === 'viewer') c.role = 'viewer';
          else if (m.role === 'bridge' && local) c.role = 'bridge';
          else if (m.role === 'operator' && mayOperate(c)) c.role = 'operator';
          send(c, { type: 'access', role: c.role, local, cloud: !!auth, user: c.role === 'operator' ? c.session : null });
          if (c.role === 'operator') {
            sendState(c);
            if (opt.station) send(c, stationStatus());
            send(c, { type: 'clock-config', config: opt.bridgeManager?.config ?? null });
            send(c, { type: 'display-config', config: opt.displayManager?.config ?? null });
          }
          break;
        case 'ping':
          send(c, { type: 'pong', t0: m.t0, serverMs: Date.now() });
          break;
        case 'cmd': {
          if (!operator(c)) { send(c, { type: 'ack', id: m.id, ok: false, error: 'Endast operatören kan ändra' }); break; }
          if ((m.event as { t: string }).t === 'impulse') { send(c, { type: 'ack', id: m.id, ok: false, error: 'Impulser kommer bara från bryggan' }); break; }
          try { app.dispatch(m.event); send(c, { type: 'ack', id: m.id, ok: true }); }
          catch (err) { send(c, { type: 'ack', id: m.id, ok: false, error: (err as Error).message }); }
          break;
        }
        case 'time':
          if (c.role !== 'bridge' && c.role !== 'station') { send(c, { type: 'ack', id: m.id, ok: false, error: 'Inte brygga' }); break; }
          send(c, { type: 'ack', id: m.id, ...clockTime(m.time) });
          break;
        case 'sim-impulse': {
          // Manuell klocksimulering: tangenterna 1–4 i tidtagningen ger en impuls på kanal 1–4.
          if (!operator(c)) { send(c, { type: 'ack', id: m.id, ok: false, error: 'Endast operatören kan ändra' }); break; }
          if (opt.bridgeManager?.config?.protocol !== 'manual') { send(c, { type: 'ack', id: m.id, ok: false, error: 'Välj klockan "Ingen – manuell simulering" först' }); break; }
          if (!Number.isInteger(m.channel) || m.channel < 1 || m.channel > 99 || !Number.isFinite(m.stampUs)) { send(c, { type: 'ack', id: m.id, ok: false, error: 'Felaktig simulerad impuls' }); break; }
          const time: ClockTime = {
            stampUs: Math.round(m.stampUs), channel: m.channel, seq: ++simSeq, manual: false, recalled: false,
            receivedAtMs: Date.now(), source: 'manuell-simulering', info: { simulerad: true },
          };
          send(c, { type: 'ack', id: m.id, ...clockTime(time) });
          break;
        }
        case 'clock-config': {
          const bm = opt.bridgeManager;
          if (!operator(c) || !bm) { send(c, { type: 'ack', id: m.id, ok: false, error: bm ? 'Endast operatören kan ändra' : 'Servern styr inte bryggan' }); break; }
          bm.apply(m.config).then(
            () => {
              // Nya kanaler gäller också den öppna tävlingen, om den har startat.
              const s = app.comp.snapshot();
              const ch = bm.config?.channels;
              if (m.config.channels && ch && s.classes.length && !s.readonly && JSON.stringify(ch) !== JSON.stringify(s.channels)) {
                try { app.dispatch({ t: 'channels', channels: ch }); }
                catch (err) { send(c, { type: 'ack', id: m.id, ok: false, error: (err as Error).message }); return; }
              }
              send(c, { type: 'ack', id: m.id, ok: true }); broadcast({ type: 'clock-config', config: bm.config });
            },
            err => send(c, { type: 'ack', id: m.id, ok: false, error: (err as Error).message }),
          );
          break;
        }
        case 'library': {
          const lib = opt.library;
          if (!operator(c) || !lib) { send(c, { type: 'ack', id: m.id, ok: false, error: lib ? 'Endast operatören kan ändra' : 'Servern har ingen tävlingslista' }); break; }
          try { lib.apply(m.action); send(c, { type: 'ack', id: m.id, ok: true }); }
          catch (err) { send(c, { type: 'ack', id: m.id, ok: false, error: (err as Error).message }); }
          break;
        }
        case 'display-config': {
          const dm = opt.displayManager;
          if (!operator(c) || !dm) { send(c, { type: 'ack', id: m.id, ok: false, error: dm ? 'Endast operatören kan ändra' : 'Servern styr inte skylten' }); break; }
          dm.apply(m.config).then(
            () => { send(c, { type: 'ack', id: m.id, ok: true }); broadcast({ type: 'display-config', config: dm.config }); display.push(true); },
            err => send(c, { type: 'ack', id: m.id, ok: false, error: (err as Error).message }),
          );
          break;
        }
        case 'display-mode': {
          if (!operator(c)) { send(c, { type: 'ack', id: m.id, ok: false, error: 'Endast operatören kan ändra' }); break; }
          display.setMode(m.mode);
          broadcast({ type: 'display-mode', mode: display.mode() });
          display.push();
          send(c, { type: 'ack', id: m.id, ok: true });
          break;
        }
        case 'display-motion': {
          if (!operator(c)) { send(c, { type: 'ack', id: m.id, ok: false, error: 'Endast operatören kan ändra' }); break; }
          display.startMotion(typeof m.minutes === 'number' ? m.minutes : null);
          display.push();
          send(c, { type: 'ack', id: m.id, ok: true });
          break;
        }
        case 'display-test': {
          if (!operator(c)) { send(c, { type: 'ack', id: m.id, ok: false, error: 'Endast operatören kan ändra' }); break; }
          display.showTest(m.lines, m.pattern);
          display.push();
          send(c, { type: 'ack', id: m.id, ok: true });
          break;
        }
        case 'list-ports': {
          const bm = opt.bridgeManager;
          if (!operator(c)) { send(c, { type: 'ports', id: m.id, ports: [], error: 'Endast operatören' }); break; }
          if (!bm) { send(c, { type: 'ports', id: m.id, ports: [], error: 'Servern styr inte bryggan' }); break; }
          bm.listPorts().then(
            ports => send(c, { type: 'ports', id: m.id, ports }),
            err => send(c, { type: 'ports', id: m.id, ports: [], error: (err as Error).message }),
          );
          break;
        }
        case 'station-config':
        case 'station-reply':
          if (c.role === 'station') opt.station!.handle(m as StationMessage);
          break;
        case 'bridge-status':
          if (c.role !== 'bridge' && c.role !== 'station') break;
          bridge = m.status;
          broadcast({ type: 'bridge', status: bridge });
          break;
      }
    });
    ws.on('close', () => {
      clients.delete(c);
      if (c.role === 'station') opt.station!.detach(ws);
      if (c.role === 'bridge' && bridge) {
        bridge = { ...bridge, connected: false, message: 'Bryggan har kopplats från', updatedAtMs: Date.now() };
        broadcast({ type: 'bridge', status: bridge });
      }
    });
  });

  if (typeof opt.port === 'string' && !/^\d+$/.test(opt.port)) http.listen(opt.port);
  else http.listen(Number(opt.port), opt.host ?? '0.0.0.0');
  return {
    http,
    close: () => new Promise<void>(r => { display.close(); for (const c of clients) c.ws.terminate(); wss.close(); http.close(() => r()); }),
  };
}
