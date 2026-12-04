/**
 * HTTP + WebSocket. Serverar webbklienten och pushar läget till alla klienter.
 *
 * Behörighet (enkel, för lokalt nätverk):
 *  - Bara anslutningar från den egna datorn (127.0.0.1 eller datorns egen
 *    adress) får vara operatör och brygga.
 *  - Andra datorer är alltid läsare: de ser speaker, resultat och tidsschema,
 *    och servern nekar alla kommandon som ändrar något från dem.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { App } from './app.js';
import type { BridgeManager } from './bridge-manager.js';
import type { Library } from './library.js';
import { DEFAULT_DISPLAY, DEFAULT_MODE, clockText, contentRows, displayBytes, type DisplayContent, type DisplayManager, type DisplayMode } from './display-manager.js';
import { displayRows, rowsToLines, DISPLAY_WIDTH, type DisplayRows } from './display.js';
import type { BridgeStatus, ClientMessage, Role, ServerMessage } from './protocol.js';

export interface ServerOptions {
  port: number;
  host?: string;
  /** Katalog med byggd webbklient. */
  webRoot?: string;
  /** Nyckel för operatörer på andra datorer. */
  /** Startar och styr bryggan; saknas den väljs klockan inte från webben. */
  bridgeManager?: BridgeManager;
  /** Flera tävlingar; saknas den finns bara den tävling App har. */
  library?: Library;
  /** Skylten (t.ex. EMIT 2 × 24) via bryggan i skyltläge. */
  displayManager?: DisplayManager;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

interface Client { ws: WebSocket; role: Role; local: boolean }

/** Samma dator som servern: loopback, eller datorns egen adress (t.ex. http://192.168.1.10:8080 på servern). */
export function isLocal(req: Pick<IncomingMessage, 'socket'>): boolean {
  const norm = (a: string | undefined) => (a ?? '').replace(/^::ffff:/, '');
  const remote = norm(req.socket.remoteAddress);
  if (remote === '127.0.0.1' || remote === '::1') return true;
  return !!remote && remote === norm(req.socket.localAddress);
}

export function startServer(app: App, opt: ServerOptions): { http: Server; close: () => Promise<void> } {
  const root = opt.webRoot ? resolve(opt.webRoot) : null;
  const http = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/api/state') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(app.comp.snapshot()));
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

  const wss = new WebSocketServer({ server: http, path: '/ws' });
  const clients = new Set<Client>();
  let bridge: BridgeStatus | null = null;

  const send = (c: Client, m: ServerMessage) => { if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(m)); };
  const broadcast = (m: ServerMessage) => { const s = JSON.stringify(m); for (const c of clients) if (c.ws.readyState === c.ws.OPEN) c.ws.send(s); };

  app.onChange(() => broadcast({ type: 'state', state: app.comp.snapshot() }));
  opt.library?.onChange(() => broadcast({ type: 'library', view: opt.library!.view() }));

  // Skylten: rader från läget, eller en testtext en stund.
  let test: { lines: [string, string]; until: number; pattern?: 'alla' } | null = null;
  let lastDisplay = '';
  let memMode: DisplayMode = { ...DEFAULT_MODE };
  const displayMode = (): DisplayMode => opt.displayManager?.mode ?? memMode;
  /**
   * Klockan på skylten: datorns tid, eller tidtagarklockans (samma tid som
   * tiderna, tid på dygnet i µs) om den valts och är ansluten.
   */
  const clockHms = (): string => {
    const off = displayMode().clock === 'tidtagarklocka' ? app.comp.snapshot().clockOffsetUs : null;
    let us: number;
    if (off !== null && off !== undefined) us = Date.now() * 1000 + off;
    else { const d = new Date(); us = ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1e6; }
    const s = Math.floor((((us % 86_400e6) + 86_400e6) % 86_400e6) / 1e6);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
  };
  const displayMsg = (): ServerMessage => {
    const cfg = opt.displayManager?.config ?? DEFAULT_DISPLAY;
    const make = (content: DisplayContent, isTest: boolean): ServerMessage => {
      const rows = contentRows(content);
      return { type: 'display', rows, lines: rowsToLines(rows), bytes: displayBytes(cfg, content), protocol: cfg.protocol, test: isTest, ...(content.kind === 'all' ? { pattern: 'alla' as const } : {}) };
    };
    if (test && Date.now() < test.until) {
      return make(test.pattern === 'alla' ? { kind: 'all' } : { kind: 'rows', rows: [{ left: test.lines[0], right: '' }, { left: test.lines[1], right: '' }] }, true);
    }
    test = null;
    const mode = displayMode();
    switch (mode.mode) {
      case 'klocka': return make({ kind: 'clock', text: clockText(clockHms()) }, false);
      case 'text': return make({ kind: 'rows', rows: [{ left: mode.text[0], right: '' }, { left: mode.text[1], right: '' }] }, false);
      case 'slackt': return make({ kind: 'blank' }, false);
      default: return make({ kind: 'rows', rows: displayRows(app.comp.snapshot(), { preStart: mode.preStart }) }, false);
    }
  };
  const pushDisplay = () => {
    const m = displayMsg();
    const key = JSON.stringify(m);
    if (key === lastDisplay) return;
    lastDisplay = key;
    broadcast(m);
  };
  app.onChange(pushDisplay);
  // Klockan och testtextens slut behöver en uppdatering varje sekund.
  const displayTimer = setInterval(() => { if ((test && Date.now() >= test.until) || displayMode().mode === 'klocka') pushDisplay(); }, 250);

  wss.on('connection', (ws, req) => {
    const local = isLocal(req);
    const c: Client = { ws, role: 'viewer', local };
    clients.add(c);
    send(c, { type: 'state', state: app.comp.snapshot() });
    send(c, { type: 'bridge', status: bridge });
    send(c, { type: 'clock-config', config: opt.bridgeManager?.config ?? null });
    send(c, { type: 'library', view: opt.library?.view() ?? null });
    send(c, displayMsg());
    send(c, { type: 'display-config', config: opt.displayManager?.config ?? null });
    send(c, { type: 'display-mode', mode: displayMode() });

    ws.on('message', raw => {
      let m: ClientMessage;
      try { m = JSON.parse(String(raw)) as ClientMessage; } catch { return; }
      switch (m.type) {
        case 'hello':
          if (m.role === 'viewer') c.role = 'viewer';
          else if (m.role === 'bridge' && local) c.role = 'bridge';
          else if (m.role === 'operator' && local) c.role = 'operator';
          send(c, { type: 'access', role: c.role, local });
          break;
        case 'ping':
          send(c, { type: 'pong', t0: m.t0, serverMs: Date.now() });
          break;
        case 'cmd': {
          if (c.role !== 'operator') { send(c, { type: 'ack', id: m.id, ok: false, error: 'Endast operatören kan ändra' }); break; }
          if ((m.event as { t: string }).t === 'impulse') { send(c, { type: 'ack', id: m.id, ok: false, error: 'Impulser kommer bara från bryggan' }); break; }
          try { app.dispatch(m.event); send(c, { type: 'ack', id: m.id, ok: true }); }
          catch (err) { send(c, { type: 'ack', id: m.id, ok: false, error: (err as Error).message }); }
          break;
        }
        case 'time':
          if (c.role !== 'bridge') { send(c, { type: 'ack', id: m.id, ok: false, error: 'Inte brygga' }); break; }
          try { app.dispatch({ t: 'impulse', time: m.time }); send(c, { type: 'ack', id: m.id, ok: true }); }
          catch (err) { send(c, { type: 'ack', id: m.id, ok: false, error: (err as Error).message }); }
          break;
        case 'clock-config': {
          const bm = opt.bridgeManager;
          if (c.role !== 'operator' || !bm) { send(c, { type: 'ack', id: m.id, ok: false, error: bm ? 'Endast operatören kan ändra' : 'Servern styr inte bryggan' }); break; }
          bm.apply(m.config).then(
            () => {
              // Nya kanaler gäller också den öppna tävlingen, om den har startat.
              const s = app.comp.snapshot();
              const ch = bm.config.channels;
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
          if (c.role !== 'operator' || !lib) { send(c, { type: 'ack', id: m.id, ok: false, error: lib ? 'Endast operatören kan ändra' : 'Servern har ingen tävlingslista' }); break; }
          try { lib.apply(m.action); send(c, { type: 'ack', id: m.id, ok: true }); }
          catch (err) { send(c, { type: 'ack', id: m.id, ok: false, error: (err as Error).message }); }
          break;
        }
        case 'display-config': {
          const dm = opt.displayManager;
          if (c.role !== 'operator' || !dm) { send(c, { type: 'ack', id: m.id, ok: false, error: dm ? 'Endast operatören kan ändra' : 'Servern styr inte skylten' }); break; }
          dm.apply(m.config).then(
            () => { send(c, { type: 'ack', id: m.id, ok: true }); broadcast({ type: 'display-config', config: dm.config }); lastDisplay = ''; pushDisplay(); },
            err => send(c, { type: 'ack', id: m.id, ok: false, error: (err as Error).message }),
          );
          break;
        }
        case 'display-mode': {
          if (c.role !== 'operator') { send(c, { type: 'ack', id: m.id, ok: false, error: 'Endast operatören kan ändra' }); break; }
          if (opt.displayManager) opt.displayManager.setMode(m.mode);
          else memMode = { ...DEFAULT_MODE, ...m.mode };
          test = null;
          broadcast({ type: 'display-mode', mode: displayMode() });
          pushDisplay();
          send(c, { type: 'ack', id: m.id, ok: true });
          break;
        }
        case 'display-test': {
          if (c.role !== 'operator') { send(c, { type: 'ack', id: m.id, ok: false, error: 'Endast operatören kan ändra' }); break; }
          const fitLine = (x: string) => String(x ?? '').slice(0, DISPLAY_WIDTH).trimEnd();
          const all = '█'.repeat(DISPLAY_WIDTH);
          test = m.pattern === 'alla' ? { lines: [all, all], until: Date.now() + 15_000, pattern: 'alla' }
            : m.lines ? { lines: [fitLine(m.lines[0]), fitLine(m.lines[1])], until: Date.now() + 15_000 } : null;
          pushDisplay();
          send(c, { type: 'ack', id: m.id, ok: true });
          break;
        }
        case 'list-ports': {
          const bm = opt.bridgeManager;
          if (c.role !== 'operator') { send(c, { type: 'ports', id: m.id, ports: [], error: 'Endast operatören' }); break; }
          if (!bm) { send(c, { type: 'ports', id: m.id, ports: [], error: 'Servern styr inte bryggan' }); break; }
          bm.listPorts().then(
            ports => send(c, { type: 'ports', id: m.id, ports }),
            err => send(c, { type: 'ports', id: m.id, ports: [], error: (err as Error).message }),
          );
          break;
        }
        case 'bridge-status':
          if (c.role !== 'bridge') break;
          bridge = m.status;
          broadcast({ type: 'bridge', status: bridge });
          break;
      }
    });
    ws.on('close', () => {
      clients.delete(c);
      if (c.role === 'bridge' && bridge) {
        bridge = { ...bridge, connected: false, message: 'Bryggan har kopplats från', updatedAtMs: Date.now() };
        broadcast({ type: 'bridge', status: bridge });
      }
    });
  });

  http.listen(opt.port, opt.host ?? '0.0.0.0');
  return {
    http,
    close: () => new Promise<void>(r => { clearInterval(displayTimer); for (const c of clients) c.ws.terminate(); wss.close(); http.close(() => r()); }),
  };
}
