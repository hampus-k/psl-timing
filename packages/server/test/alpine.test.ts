import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AlpineSetup } from '@psl/alpine';
import WebSocket from 'ws';
import { App, Library, publicSnapshot, startServer, type ClockTime, type CompetitionEvent, type ServerMessage } from '../src/index.js';

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });

const S = 1_000_000;
const T0 = 9_000 * 86_400_000_000;
let seq = 0;
const time = (channel: number, sec: number, extra: Partial<ClockTime> = {}): CompetitionEvent =>
  ({ t: 'impulse', time: { stampUs: T0 + Math.round(sec * S), channel, seq: ++seq, manual: false, recalled: false, receivedAtMs: Date.now(), source: 'test', ...extra } });

const setup: AlpineSetup = {
  name: 'Klubbslalom', discipline: 'SL', runs: 2, run2: 'reverse', dnfRun2: true, firstBib: 1, gap: 0,
  classes: [
    { id: 'u8', name: 'U8 Mix', resultMode: 'unranked', unrankedSort: 'bib' },
    { id: 'd10', name: 'D 9-10', resultMode: 'ranked', unrankedSort: 'bib', ta: { entryId: '10', classId: '359', disciplineCode: 'SL' } },
  ],
  ta: { eventId: '1', raceId: '3', raceName: 'Klubbslalom', raceDate: '2026-02-15' },
  racers: [
    { id: 'a', bib: 0, firstName: 'Ada', lastName: 'Ek', club: 'SSLK', classId: 'u8' },
    { id: 'b', bib: 0, firstName: 'Bo', lastName: 'Al', club: 'SSLK', classId: 'd10', personId: 'IID1', ta: { organizationId: '8535', nation: 'SWE' } },
    { id: 'c', bib: 0, firstName: 'Cia', lastName: 'Ax', club: 'SSLK', classId: 'd10' },
  ],
};

function open() {
  dir = mkdtempSync(join(tmpdir(), 'alp-'));
  const app = new App(null);
  const lib = new Library(dir, app);
  lib.apply({ op: 'create', name: 'Klubbslalom', form: 'alpine' });
  return { app, lib };
}

describe('Alpin tävling på servern', () => {
  it('lottar, kör åk 1 med start, mellantid och mål, och överlever omstart', () => {
    const { app, lib } = open();
    expect(app.comp.snapshot().form).toBe('alpine');
    expect(() => app.dispatch({ t: 'arm' })).toThrow(/alpina/);
    app.dispatch({ t: 'alpineSetup', setup });
    app.dispatch({ t: 'alpineDraw', seed: 1234 });
    const drawn = app.comp.snapshot().alpine!.setup.racers;
    expect(drawn.map(r => r.bib).sort()).toEqual([1, 2, 3]);
    expect(drawn.find(r => r.id === 'a')!.bib).toBe(1);
    app.dispatch({ t: 'alpineRun', run: 1 });
    const q = app.comp.snapshot().alpine!.queue;
    app.dispatch(time(1, 100));
    app.dispatch(time(2, 110));
    app.dispatch(time(4, 130.129));
    const s = app.comp.snapshot().alpine!;
    const r = s.rides.find(x => x.racerId === q[0] && x.run === 1)!;
    expect(r.status).toBe('OK');
    expect(r.finishUs! - r.startUs!).toBe(30_129_000);
    expect(lib.view().list[0]).toMatchObject({ racers: 3, heatsDone: 1, heatsTotal: 6 });
    const before = app.comp.snapshot();
    lib.closeAll();

    const app2 = new App(null);
    const lib2 = new Library(dir, app2);
    const after = app2.comp.snapshot();
    expect({ ...after.alpine, }).toEqual({ ...before.alpine });
    // SSF TA:s uppgifter finns kvar efter lottning och omstart (för en framtida resultatfil).
    expect(after.alpine!.setup.ta).toEqual(setup.ta);
    expect(after.alpine!.setup.classes[1]!.ta).toEqual(setup.classes[1]!.ta);
    expect(after.alpine!.setup.racers.find(r => r.id === 'b')!.ta).toEqual({ organizationId: '8535', nation: 'SWE' });
    lib2.closeAll();
  });

  it('kastar vid otillåtna handgrepp och skriver inget', () => {
    const { app, lib } = open();
    app.dispatch({ t: 'alpineSetup', setup });
    expect(() => app.dispatch({ t: 'alpineRun', run: 1 })).toThrow(/startnummer/);
    app.dispatch({ t: 'alpineDraw', seed: 1 });
    app.dispatch({ t: 'alpineRun', run: 1 });
    const n = app.store!.count();
    expect(() => app.dispatch({ t: 'alpineAct', act: { a: 'dnf', racerId: 'a' } })).toThrow(/banan/);
    expect(() => app.dispatch({ t: 'alpineSetup', setup })).toThrow(/startat/);
    expect(() => app.dispatch({ t: 'rollback', toEventId: 1 })).toThrow(/punkten finns inte/);
    expect(app.store!.count()).toBe(n);
    // En mellantid utan någon i banan loggas inte och blir inte oparad.
    expect(app.dispatch(time(2, 50))).toBe(false);
    expect(app.store!.count()).toBe(n);
    expect(app.comp.snapshot().alpine!.unpaired).toEqual([]);
    lib.closeAll();
  });

  it('resultaten görs officiella när tävlingen är klar och blir inofficiella vid ändring', () => {
    const { app, lib } = open();
    app.dispatch({ t: 'alpineSetup', setup: { ...setup, runs: 1 } });
    app.dispatch({ t: 'alpineDraw', seed: 1 });
    app.dispatch({ t: 'alpineRun', run: 1 });
    const off = { t: 'alpinePublish', list: 'total', kind: 'official' } as const;
    expect(() => app.dispatch(off)).toThrow(/inte klar/);
    for (let i = 0; i < 3; i++) { app.dispatch(time(1, 100 + i * 40)); app.dispatch(time(4, 130 + i * 40)); }
    app.dispatch(off);
    expect(app.comp.snapshot().alpine!.publications).toMatchObject([{ list: 'total', kind: 'official' }]);
    app.dispatch({ t: 'alpineAct', act: { a: 'dsq', racerId: 'b', reason: 'Port 3' } });
    expect(app.comp.snapshot().alpine!.publications).toEqual([]);
    lib.closeAll();
  });

  it('kanaler kontrolleras', () => {
    const { app, lib } = open();
    expect(() => app.dispatch({ t: 'alpineChannels', channels: { start: 1, inter: [1, 0], finish: 4 } })).toThrow(/samma kanal/);
    app.dispatch({ t: 'alpineChannels', channels: { start: 1, inter: [0, 0], finish: 2 } });
    expect(app.comp.snapshot().alpine!.channels).toEqual({ start: 1, inter: [0, 0], finish: 2 });
    expect(() => app.dispatch({ t: 'alpineChannels', channels: { start: 1, inter: [2, 3], finish: 4, minFinishS: -1 } })).toThrow(/Minsta åktid/);
    app.dispatch({ t: 'alpineChannels', channels: { start: 1, inter: [2, 3], finish: 4, minInterS: [10, 20.5], minFinishS: 35 } });
    expect(app.comp.snapshot().alpine!.channels).toMatchObject({ minInterS: [10, 20.5], minFinishS: 35 });
    lib.closeAll();
  });

  it('publika läget döljer tiderna i klasser utan placering', () => {
    const { app, lib } = open();
    app.dispatch({ t: 'alpineSetup', setup });
    app.dispatch({ t: 'alpineDraw', seed: 1 });
    app.dispatch({ t: 'alpineRun', run: 1 });
    app.dispatch(time(1, 100)); app.dispatch(time(4, 130)); // U8 (startnummer 1)
    app.dispatch(time(9, 140)); // okänd kanal → oparad
    const pub = publicSnapshot(app.comp.snapshot()).alpine!;
    // Personuppgifter från SSF TA går inte ut till läsare utan inloggning.
    expect(JSON.stringify(pub)).not.toMatch(/personId|IID1|organizationId|"ta"/);
    expect(app.comp.snapshot().alpine!.setup.racers.find(r => r.id === 'b')!.personId).toBe('IID1');
    const a = pub.rides.find(r => r.racerId === 'a')!;
    expect(a.finishUs).toBeUndefined();
    expect(a.hidden).toBe(true);
    expect(pub.unpaired).toEqual([]);
    expect(app.comp.snapshot().alpine!.rides.find(r => r.racerId === 'a')!.finishUs).toBeDefined();
    lib.closeAll();
  });

  it('går tillbaka till en punkt: senare klocktider blir oparade, och återgången kan ångras', () => {
    const { app, lib } = open();
    app.dispatch({ t: 'alpineSetup', setup });
    app.dispatch({ t: 'alpineDraw', seed: 1234 });
    app.dispatch({ t: 'alpineRun', run: 1 });
    const q = app.comp.snapshot().alpine!.queue;
    for (const [ch, s] of [[1, 100], [4, 130], [1, 140], [4, 170], [1, 180]] as const) app.dispatch(time(ch, s));
    const s1 = app.comp.snapshot();
    // Lottning, åk 1 startat, två åkare i mål.
    expect(s1.history.map(p => p.alpine)).toEqual([
      { run: 0, racerId: null }, { run: 1, racerId: null }, { run: 1, racerId: q[0] }, { run: 1, racerId: q[1] },
    ]);
    expect(() => app.dispatch({ t: 'rollback', toEventId: s1.history.at(-1)!.eventId + 10 })).toThrow(/punkten finns inte/);
    const point = s1.history[2]!;
    app.dispatch({ t: 'rollback', toEventId: point.eventId });
    const s2 = app.comp.snapshot();
    expect(s2.history).toHaveLength(3);
    expect(s2.alpine!.course).toEqual([]);
    expect(s2.alpine!.queue.slice(0, 2)).toEqual([q[1], q[2]]);
    // Klocktiderna efter punkten (start, mål, start) ligger bland de oparade.
    expect(s2.alpine!.unpaired.map(u => u.channel)).toEqual([1, 4, 1]);
    expect(s2.rollbacks).toMatchObject([{ toEventId: point.eventId, revoked: 3, canRestore: true }]);
    // Samma läge efter omstart.
    const before = app.comp.snapshot().alpine;
    lib.closeAll();
    const app2 = new App(null);
    const lib2 = new Library(dir, app2);
    expect(app2.comp.snapshot().alpine).toEqual(before);
    // Ångra återgången: allt kopplas som förut.
    app2.dispatch({ t: 'restore', rollbackEventId: app2.comp.snapshot().rollbacks[0]!.eventId });
    expect(app2.comp.snapshot().alpine!.unpaired).toEqual([]);
    expect(app2.comp.snapshot().alpine!.course).toEqual([q[2]]);
    expect(app2.comp.snapshot().history).toHaveLength(4);
    lib2.closeAll();
  });

  it('inställningarna skickas bara när de ändrats; klienten behåller sina', async () => {
    const { app } = open();
    app.dispatch({ t: 'alpineSetup', setup });
    app.dispatch({ t: 'alpineDraw', seed: 1 });
    app.dispatch({ t: 'alpineRun', run: 1 });
    const srv = startServer(app, { port: 0, host: '127.0.0.1' });
    await new Promise(r => srv.http.once('listening', r));
    const port = (srv.http.address() as { port: number }).port;
    const connect = async (role: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const inbox: Extract<ServerMessage, { type: 'state' }>[] = [];
      ws.on('message', d => { const m = JSON.parse(String(d)) as ServerMessage; if (m.type === 'state') inbox.push(m); });
      await new Promise(r => ws.once('open', r));
      ws.send(JSON.stringify({ type: 'hello', role }));
      return { ws, inbox };
    };
    const until = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise(r => setTimeout(r, 5)); expect(f()).toBe(true); };
    const op = await connect('operator');
    const view = await connect('viewer');
    await until(() => op.inbox.length >= 2 && view.inbox.length >= 1);
    // Första läget (och läget när rollen blir operatör) är helt.
    expect(op.inbox[0]!.state.alpine!.setup.racers).toHaveLength(3);
    expect(op.inbox[1]!.sameSetup).toBeUndefined();
    expect(op.inbox[1]!.state.alpine!.setup.racers.find(r => r.id === 'b')!.personId).toBe('IID1');
    expect(view.inbox[0]!.state.alpine!.setup.racers.find(r => r.id === 'b')!.personId).toBeUndefined();
    const [o, v] = [op.inbox.length, view.inbox.length];
    app.dispatch(time(1, 0));
    await until(() => op.inbox.length > o && view.inbox.length > v);
    for (const m of [op.inbox.at(-1)!, view.inbox.at(-1)!]) {
      expect(m.sameSetup).toBe(true);
      expect(m.state.alpine!.setup).toBeUndefined();
      expect(m.state.alpine!.rides.length).toBeGreaterThan(0);
    }
    for (const c of [op, view]) c.ws.close();
    await srv.close();
  });
});
