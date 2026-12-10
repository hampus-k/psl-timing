import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { formOf, type Racer } from '@psl/core';
import { App, Competition, EventStore, Library, OffsetEstimator, isLocal, displayLines, displayRows, displayBytes, clockText, DEFAULT_DISPLAY, DEFAULT_CHANNELS, checkChannels, startServer, type ClockTime, type CompetitionEvent, type ServerMessage, type Snapshot } from '../src/index.js';

const racers = (n: number): Racer[] =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, bib: i + 1, firstName: `F${i + 1}`, lastName: `E${i + 1}`, club: 'SK' }));

const setup: CompetitionEvent = { t: 'setup', name: 'Test-PSL', penaltyUs: 500_000, racers: racers(4), channels: { start: 1, red: 2, blue: 3 } };

let seq = 0;
const time = (channel: number, stampUs: number, extra: Partial<ClockTime> = {}): CompetitionEvent =>
  ({ t: 'impulse', time: { stampUs, channel, seq: ++seq, manual: false, recalled: false, receivedAtMs: Date.now(), source: 'test', ...extra } });

const T0 = 9_000 * 86_400_000_000;

describe('Competition', () => {
  it('kör ett åk med målgångar i omvänd ordning och bekräftar', () => {
    const c = new Competition();
    c.apply(setup);
    const s0 = c.snapshot();
    expect(s0.current?.slot).toMatchObject({ heatId: 'R0H0', runIndex: 0 });
    expect(s0.current?.lanes).toEqual({ red: 'r1', blue: 'r4' });
    c.apply({ t: 'arm' });
    c.apply(time(1, T0));
    // Blå var först enligt stämpeln men paketet kom sist.
    c.apply(time(2, T0 + 30_120_000));
    c.apply(time(3, T0 + 30_000_000));
    const v = c.snapshot().current!.view;
    expect(v.phase).toBe('both-finished');
    expect(v.first).toBe('blue');
    expect(v.diffUs).toBe(120_000);
    expect(v.reordered).toBe(true);
    expect(c.snapshot().current!.startUs).toBe(T0);
    c.apply({ t: 'confirm' });
    const s = c.snapshot();
    expect(s.recent[0]).toMatchObject({ heatId: 'R0H0', runIndex: 0, first: 'blue', diffUs: 120_000 });
    expect(s.current?.slot).toMatchObject({ heatId: 'R0H1', runIndex: 0 });
  });

  it('ignorerar dubbletter av samma impuls', () => {
    const c = new Competition();
    c.apply(setup); c.apply({ t: 'arm' });
    const e = time(2, T0 + 1);
    c.apply(e); c.apply(e);
    expect(c.lastImpulseDuplicate).toBe(true);
    expect(c.snapshot().unpaired).toHaveLength(0);
  });

  it('lägger okänd kanal och extra målgångar som oparade och kan tilldela dem', () => {
    const c = new Competition();
    c.apply(setup); c.apply({ t: 'arm' });
    c.apply(time(2, T0 + 10));
    c.apply(time(2, T0 + 20)); // andra impulsen i röd
    c.apply(time(9, T0 + 30));
    const u = c.snapshot().unpaired;
    expect(u.map(x => x.channel)).toEqual([2, 9]);
    c.apply({ t: 'assign', unpairedId: u[1]!.id, lane: 'blue' });
    const s = c.snapshot();
    expect(s.current!.view.blue).toMatchObject({ status: 'OK', finishUs: T0 + 30, manual: true });
    expect(s.unpaired).toHaveLength(1);
  });

  it('sparar högst 20 oparade tider; de äldsta släpps', () => {
    const c = new Competition();
    c.apply(setup);
    for (let i = 0; i < 25; i++) c.apply(time(9, T0 + i * 1_000_000));
    const u = c.snapshot().unpaired;
    expect(u).toHaveLength(20);
    expect(Math.min(...u.map(x => x.stampUs))).toBe(T0 + 5_000_000);
  });

  it('raderar en oparad tid eller alla, och raderade kommer inte tillbaka', () => {
    const c = new Competition();
    c.apply(setup); c.apply({ t: 'arm' });
    const first = time(9, T0 + 10);
    c.apply(first); c.apply(time(9, T0 + 20)); c.apply(time(9, T0 + 30));
    const u = c.snapshot().unpaired;
    c.apply({ t: 'discard', unpairedId: u[0]!.id });
    expect(c.snapshot().unpaired.map(x => x.id)).toEqual([u[1]!.id, u[2]!.id]);
    c.apply(first); // samma impuls igen vid nedladdning
    expect(c.snapshot().unpaired).toHaveLength(2);
    expect(() => c.apply({ t: 'discard', unpairedId: 'finns-inte' })).toThrow();
    c.apply({ t: 'discard' });
    expect(c.snapshot().unpaired).toHaveLength(0);
  });

  it('backa till start behåller tiderna som oparade', () => {
    const c = new Competition();
    c.apply(setup); c.apply({ t: 'arm' });
    c.apply(time(2, T0 + 10));
    c.apply({ t: 'reset' });
    expect(c.snapshot().current!.view.phase).toBe('idle');
    expect(c.snapshot().unpaired).toHaveLength(1);
  });

  it('manuell måltid och status', () => {
    const c = new Competition();
    c.apply(setup); c.apply({ t: 'arm' });
    c.apply({ t: 'manualFinish', lane: 'red', stampUs: T0 + 5 });
    c.apply({ t: 'status', lane: 'blue', status: 'DNF' });
    expect(c.snapshot().current!.view.phase).toBe('both-finished');
    c.apply({ t: 'confirm' });
    expect(c.snapshot().recent[0]!.blue.result.status).toBe('DNF');
  });

  it('operatören kan välja ett annat par och ångra ett åk', () => {
    const c = new Competition();
    c.apply(setup);
    c.apply({ t: 'select', heatId: 'R0H1', runIndex: 0 });
    expect(c.snapshot().current!.slot.heatId).toBe('R0H1');
    c.apply({ t: 'arm' });
    expect(() => c.apply({ t: 'select', heatId: 'R0H0', runIndex: 0 })).toThrow(/Bekräfta/);
    c.apply(time(2, T0 + 1)); c.apply(time(3, T0 + 2)); c.apply({ t: 'confirm' });
    expect(c.snapshot().current!.slot.heatId).toBe('R0H0');
    c.apply({ t: 'undo', heatId: 'R0H1' });
    expect(c.snapshot().current!.slot).toMatchObject({ heatId: 'R0H1', runIndex: 0 });
    expect(c.snapshot().recent).toHaveLength(0);
  });

  it('kastar och lämnar läget orört vid otillåten händelse', () => {
    const c = new Competition();
    c.apply(setup);
    const v = c.version;
    expect(() => c.apply({ t: 'confirm' })).toThrow();
    expect(c.version).toBe(v);
  });
});

describe('Köra om ett åk', () => {
  const go = (c: Competition, t: number) => { c.apply({ t: 'arm' }); c.apply(time(2, T0 + t)); c.apply(time(3, T0 + t + 1000)); c.apply({ t: 'confirm' }); };
  const heat = (c: Competition, id: string) => c.snapshot().classes[0]!.bracket.heats.find(h => h.id === id)!;

  it('stryker åket, flyttar det till start och tar bort vinnaren ur nästa heat', () => {
    const c = new Competition();
    c.apply(setup);
    go(c, 1e6); go(c, 2e6); go(c, 3e6); // R0H0 åk 1, R0H1 åk 1, R0H0 åk 2
    expect(heat(c, 'R0H0').winner).not.toBe(null);
    expect(heat(c, 'R1H0').top).not.toBe(null);
    c.apply({ t: 'rerun', heatId: 'R0H0', runIndex: 1 });
    let s = c.snapshot();
    expect(heat(c, 'R0H0').winner).toBe(null);
    expect(heat(c, 'R0H0').runs[0]).not.toBe(null);
    expect(heat(c, 'R1H0').top).toBe(null);
    expect(s.current?.slot).toMatchObject({ heatId: 'R0H0', runIndex: 1 });
    expect(s.recent[0]).toMatchObject({ heatId: 'R0H0', runIndex: 1, voided: true });
    go(c, 4e6);
    expect(heat(c, 'R0H0').winner).not.toBe(null);
    s = c.snapshot();
    expect(s.recent.filter(r => r.heatId === 'R0H0' && r.runIndex === 1).map(r => !!r.voided)).toEqual([false, true]);
  });

  it('åk 1 om när åk 2 är kört stryker båda åken', () => {
    const c = new Competition();
    c.apply(setup);
    go(c, 1e6); go(c, 2e6); go(c, 3e6);
    c.apply({ t: 'rerun', heatId: 'R0H0', runIndex: 0 });
    expect(heat(c, 'R0H0').runs).toEqual([null, null]);
    expect(c.snapshot().current?.slot).toMatchObject({ heatId: 'R0H0', runIndex: 0 });
  });

  it('vägrar när nästa heat har börjat eller ett åk pågår', () => {
    const c = new Competition();
    c.apply(setup);
    for (let i = 1; i <= 4; i++) go(c, i * 1e6); // båda semifinalerna klara
    go(c, 5e6); // lilla finalen åk 1
    expect(() => c.apply({ t: 'rerun', heatId: 'R0H0', runIndex: 1 })).toThrow(/Lilla finalen har redan börjat/);
    c.apply({ t: 'arm' });
    expect(() => c.apply({ t: 'rerun', heatId: 'BRONZE', runIndex: 0 })).toThrow(/Backa/);
    c.apply({ t: 'reset' });
    expect(() => c.apply({ t: 'rerun', heatId: 'R1H0', runIndex: 0 })).toThrow(/inte kört/);
  });
});

describe('Flera klasser', () => {
  const cls = (id: string, n: number, bib0: number) => ({
    id, name: `Klass ${id}`,
    racers: Array.from({ length: n }, (_, i) => ({ id: `${id}${i + 1}`, bib: bib0 + i, rank: i + 1, firstName: 'F', lastName: `E${i}`, club: 'SK' })),
  });
  const multi: CompetitionEvent = { t: 'setup', name: 'MSR', penaltyUs: 500_000, channels: { red: 2, blue: 3 }, classes: [cls('S', 6, 50), cls('L', 12, 100)], soloRun: false };

  it('kör den stora klassen först och numrerar heaten i körordning', () => {
    const c = new Competition();
    c.apply(multi);
    const s = c.snapshot();
    expect(s.classes.map(x => x.id)).toEqual(['L', 'S']); // största stegen först
    expect(s.current?.slot).toMatchObject({ classId: 'L', heatNo: 1 });
    expect(s.current?.className).toBe('Klass L');
    // 12 i 16-stege: 4 walk over, 4 riktiga heat i första omgången (nivå 4).
    expect(s.schedule.filter(x => x.classId === 'L' && x.heatId.startsWith('R0'))).toHaveLength(8);
    const firstS = s.schedule.find(x => x.classId === 'S')!;
    expect(firstS.heatNo).toBe(13); // L:s första omgång är heat 1–8 (två åk per par), kvartsfinalernas åk 1 heat 9–12, sedan S
  });

  it('ensamåk: tom bana räknas som klar, åk 2 utgår och åkaren går vidare', () => {
    const c = new Competition();
    c.apply({ ...multi, soloRun: undefined, classes: [cls('S', 3, 50)] });
    let s = c.snapshot();
    expect(s.soloRun).toBe(true);
    // 3 i 4-stege: S1 ensam i semifinal 1 (heat 1), S2–S3 i semifinal 2 (heat 2).
    expect(s.schedule.filter(x => x.heatId === 'R0H0')).toEqual([expect.objectContaining({ runIndex: 0, heatNo: 1 })]);
    expect(s.current?.lanes).toEqual({ red: 'S1', blue: '' });
    c.apply({ t: 'arm' });
    expect(c.snapshot().current?.view.phase).toBe('armed');
    expect(() => c.apply({ t: 'status', lane: 'blue', status: 'OK' })).toThrow(/ensamåk/);
    c.apply(time(3, T0 + 5)); // impuls i tomma banan blir oparad
    expect(c.snapshot().unpaired).toHaveLength(1);
    c.apply(time(2, T0 + 10));
    expect(c.snapshot().current?.view.phase).toBe('both-finished');
    c.apply({ t: 'confirm' });
    s = c.snapshot();
    const h = s.classes[0]!.bracket.heats.find(x => x.id === 'R0H0')!;
    expect(h.winner).toBe('S1');
    expect(s.current?.slot.heatId).toBe('R0H1');
  });

  it('klassordningen kan ändras före start men inte efter', () => {
    const c = new Competition();
    c.apply(multi);
    c.apply({ t: 'classOrder', order: ['S', 'L'] });
    expect(c.snapshot().classes.map(x => x.id)).toEqual(['S', 'L']);
    c.apply({ t: 'arm' }); c.apply(time(2, T0 + 1)); c.apply(time(3, T0 + 2)); c.apply({ t: 'confirm' });
    expect(() => c.apply({ t: 'classOrder', order: ['L', 'S'] })).toThrow(/börjat/);
    expect(c.snapshot().recent[0]).toMatchObject({ classId: 'L', heatNo: 1 });
  });

  it('samma åkare i två klasser avvisas', () => {
    const c = new Competition();
    const bad = { ...multi, classes: [cls('S', 4, 50), { ...cls('L', 4, 50), racers: cls('S', 4, 50).racers }] } as CompetitionEvent;
    expect(() => c.apply(bad)).toThrow(/flera klasser/);
  });
});

describe('OffsetEstimator', () => {
  it('tar största provet (minst fördröjning)', () => {
    const o = new OffsetEstimator();
    o.add(1_000_000, 900_000 + 50_000);
    o.add(2_000_000, 1_900_000 + 3_000);
    expect(o.offsetUs).toBe(97_000);
  });
});

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });

describe('Händelselogg', () => {
  it('återskapar samma läge efter omstart', () => {
    dir = mkdtempSync(join(tmpdir(), 'psl-'));
    const path = join(dir, 't.db');
    const a = new App(new EventStore(path));
    a.dispatch(setup); a.dispatch({ t: 'arm' });
    a.dispatch(time(3, T0 + 2)); a.dispatch(time(2, T0 + 1));
    const dup = time(2, T0 + 9); a.dispatch(dup);
    expect(a.dispatch(dup)).toBe(false);
    const before = a.comp.snapshot();
    a.store!.close();

    const b = new App(new EventStore(path));
    expect(b.store!.count()).toBe(5);
    const after = b.comp.snapshot();
    expect({ ...after, clockOffsetUs: 0 }).toEqual({ ...before, clockOffsetUs: 0 });
    b.store!.close();
  });
});

describe('Tävlingslista', () => {
  it('sparar datum, backe och klubb', () => {
    dir = mkdtempSync(join(tmpdir(), 'psl-'));
    const app = new App(null);
    const lib = new Library(dir, app);
    lib.apply({ op: 'create', name: 'KM', date: '2027-01-16', venue: 'Södra Berget', club: 'Sundsvalls Slalomklubb' });
    const id = lib.view().open!;
    expect(lib.view().list[0]).toMatchObject({ date: '2027-01-16', venue: 'Södra Berget', club: 'Sundsvalls Slalomklubb' });
    lib.apply({ op: 'details', id, date: '2027-01-17', venue: 'Södra Berget', club: '' });
    expect(lib.view().list[0]).toMatchObject({ date: '2027-01-17' });
    expect(lib.view().list[0]!.club).toBeUndefined();
    expect(() => lib.apply({ op: 'details', id, date: '17/1' })).toThrow(/ÅÅÅÅ-MM-DD/);
    expect(new Library(dir, new App(null)).view().list[0]).toMatchObject({ date: '2027-01-17', venue: 'Södra Berget' });
    lib.closeAll();
  });

  it('raderar en stängd tävling: filerna flyttas till raderade, den öppna kan inte raderas', async () => {
    const { existsSync, readdirSync } = await import('node:fs');
    dir = mkdtempSync(join(tmpdir(), 'psl-'));
    const lib = new Library(dir, new App(null));
    lib.apply({ op: 'create', name: 'Gammal' });
    const old = lib.view().open!;
    lib.apply({ op: 'finish' });
    lib.apply({ op: 'create', name: 'Ny' });
    expect(() => lib.apply({ op: 'delete', id: lib.view().open! })).toThrow(/Stäng/);
    lib.apply({ op: 'delete', id: old });
    expect(lib.view().list.map(c => c.name)).toEqual(['Ny']);
    expect(existsSync(join(dir, 'tavlingar', `${old}.db`))).toBe(false);
    const trashed = readdirSync(join(dir, 'tavlingar', 'raderade'));
    expect(trashed).toHaveLength(1);
    expect(readdirSync(join(dir, 'tavlingar', 'raderade', trashed[0]!))).toEqual(expect.arrayContaining([`${old}.db`, 'sakerhetskopior', 'tavling.json']));
    expect(() => lib.apply({ op: 'delete', id: old })).toThrow(/finns inte/);
    lib.closeAll();
    expect(new Library(dir, new App(null)).view().list.map(c => c.name)).toEqual(['Ny']);
  });

  it('sparar tävlingsform; tävlingar utan form är PSL', () => {
    dir = mkdtempSync(join(tmpdir(), 'psl-'));
    const lib = new Library(dir, new App(null));
    lib.apply({ op: 'create', name: 'Klubbslalom', form: 'alpine' });
    lib.apply({ op: 'create', name: 'MSR' });
    const byName = (n: string) => lib.view().list.find(c => c.name === n)!;
    expect(byName('Klubbslalom').form).toBe('alpine');
    expect(byName('MSR').form).toBe('psl');
    expect(() => lib.apply({ op: 'create', name: 'X', form: 'tele' as never })).toThrow(/tävlingsform/);
    lib.closeAll();
    // En lista från tiden före AlpinTiming saknar fältet.
    const path = join(dir, 'tavlingar.json');
    const idx = JSON.parse(readFileSync(path, 'utf8')) as { list: { form?: string }[] };
    for (const c of idx.list) delete c.form;
    writeFileSync(path, JSON.stringify(idx));
    const old = new Library(dir, new App(null));
    for (const c of old.view().list) expect(formOf(c)).toBe('psl');
    old.closeAll();
  });

  it('skapar, stänger, öppnar igen och fortsätter; avslutad går bara att läsa', () => {
    dir = mkdtempSync(join(tmpdir(), 'psl-'));
    const app = new App(null);
    const lib = new Library(dir, app);
    expect(() => app.dispatch(setup)).toThrow(/Ingen tävling/);
    lib.apply({ op: 'create', name: 'Klubbmästerskap' });
    const first = lib.view().open!;
    app.dispatch({ ...setup, name: 'KM 2026' }); app.dispatch({ t: 'arm' });
    expect(lib.view().list[0]).toMatchObject({ name: 'KM 2026', racers: 4, heatsDone: 0 });
    lib.apply({ op: 'create', name: 'MSR' });
    expect(app.comp.snapshot().classes).toHaveLength(0);
    lib.apply({ op: 'close' });
    expect(lib.view().open).toBe(null);
    lib.apply({ op: 'open', id: first });
    expect(app.comp.snapshot().name).toBe('KM 2026');
    expect(app.comp.snapshot().current?.view.phase).toBe('armed');
    lib.apply({ op: 'finish' });
    expect(app.comp.snapshot().readonly).toBe(true);
    expect(() => app.dispatch({ t: 'reset' })).toThrow(/avslutad/);
    lib.closeAll();
    // Efter omstart öppnas samma tävling igen, fortfarande avslutad.
    const app2 = new App(null);
    const lib2 = new Library(dir, app2);
    expect(lib2.view().open).toBe(first);
    expect(app2.comp.snapshot()).toMatchObject({ name: 'KM 2026', readonly: true, competitionId: first });
    lib2.apply({ op: 'reopen' });
    app2.dispatch({ t: 'reset' });
    expect(lib2.view().list.find(c => c.id === first)?.status).toBe('aktiv');
    lib2.closeAll();
  });

  it('tar in en äldre ensam tävlingsfil', () => {
    dir = mkdtempSync(join(tmpdir(), 'psl-'));
    const old = new App(new EventStore(join(dir, 'tavling.db')));
    old.dispatch(setup);
    old.store!.close();
    const app = new App(null);
    const lib = new Library(dir, app, join(dir, 'tavling.db'));
    expect(lib.view().list).toHaveLength(1);
    expect(app.comp.snapshot().name).toBe('Test-PSL');
    lib.closeAll();
  });
});

describe('Gå tillbaka till en känd punkt', () => {
  const go = (a: App, t: number) => { a.dispatch({ t: 'arm' }); a.dispatch(time(2, T0 + t)); a.dispatch(time(3, T0 + t + 1000)); a.dispatch({ t: 'confirm' }); };
  const heat = (a: App, id: string) => a.comp.snapshot().classes[0]!.bracket.heats.find(h => h.id === id)!;

  it('återkallar allt efter punkten, tiderna blir oparade, kan ångras och överlever omstart', () => {
    dir = mkdtempSync(join(tmpdir(), 'psl-'));
    const path = join(dir, 'r.db');
    const a = new App(new EventStore(path));
    a.dispatch(setup);
    go(a, 1e6); go(a, 2e6); go(a, 3e6); // R0H0 åk 1, R0H1 åk 1, R0H0 åk 2
    const hist = a.comp.snapshot().history;
    expect(hist.map(p => p.finished?.heatNo ?? 0)).toEqual([0, 1, 2, 3]);
    expect(heat(a, 'R0H0').winner).not.toBe(null);

    a.dispatch({ t: 'rollback', toEventId: hist[1]!.eventId });
    let s = a.comp.snapshot();
    expect(heat(a, 'R0H0').runs[0]).not.toBe(null);
    expect(heat(a, 'R0H0').runs[1]).toBe(null);
    expect(heat(a, 'R0H1').runs[0]).toBe(null);
    expect(s.current?.slot).toMatchObject({ heatId: 'R0H1', runIndex: 0 });
    expect(s.unpaired).toHaveLength(4); // tiderna från de två återkallade heaten
    expect(s.history).toHaveLength(2);
    expect(s.rollbacks[0]).toMatchObject({ canRestore: true });

    a.dispatch({ t: 'restore', rollbackEventId: s.rollbacks[0]!.eventId });
    expect(heat(a, 'R0H0').winner).not.toBe(null);
    expect(a.comp.snapshot().history).toHaveLength(4);

    a.dispatch({ t: 'rollback', toEventId: hist[2]!.eventId });
    go(a, 9e6); // nytt åk efter återgången
    s = a.comp.snapshot();
    expect(s.rollbacks.at(-1)).toMatchObject({ canRestore: false });
    expect(() => a.dispatch({ t: 'restore', rollbackEventId: s.rollbacks.at(-1)!.eventId })).toThrow(/kan inte ångras/);
    const before = a.comp.snapshot();
    a.store!.close();

    const b = new App(new EventStore(path));
    expect({ ...b.comp.snapshot(), clockOffsetUs: 0 }).toEqual({ ...before, clockOffsetUs: 0 });
    b.store!.close();
  });

  it('vägrar mitt i ett åk och till okända punkter', () => {
    dir = mkdtempSync(join(tmpdir(), 'psl-'));
    const a = new App(new EventStore(join(dir, 'r.db')));
    a.dispatch(setup);
    go(a, 1e6);
    const p = a.comp.snapshot().history[0]!.eventId;
    a.dispatch({ t: 'arm' });
    expect(() => a.dispatch({ t: 'rollback', toEventId: p })).toThrow(/Backa/);
    a.dispatch({ t: 'reset' });
    expect(() => a.dispatch({ t: 'rollback', toEventId: 999 })).toThrow(/finns inte/);
    a.store!.close();
  });
});

describe("Skylt", () => {
  it('visar banorna före start, plats och marginal efter åket och står kvar tills nästa start', () => {
    const c = new Competition();
    c.apply(setup);
    let r = displayRows(c.snapshot());
    expect(r[0].right).toBe('RÖD');
    expect(r[1].right).toBe('BLÅ');
    expect(r.every(x => x.left.length <= 10 && x.left.startsWith(" "))).toBe(true);
    expect(displayLines(c.snapshot()).every(x => x.length === 24)).toBe(true);
    c.apply({ t: 'arm' }); c.apply(time(2, T0 + 1_000_000)); c.apply(time(3, T0 + 1_148_000));
    r = displayRows(c.snapshot());
    expect(r.map(x => [x.left.slice(0, 2), x.right])).toEqual([['1 ', 'VANN'], ['2 ', '+0,148']]);
    c.apply({ t: 'confirm' });
    expect(displayRows(c.snapshot())[1].right).toBe('+0,148');
    c.apply({ t: 'arm' });
    expect(displayRows(c.snapshot())[0].right).toBe('RÖD');
  });
});

describe('Tidsschema i tävlingen', () => {
  it('sparas med plan-händelsen och kontrolleras', () => {
    const c = new Competition();
    c.apply(setup);
    expect(c.snapshot().plan.firstStart).toBe('10:00');
    c.apply({ t: 'plan', plan: { firstStart: '9:30', intervalS: 80, patrolEvery: 10, patrolMinutes: 3, lunchMinutes: 60, lunchAt: { level: 3 } } });
    expect(c.snapshot().plan).toEqual({ firstStart: '09:30', intervalS: 80, patrolEvery: 10, patrolMinutes: 3, lunchMinutes: 60, lunchAt: { level: 3 } });
    expect(() => c.apply({ t: 'plan', plan: { ...c.snapshot().plan, firstStart: 'nio' } })).toThrow(/TT:MM/);
  });
});

describe('Kanaler', () => {
  it('standard är röd 1 och blå 4 utan start, och 0 betyder ingen start', () => {
    expect(new Competition().snapshot().channels).toEqual({ red: 1, blue: 4 });
    expect(DEFAULT_CHANNELS).toEqual({ red: 1, blue: 4 });
    expect(checkChannels({ start: 0, red: 1, blue: 4 })).toEqual({ red: 1, blue: 4 });
    expect(checkChannels({ start: 5, red: 1, blue: 4 })).toEqual({ start: 5, red: 1, blue: 4 });
    expect(() => checkChannels({ red: 2, blue: 2 })).toThrow(/samma kanal/);
    expect(() => checkChannels({ start: 1, red: 1, blue: 4 })).toThrow(/Startkanalen/);
  });
});

describe('Skyltens lägen', () => {
  it('heatnummer före start', () => {
    const c = new Competition();
    c.apply(setup);
    const r = displayRows(c.snapshot(), { preStart: 'heat' });
    expect(r[0]).toEqual({ left: 'HEAT 1', right: 'ÅK 1' });
    expect(r[1].left).toMatch(/^RÖD \d+  BLÅ \d+$/);
  });
  it('klockan byte för byte som SSF Timing', () => {
    const b = displayBytes({ ...DEFAULT_DISPLAY, emitAddresses: '06,07' }, { kind: 'clock', text: clockText('22:06:16') });
    const hex = b.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');
    expect(hex).toBe('FF 06 A2 D2 00 D3 00 D4 6B 20 20 20 32 32 3A 30 36 3A 31 36 91 FF FF 07 A2 D2 00 D3 00 D4 6B 20 20 20 32 32 3A 30 36 3A 31 36 92 FF');
  });
  it('släckt skylt är samma ram som Display På', () => {
    expect(displayBytes(DEFAULT_DISPLAY, { kind: 'blank' }).slice(-3)).toEqual([0x20, 0xcc, 0xff]);
  });
});

describe('Behörighet', () => {
  it('bara samma dator som servern räknas som lokal', () => {
    const req = (remoteAddress: string, localAddress: string) => ({ socket: { remoteAddress, localAddress } }) as unknown as Parameters<typeof isLocal>[0];
    expect(isLocal(req('127.0.0.1', '127.0.0.1'))).toBe(true);
    expect(isLocal(req('::1', '::1'))).toBe(true);
    expect(isLocal(req('::ffff:192.168.1.10', '::ffff:192.168.1.10'))).toBe(true);
    expect(isLocal(req('192.168.1.23', '192.168.1.10'))).toBe(false);
    expect(isLocal(req('::ffff:192.168.1.23', '::ffff:192.168.1.10'))).toBe(false);
  });
});

describe('WebSocket', () => {
  it('bryggan skickar tider, operatören bekräftar, alla får nytt läge', async () => {
    dir = mkdtempSync(join(tmpdir(), 'psl-'));
    const app = new App(new EventStore(join(dir, 'w.db')));
    const srv = startServer(app, { port: 0, host: '127.0.0.1' });
    await new Promise(r => srv.http.once('listening', r));
    const port = (srv.http.address() as { port: number }).port;

    const open = async (role: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const inbox: ServerMessage[] = [];
      ws.on('message', d => inbox.push(JSON.parse(String(d)) as ServerMessage));
      await new Promise(r => ws.once('open', r));
      ws.send(JSON.stringify({ type: 'hello', role }));
      return { ws, inbox };
    };
    const until = async <T>(f: () => T | undefined): Promise<T> => {
      for (let i = 0; i < 200; i++) { const v = f(); if (v !== undefined) return v; await new Promise(r => setTimeout(r, 5)); }
      throw new Error('timeout');
    };
    const op = await open('operator');
    const br = await open('bridge');
    const view = await open('viewer');

    op.ws.send(JSON.stringify({ type: 'cmd', id: 1, event: setup }));
    op.ws.send(JSON.stringify({ type: 'cmd', id: 2, event: { t: 'arm' } }));
    await until(() => op.inbox.find(m => m.type === 'ack' && m.id === 2));
    for (const [i, e] of [time(2, T0 + 5), time(3, T0 + 7)].entries()) {
      br.ws.send(JSON.stringify({ type: 'time', id: i, time: (e as { time: ClockTime }).time }));
    }
    await until(() => br.inbox.find(m => m.type === 'ack' && m.id === 1));
    // Läsaren får inte ändra.
    view.ws.send(JSON.stringify({ type: 'cmd', id: 9, event: { t: 'confirm' } }));
    const denied = await until(() => view.inbox.find(m => m.type === 'ack' && m.id === 9));
    expect(denied).toMatchObject({ ok: false });

    op.ws.send(JSON.stringify({ type: 'cmd', id: 3, event: { t: 'confirm' } }));
    await until(() => op.inbox.find(m => m.type === 'ack' && m.id === 3));
    const last = await until(() => {
      const s = [...view.inbox].reverse().find((m): m is { type: 'state'; state: Snapshot } => m.type === 'state');
      return s && s.state.recent.length === 1 ? s.state : undefined;
    });
    expect(last.recent[0]).toMatchObject({ first: 'red', diffUs: 2 });

    for (const c of [op, br, view]) c.ws.close();
    await srv.close();
    app.store!.close();
  });
});

describe('BridgeManager', () => {
  it('bygger bryggans argument ur inställningen', async () => {
    const { BridgeManager } = await import('../src/bridge-manager.js');
    const url = 'ws://127.0.0.1:8080/ws';
    expect(BridgeManager.args({ protocol: 'none' }, url)).toBeNull();
    expect(BridgeManager.args({ protocol: 'fds-binary' }, url)).toBeNull(); // port saknas
    expect(BridgeManager.args({ protocol: 'fds-binary', port: 'COM3' }, url)).toEqual(['--server', url, '--protocol', 'fds-binary', '--port', 'COM3']);
    expect(BridgeManager.args({ protocol: 'fds-timer', port: 'COM4', baud: 19200 }, url)).toContain('19200');
  });
});

describe('Klocklogg och manuell simulering', () => {
  it('loggar alla klocktider per dag med rådata, även dubbletter och nekade', async () => {
    const { ClockLog, clockStamp } = await import('../src/clock-log.js');
    const d = mkdtempSync(join(tmpdir(), 'klocklogg-'));
    const log = new ClockLog(join(d, 'klocklogg'), () => new Date(2026, 11, 10, 12).getTime());
    const t: ClockTime = { stampUs: T0 + 1_234_567, channel: 4, seq: 7, manual: false, recalled: true, receivedAtMs: new Date(2026, 11, 10, 12).getTime(), source: 'fds-binary', info: { nummerlapp: 12, missadeFöre: false }, raw: '81 00 10' };
    log.write(t, 'ny');
    log.write(t, 'inte använd; dubblett');
    expect(log.days()).toEqual([expect.objectContaining({ day: '2026-12-10', rows: 2 })]);
    const text = log.read('2026-12-10')!.toString('utf8');
    expect(text.startsWith('﻿Mottagen;')).toBe(true);
    expect(text).toContain(`;${clockStamp(t.stampUs).time};4;7;nej;ja;fds-binary;ny;nummerlapp=12, missadeFöre=nej;81 00 10`);
    expect(text).toContain('"inte använd; dubblett"');
    expect(log.read('../x')).toBeNull();
    expect(clockStamp(0)).toEqual({ day: '2001-01-01', time: '00:00:00.000000' });
    rmSync(d, { recursive: true, force: true });
  });

  it('tangent 1–4 ger impulser bara med "Ingen – manuell simulering", och allt hamnar i klockloggen', async () => {
    const { ClockLog } = await import('../src/clock-log.js');
    const d = mkdtempSync(join(tmpdir(), 'psl-sim-'));
    const app = new App(new EventStore(join(d, 'w.db')));
    const clock = { config: { protocol: 'none' as const } as { protocol: 'none' | 'manual' }, apply: async () => {}, listPorts: async () => [] };
    const srv = startServer(app, { port: 0, host: '127.0.0.1', bridgeManager: clock, clockLog: new ClockLog(join(d, 'klocklogg')) });
    await new Promise(r => srv.http.once('listening', r));
    const port = (srv.http.address() as { port: number }).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const inbox: ServerMessage[] = [];
    ws.on('message', x => inbox.push(JSON.parse(String(x)) as ServerMessage));
    await new Promise(r => ws.once('open', r));
    ws.send(JSON.stringify({ type: 'hello', role: 'operator' }));
    const ack = async (id: number) => {
      for (let i = 0; i < 200; i++) { const m = inbox.find(x => x.type === 'ack' && x.id === id); if (m) return m; await new Promise(r => setTimeout(r, 5)); }
      throw new Error('timeout');
    };
    ws.send(JSON.stringify({ type: 'cmd', id: 1, event: setup }));
    ws.send(JSON.stringify({ type: 'cmd', id: 2, event: { t: 'arm' } }));
    await ack(2);
    ws.send(JSON.stringify({ type: 'sim-impulse', id: 3, channel: 2, stampUs: T0 + 5 }));
    expect(await ack(3)).toMatchObject({ ok: false });
    clock.config.protocol = 'manual';
    ws.send(JSON.stringify({ type: 'sim-impulse', id: 4, channel: 2, stampUs: T0 + 5 }));
    ws.send(JSON.stringify({ type: 'sim-impulse', id: 5, channel: 3, stampUs: T0 + 7 }));
    expect(await ack(5)).toMatchObject({ ok: true });
    expect(app.comp.snapshot().current!.view.phase).toBe('both-finished');

    const list = await (await fetch(`http://127.0.0.1:${port}/api/klocklogg`)).json() as { days: { day: string; rows: number }[] };
    expect(list.days[0]!.rows).toBe(2);
    const csv = await fetch(`http://127.0.0.1:${port}/api/klocklogg/${list.days[0]!.day}.csv`);
    expect(csv.headers.get('content-disposition')).toContain('klocklogg-');
    expect(await csv.text()).toContain('manuell-simulering;ny;simulerad=ja');
    ws.close();
    await srv.close();
    app.store!.close();
    rmSync(d, { recursive: true, force: true });
  });
});
