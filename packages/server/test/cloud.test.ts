import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import type { Racer } from '@psl/core';
import { App, Auth, BlobBackup, Library, StationHub, newStationKey, sameKey, startServer, type ClockTime, type CompetitionEvent, type ServerMessage, type Snapshot } from '../src/index.js';
import { Station, cloudWsUrl } from '../src/station.js';

const racers = (n: number): Racer[] =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, bib: i + 1, firstName: `F${i + 1}`, lastName: `E${i + 1}`, club: 'SK' }));
const setup: CompetitionEvent = { t: 'setup', name: 'Moln-PSL', penaltyUs: 500_000, racers: racers(4), channels: { start: 1, red: 2, blue: 3 } };
const T0 = 9_000 * 86_400_000_000;
let seq = 0;
const ct = (channel: number, stampUs: number): ClockTime =>
  ({ stampUs, channel, seq: ++seq, manual: false, recalled: false, receivedAtMs: Date.now(), source: 'test' });

const until = async <T>(f: () => T | undefined | false | null, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = f(); if (v !== undefined && v !== false && v !== null) return v; await new Promise(r => setTimeout(r, 10)); }
  throw new Error('timeout');
};
const freePort = () => new Promise<number>(res => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });

let dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'psl-moln-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); dirs = []; });

describe('Auth', () => {
  it('skapar admin från miljön, loggar in och verifierar kakan', () => {
    const dir = tmp();
    const a = new Auth(dir, { adminPassword: 'hemligt-123' });
    expect(a.list().map(u => u.name)).toEqual(['admin']);
    expect(() => a.login('admin', 'fel', '1.2.3.4')).toThrow(/Fel/);
    const { token, session } = a.login('Admin', 'hemligt-123', '1.2.3.4');
    expect(session).toEqual({ name: 'admin', role: 'admin' });
    expect(a.verify(token)).toEqual(session);
    expect(a.verify(token.slice(0, -2) + 'xx')).toBeNull();
    // Kakan gäller efter omstart (samma hemlighet i datamappen).
    expect(new Auth(dir).verify(token)).toEqual(session);

    a.add('kalle', 'langtlosen');
    expect(() => a.add('KALLE', 'langtlosen')).toThrow(/redan/);
    expect(() => a.add('x', 'langtlosen')).toThrow();
    expect(() => a.add('pelle', 'kort')).toThrow(/8 tecken/);
    const k = a.login('kalle', 'langtlosen', '1.2.3.4');
    a.remove('kalle', 'admin');
    expect(a.verify(k.token)).toBeNull();
    expect(() => a.remove('admin', 'admin')).toThrow();
  });

  it('bromsar efter tio misslyckade försök', () => {
    const a = new Auth(tmp(), { adminPassword: 'hemligt-123' });
    for (let i = 0; i < 10; i++) expect(() => a.login('admin', 'fel', '9.9.9.9')).toThrow(/Fel/);
    expect(() => a.login('admin', 'hemligt-123', '9.9.9.9')).toThrow(/För många/);
    expect(a.login('admin', 'hemligt-123', '8.8.8.8').session.name).toBe('admin');
  });

  it('stationsnycklar', () => {
    const k = newStationKey();
    expect(k).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    expect(sameKey(k, k.toLowerCase().replace(/-/g, ' '))).toBe(true);
    expect(sameKey(k, newStationKey())).toBe(false);
    expect(sameKey('', '')).toBe(false);
    expect(cloudWsUrl('https://psl.example.se')).toBe('wss://psl.example.se/ws');
    expect(cloudWsUrl('psl.example.se/')).toBe('wss://psl.example.se/ws');
    expect(cloudWsUrl('http://127.0.0.1:9000')).toBe('ws://127.0.0.1:9000/ws');
  });
});

describe('BlobBackup', () => {
  it('laddar upp med PUT och återställer en tom datamapp', async () => {
    const stored = new Map<string, Buffer>();
    const fake = (async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      expect(u.searchParams.get('sig')).toBe('abc');
      const name = decodeURIComponent(u.pathname.replace(/^\/c\//, ''));
      if (init?.method === 'PUT') {
        expect((init.headers as Record<string, string>)['x-ms-blob-type']).toBe('BlockBlob');
        stored.set(name, Buffer.from(init.body as Uint8Array));
        return new Response(null, { status: 201 });
      }
      const b = stored.get(name);
      return b ? new Response(b) : new Response('nej', { status: 404 });
    }) as typeof fetch;
    const src = tmp();
    mkdirSync(join(src, 'tavlingar'));
    writeFileSync(join(src, 'tavlingar', 't1.db'), 'DB1');
    writeFileSync(join(src, 'tavlingar.json'), JSON.stringify({ open: 't1', list: [{ id: 't1', file: 'tavlingar/t1.db' }] }));
    const b = new BlobBackup('https://x.blob.core.windows.net/c?sv=1&sig=abc', () => {}, fake);
    await b.backupCompetition('t1', join(src, 'tavlingar', 't1.db'), join(src, 'tavlingar.json'));
    expect([...stored.keys()].sort()).toEqual(expect.arrayContaining(['t1/senaste.db', 'tavlingar.json']));
    expect(stored.size).toBe(3);

    const dst = tmp();
    expect(await b.restoreIfEmpty(dst)).toBe(1);
    expect(readFileSync(join(dst, 'tavlingar', 't1.db'), 'utf8')).toBe('DB1');
    expect(await b.restoreIfEmpty(dst)).toBe(0); // inte tom längre
  });
});

describe('Molnläge', () => {
  async function cloud(port = 0) {
    const dir = tmp();
    const app = new App(null);
    const library = new Library(dir, app);
    const auth = new Auth(dir, { adminPassword: 'hemligt-123' });
    const station = new StationHub(dir, () => {});
    const srv = startServer(app, { port, host: '127.0.0.1', library, auth, station, bridgeManager: station.clock, displayManager: station.display });
    await new Promise(r => srv.http.once('listening', r));
    const p = (srv.http.address() as { port: number }).port;
    const base = `http://127.0.0.1:${p}`;
    const close = async () => { await srv.close(); library.closeAll(); };
    return { dir, app, library, auth, station, srv, port: p, base, close };
  }

  const open = async (port: number, role: string, cookie?: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, cookie ? { headers: { cookie } } : {});
    const inbox: ServerMessage[] = [];
    ws.on('message', d => inbox.push(JSON.parse(String(d)) as ServerMessage));
    await new Promise(r => ws.once('open', r));
    ws.send(JSON.stringify({ type: 'hello', role }));
    await until(() => inbox.find(m => m.type === 'access'));
    let id = 100;
    const cmd = async (m: Record<string, unknown>) => {
      const i = id++;
      ws.send(JSON.stringify({ ...m, id: i }));
      return until(() => inbox.find((x): x is Extract<ServerMessage, { type: 'ack' }> => x.type === 'ack' && x.id === i));
    };
    return { ws, inbox, cmd, access: inbox.find(m => m.type === 'access') as Extract<ServerMessage, { type: 'access' }> };
  };

  const login = async (base: string, name: string, password: string) => {
    const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password }) });
    return { status: r.status, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0]!, body: await r.json() as Record<string, unknown> };
  };

  it('bara inloggade får ändra; andra ser läget', async () => {
    const c = await cloud();
    const anon = await open(c.port, 'operator');
    expect(anon.access).toMatchObject({ role: 'viewer', cloud: true });
    expect(await anon.cmd({ type: 'library', action: { op: 'create', name: 'X' } })).toMatchObject({ ok: false });

    expect((await login(c.base, 'admin', 'fel')).status).toBe(401);
    const { cookie, status } = await login(c.base, 'admin', 'hemligt-123');
    expect(status).toBe(200);
    expect(cookie).toMatch(/^psl_session=/);
    const me = await (await fetch(`${c.base}/api/me`, { headers: { cookie } })).json();
    expect(me).toMatchObject({ cloud: true, user: { name: 'admin' } });

    const op = await open(c.port, 'operator', cookie);
    expect(op.access).toMatchObject({ role: 'operator', user: { name: 'admin' } });
    expect(await op.cmd({ type: 'library', action: { op: 'create', name: 'Moln' } })).toMatchObject({ ok: true });
    expect(await op.cmd({ type: 'cmd', event: setup })).toMatchObject({ ok: true });
    await until(() => anon.inbox.some(m => m.type === 'state' && m.state.name === 'Moln-PSL'));
    // Nyckeln syns inte i den publika listan.
    expect(JSON.stringify(anon.inbox)).not.toMatch(/stationKey/);

    // Konton: admin lägger till en tidtagare.
    const post = (path: string, body: unknown, ck = cookie) => fetch(`${c.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: ck }, body: JSON.stringify(body) });
    expect((await post('/api/users', { op: 'add', name: 'tid1', password: 'tidtagare1' })).status).toBe(200);
    const t = await login(c.base, 'tid1', 'tidtagare1');
    expect((await post('/api/users', { op: 'add', name: 'tid2', password: 'tidtagare2' }, t.cookie)).status).toBe(403);
    // Annan webbplats (Origin) får inte använda kakan.
    const cross = await fetch(`${c.base}/api/users`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: 'https://ond.example' }, body: '{}' });
    expect(cross.status).toBe(403);

    for (const x of [anon, op]) x.ws.close();
    await c.close();
  });

  it('manuell simulering går utan tidtagarstation (Hampus 2026-12-10)', async () => {
    const c = await cloud();
    const { cookie } = await login(c.base, 'admin', 'hemligt-123');
    const op = await open(c.port, 'operator', cookie);
    expect(await op.cmd({ type: 'library', action: { op: 'create', name: 'Moln' } })).toMatchObject({ ok: true });
    expect(await op.cmd({ type: 'cmd', event: setup })).toMatchObject({ ok: true });
    // Utan station och utan simulering: ingen klocka, impulser nekas.
    expect(await op.cmd({ type: 'sim-impulse', channel: 1, stampUs: 1e9 })).toMatchObject({ ok: false });
    // Riktig klocka kräver stationen.
    expect(await op.cmd({ type: 'clock-config', config: { protocol: 'fds-binary', port: 'COM3' } })).toMatchObject({ ok: false });
    expect(await op.cmd({ type: 'clock-config', config: { protocol: 'manual' } })).toMatchObject({ ok: true });
    await until(() => op.inbox.some(m => m.type === 'clock-config' && m.config?.protocol === 'manual'));
    expect(await op.cmd({ type: 'sim-impulse', channel: 1, stampUs: 1e9 })).toMatchObject({ ok: true });
    expect(await op.cmd({ type: 'clock-config', config: { protocol: 'none' } })).toMatchObject({ ok: true });
    expect(await op.cmd({ type: 'sim-impulse', channel: 1, stampUs: 2e9 })).toMatchObject({ ok: false });
    op.ws.close();
    await c.close();
  });

  it('tidtagarstationen skickar tider med nyckel, buffrar på disk och svarar på inställningar', async () => {
    const port = await freePort();
    const stDir = tmp();
    // Stationen startar innan molnet finns: tiden hamnar i utkorgen.
    const key0 = 'FEL0-FEL0-FEL0-FEL0';
    let st = new Station({ cloudUrl: `http://127.0.0.1:${port}`, key: key0, dataDir: stDir, bridgeScript: null, version: 'test', log: () => {} });
    await st.start();
    const bridge = new WebSocket(`ws://127.0.0.1:${st.port}/ws`);
    const binbox: ServerMessage[] = [];
    bridge.on('message', d => binbox.push(JSON.parse(String(d)) as ServerMessage));
    await new Promise(r => bridge.once('open', r));
    bridge.send(JSON.stringify({ type: 'hello', role: 'bridge' }));
    bridge.send(JSON.stringify({ type: 'time', id: 1, time: ct(2, T0 + 5) }));
    bridge.send(JSON.stringify({ type: 'time', id: 2, time: ct(3, T0 + 7) }));
    await until(() => binbox.filter(m => m.type === 'ack').length === 2);
    expect(st.pending).toBe(2);
    expect(JSON.parse(readFileSync(join(stDir, 'station-utkorg.json'), 'utf8')).items).toHaveLength(2);
    // Stationen startas om (t.ex. datorn): utkorgen finns kvar.
    bridge.close();
    await st.stop();

    const c = await cloud(port);
    const { cookie } = await login(c.base, 'admin', 'hemligt-123');
    const op = await open(c.port, 'operator', cookie);
    await op.cmd({ type: 'library', action: { op: 'create', name: 'Moln' } });
    await op.cmd({ type: 'cmd', event: setup });
    await op.cmd({ type: 'cmd', event: { t: 'arm' } });
    const key = (await (await fetch(`${c.base}/api/station-key`, { headers: { cookie } })).json() as { key: string }).key;
    expect(key).toMatch(/^[A-Z2-9-]{19}$/);

    // Fel nyckel: släpps inte in.
    st = new Station({ cloudUrl: `http://127.0.0.1:${port}`, key: key0, dataDir: stDir, bridgeScript: null, version: 'test', log: () => {} });
    expect(st.pending).toBe(2);
    await st.start();
    await until(() => st.rejected);
    expect(st.rejected).toMatch(/Fel stationsnyckel/);
    expect(c.station.connected).toBe(false);
    await st.stop();

    // Rätt nyckel: utkorgen töms in i tävlingen.
    st = new Station({ cloudUrl: `http://127.0.0.1:${port}`, key: key.toLowerCase(), dataDir: stDir, bridgeScript: null, version: 'test', log: () => {} });
    await st.start();
    await until(() => c.station.connected);
    await until(() => st.pending === 0);
    expect(JSON.parse(readFileSync(join(stDir, 'station-utkorg.json'), 'utf8')).items).toHaveLength(0);
    await until(() => op.inbox.some(m => m.type === 'station' && m.status?.connected && m.status.version === 'test'));

    expect(await op.cmd({ type: 'cmd', event: { t: 'confirm' } })).toMatchObject({ ok: true });
    const last = await until(() => {
      const s = [...op.inbox].reverse().find((m): m is { type: 'state'; state: Snapshot } => m.type === 'state');
      return s && s.state.recent.length === 1 ? s.state : undefined;
    });
    expect(last.recent[0]).toMatchObject({ first: 'red', diffUs: 2 });

    // Inställningar går till stationen (som här saknar bryggor) och felet kommer tillbaka.
    const r = await op.cmd({ type: 'clock-config', config: { protocol: 'manual' } });
    expect(r).toMatchObject({ ok: false, error: 'Stationen styr inga bryggor' });

    // Skylten: stationen får skyltens bytes och skickar dem vidare till skyltbryggan.
    const disp = new WebSocket(`ws://127.0.0.1:${st.port}/ws`);
    const dinbox: ServerMessage[] = [];
    disp.on('message', d => dinbox.push(JSON.parse(String(d)) as ServerMessage));
    await until(() => dinbox.find(m => m.type === 'display'));

    // En annan tävling öppnas: stationen kopplas bort.
    await op.cmd({ type: 'library', action: { op: 'create', name: 'Annan' } });
    await until(() => !c.station.connected);

    disp.close();
    await st.stop();
    op.ws.close();
    await c.close();
    expect(existsSync(join(c.dir, 'anvandare.json'))).toBe(true);
  }, 20_000);
});
