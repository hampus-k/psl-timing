import { describe, expect, it } from 'vitest';
import {
  AlpineRace, classResults, emptyAlpineSetup, defaultResultMode, drawBibs, hideUnrankedTimes, run1Order, run2Order,
  type AlpineSetup, type AlpineRacer,
} from '@psl/alpine';

const S = 1_000_000;
const racer = (id: string, classId: string, bib = 0, last = id): AlpineRacer => ({ id, bib, firstName: 'F' + id, lastName: last, club: 'SSLK', classId });

function setup(over: Partial<AlpineSetup> = {}): AlpineSetup {
  return {
    name: 'Klubbtävling', discipline: 'SL', runs: 2, run2: 'reverse', dnfRun2: false,
    classes: [
      { id: 'u8', name: 'U8 Mix', resultMode: 'unranked', unrankedSort: 'bib' },
      { id: 'd10', name: 'D 9-10', resultMode: 'ranked', unrankedSort: 'bib' },
    ],
    racers: [racer('a', 'u8', 1, 'Ek'), racer('b', 'u8', 2, 'Al'), racer('c', 'd10', 11), racer('d', 'd10', 12), racer('e', 'd10', 13)],
    firstBib: 1, gap: 5,
    ...over,
  };
}

let seq = 0;
const imp = (race: AlpineRace, channel: number, sec: number) => race.impulse({ id: `i${++seq}`, channel, stampUs: Math.round(sec * S), manual: false });

describe('lottning', () => {
  it('lottar inom klass, i klassordning med lucka, och är deterministisk', () => {
    const s = setup({ racers: setup().racers.map(r => ({ ...r, bib: 0 })) });
    const a = drawBibs(s, 42), b = drawBibs(s, 42);
    expect(a).toEqual(b);
    const bibs = (cls: string) => a.filter(r => r.classId === cls).map(r => r.bib).sort((x, y) => x - y);
    expect(bibs('u8')).toEqual([1, 2]);
    expect(bibs('d10')).toEqual([8, 9, 10]);
    const other = drawBibs(s, 7);
    expect(other.map(r => r.bib).sort()).toEqual(a.map(r => r.bib).sort());
  });

  it('startordning åk 2: omvänd inom klass, DNS stryks, DNF efter om tillåtet', () => {
    const race = new AlpineRace(setup({ dnfRun2: true }));
    race.startRun(1);
    expect(race.queue).toEqual(['a', 'b', 'c', 'd', 'e']);
    for (const [i, id] of ['a', 'b', 'c', 'd'].entries()) {
      imp(race, 1, 100 + i * 20);
      if (id === 'd') { race.act({ a: 'dnf', racerId: 'd' }); continue; }
      imp(race, 4, 130 + i * 20);
    }
    race.act({ a: 'dns', racerId: 'e' });
    expect(run2Order(race.setup, race.ridesOf(1))).toEqual(['b', 'a', 'c', 'd']);
    expect(run2Order({ ...race.setup, dnfRun2: false }, race.ridesOf(1))).toEqual(['b', 'a', 'c']);
    expect(run2Order({ ...race.setup, run2: 'same' }, race.ridesOf(1))).toEqual(['a', 'b', 'c', 'd']);
    expect(run1Order(race.setup)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('köer', () => {
  it('start till översta i kön, mål till den som varit längst i banan, mellantid till äldsta utan', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    imp(race, 1, 100); // a
    imp(race, 1, 110); // b
    expect(race.course).toEqual(['a', 'b']);
    imp(race, 2, 115); // a mellantid 1
    imp(race, 2, 125); // b mellantid 1
    imp(race, 3, 126); // a mellantid 2
    imp(race, 4, 140); // a mål
    expect(race.course).toEqual(['b']);
    const a = race.ride(1, 'a')!;
    expect(a.status).toBe('OK');
    expect(a.finishUs! - a.startUs!).toBe(40 * S);
    expect(a.splits).toEqual([115 * S, 126 * S]);
    expect(race.ride(1, 'b')!.splits).toEqual([125 * S, null]);
  });

  it('impulser som inte passar blir oparade, även för kort åktid', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    imp(race, 4, 50);            // ingen i banan
    imp(race, 1, 100);           // a
    imp(race, 4, 101);           // under minsta åktid
    expect(race.unpaired.map(u => u.channel)).toEqual([4, 4]);
    expect(race.course).toEqual(['a']);
  });

  it('minsta tid till mellantid och mål: för tidiga impulser kopplas inte', () => {
    const race = new AlpineRace(setup(), { start: 1, inter: [2, 3], finish: 4, minInterS: [10, 0], minFinishS: 35 });
    race.startRun(1);
    imp(race, 1, 100);                                   // a startar
    expect(imp(race, 2, 105)).toBe(false);               // personal vid M1 efter 5 s: struntas i
    imp(race, 2, 112);                                   // a vid M1 efter 12 s
    imp(race, 4, 120);                                   // mål efter 20 s: oparad
    expect(race.course).toEqual(['a']);
    imp(race, 4, 136.5);                                 // a i mål efter 36,5 s
    const r = race.ride(1, 'a')!;
    expect(r.splits[0]).toBe(112 * S);
    expect(r.finishUs).toBe(136.5 * S);
    expect(race.unpaired.map(u => u.stampUs)).toEqual([120 * S]);
  });

  it('en mellantid som inte passar någon struntas i (inte oparad)', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    expect(race.impulse({ id: 's0', channel: 2, stampUs: 90 * S, manual: false })).toBe(false); // ingen i banan
    imp(race, 1, 100);
    imp(race, 2, 110);
    expect(race.impulse({ id: 's1', channel: 2, stampUs: 111 * S, manual: false })).toBe(false); // redan passerad
    expect(race.unpaired).toEqual([]);
    expect(race.ride(1, 'a')!.splits[0]).toBe(110 * S);
  });

  it('spärrad start och mål: impulserna blir oparade och ingen flyttas', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    race.act({ a: 'lock', gate: 'start', on: true });
    imp(race, 1, 100);
    expect(race.queue[0]).toBe('a');
    expect(race.course).toEqual([]);
    race.act({ a: 'lock', gate: 'start', on: false });
    imp(race, 1, 110);
    race.act({ a: 'lock', gate: 'finish', on: true });
    imp(race, 4, 140);
    expect(race.course).toEqual(['a']);
    expect(race.unpaired.map(u => u.channel)).toEqual([1, 4]);
    expect(race.view().locked).toEqual({ start: false, finish: true });
  });

  it('spärren visar sedan när och hur många impulser som blivit oparade', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    race.act({ a: 'lock', gate: 'start', on: true, atMs: 1234 });
    imp(race, 1, 100);
    imp(race, 1, 101);
    imp(race, 4, 102); // mål är öppet: räknas inte
    expect(race.view().locks).toEqual({ start: { atMs: 1234, blocked: 2 }, finish: null });
    race.act({ a: 'lock', gate: 'start', on: true, atMs: 9999 }); // redan spärrad: ingen ändring
    expect(race.view().locks.start).toEqual({ atMs: 1234, blocked: 2 });
    race.act({ a: 'lock', gate: 'start', on: false });
    expect(race.view().locks.start).toBeNull();
  });

  it('föråkare A, B … får start och mål men räknas inte i resultatet', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    race.act({ a: 'forerunner' });
    race.act({ a: 'forerunner' });
    expect(race.queue.slice(0, 3)).toEqual(['föråkare:A', 'föråkare:B', 'a']);
    race.act({ a: 'dns', racerId: 'föråkare:B' });
    expect(race.queue[1]).toBe('a');
    imp(race, 1, 100); imp(race, 4, 130);
    expect(race.ride(1, 'föråkare:A')!.status).toBe('OK');
    race.act({ a: 'forerunner' });
    expect(race.queue[0]).toBe('föråkare:B');
    const rows = classResults(race.setup, race.view().rides, 1).flatMap(c => c.rows);
    expect(rows.some(r => r.racer.id.startsWith('föråkare'))).toBe(false);
  });

  it('föråkarläge: varje start blir nästa föråkare tills det slås av', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    race.act({ a: 'forerunnerMode', on: true });
    imp(race, 1, 100); imp(race, 1, 110);
    expect(race.course).toEqual(['föråkare:A', 'föråkare:B']);
    expect(race.queue[0]).toBe('a');
    imp(race, 4, 130);
    expect(race.ride(1, 'föråkare:A')!.status).toBe('OK');
    race.act({ a: 'forerunnerMode', on: false });
    imp(race, 1, 140);
    expect(race.course).toEqual(['föråkare:B', 'a']);
  });

  it('strukna åkare startar inte och står inte i resultatet', () => {
    const s = setup();
    s.racers = s.racers.map(r => (r.id === 'c' ? { ...r, struck: true } : r));
    const race = new AlpineRace(s);
    race.startRun(1);
    expect(race.queue).toEqual(['a', 'b', 'd', 'e']);
    expect(classResults(race.setup, race.view().rides, 1)[1]!.rows.map(r => r.racer.id)).toEqual(['d', 'e']);
  });

  it('dubbletter av samma impuls ignoreras', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    race.impulse({ id: 'x', channel: 1, stampUs: 100 * S, manual: false });
    race.impulse({ id: 'x', channel: 1, stampUs: 100 * S, manual: false });
    expect(race.course).toEqual(['a']);
    expect(race.queue[0]).toBe('b');
  });

  it('åkare i mål kan flyttas tillbaka till banan eller till start; tiderna blir oparade', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    imp(race, 1, 100);
    imp(race, 4, 140);
    expect(race.done.map(d => d.racerId)).toEqual(['a']);
    race.act({ a: 'toCourse', racerId: 'a' });
    expect(race.course).toEqual(['a']);
    expect(race.done).toEqual([]);
    expect(race.unpaired.map(u => u.channel)).toEqual([4]);
    // Nästa målimpuls går till åkaren igen.
    imp(race, 4, 150);
    expect(race.ride(1, 'a')!.finishUs).toBe(150 * S);
    race.act({ a: 'back', racerId: 'a' });
    expect(race.queue[0]).toBe('a');
    expect(race.done).toEqual([]);
    expect(race.unpaired.map(u => u.channel).sort()).toEqual([1, 4, 4]);
    const r = race.ride(1, 'a')!;
    expect(r.status).toBeNull();
    expect(() => race.act({ a: 'toCourse', racerId: 'a' })).toThrow(/inte i mål/);
  });

  it('tillbaka till start lägger tiderna bland de oparade', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    imp(race, 1, 100);
    race.act({ a: 'back', racerId: 'a' });
    expect(race.queue[0]).toBe('a');
    expect(race.unpaired).toHaveLength(1);
    const id = race.unpaired[0]!.id;
    race.act({ a: 'assign', impulseId: id, racerId: 'a', pos: 'start' });
    expect(race.course).toEqual(['a']);
    expect(race.unpaired).toHaveLength(0);
  });

  it('kopplar en oparad måltid och ersätter en tidigare', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    imp(race, 1, 100);
    imp(race, 4, 102); // för kort → oparad
    const early = race.unpaired[0]!.id;
    imp(race, 4, 140);
    expect(race.ride(1, 'a')!.status).toBe('OK');
    race.act({ a: 'assign', impulseId: early, racerId: 'a', pos: 'finish' });
    expect(race.ride(1, 'a')!.finishUs).toBe(102 * S);
    expect(race.unpaired.map(u => u.stampUs)).toEqual([140 * S]);
    race.act({ a: 'discard', impulseId: race.unpaired[0]!.id });
    expect(race.unpaired).toEqual([]);
    imp(race, 1, 200); imp(race, 1, 201); imp(race, 1, 202); imp(race, 1, 203); imp(race, 1, 204); // 4 till startkön, sedan oparad
    imp(race, 9, 205); imp(race, 4, 50);
    expect(race.unpaired.map(u => u.channel).sort()).toEqual([1, 4, 9]);
    race.act({ a: 'discardAll', side: 'finish' });
    expect(race.unpaired.map(u => u.channel)).toEqual([1]);
    race.act({ a: 'discardAll', side: 'start' });
    expect(() => race.act({ a: 'discardAll', side: 'start' })).toThrow(/Inga/);
  });

  it('DNF sätts bara av tidtagaren och kan ångras', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    imp(race, 1, 100);
    imp(race, 1, 120);
    race.act({ a: 'dnf', racerId: 'a' });
    imp(race, 4, 150); // går till b, inte a
    expect(race.ride(1, 'b')!.status).toBe('OK');
    race.act({ a: 'clear', racerId: 'a' });
    expect(race.course).toEqual(['a']);
  });

  it('DSQ med orsak, omåk sist i kön, flytta i kön, byt måltider', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    imp(race, 1, 100); imp(race, 1, 110);
    imp(race, 4, 140); imp(race, 4, 145);
    race.act({ a: 'swap', racerA: 'a', racerB: 'b' });
    expect(race.ride(1, 'a')!.finishUs).toBe(145 * S);
    expect(() => race.act({ a: 'dsq', racerId: 'a', reason: '' })).toThrow(/orsak/);
    race.act({ a: 'dsq', racerId: 'a', reason: 'Port 12' });
    race.act({ a: 'move', racerId: 'e', to: 0 });
    expect(race.queue).toEqual(['e', 'c', 'd']);
    race.act({ a: 'move', racerId: 'e', to: race.queue.length });
    expect(race.queue).toEqual(['c', 'd', 'e']);
    race.act({ a: 'move', racerId: 'e', to: 0 });
    race.act({ a: 'rerun', racerId: 'b' });
    expect(race.queue).toEqual(['e', 'c', 'd', 'b']);
    expect(race.ride(1, 'b')!.finishUs).toBeUndefined();
  });

  it('åk 2 kräver tom startkö och bana', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    expect(() => race.startRun(2)).toThrow(/inte klart/);
    for (const id of ['a', 'b', 'c', 'd', 'e']) race.act({ a: 'dns', racerId: id });
    race.startRun(2);
    expect(race.queue).toEqual([]);
  });

  it('handinskriven tid', () => {
    const race = new AlpineRace(setup());
    race.startRun(1);
    race.act({ a: 'manual', racerId: 'c', runUs: 33.456 * S });
    expect(race.ride(1, 'c')!.status).toBe('OK');
    expect(race.queue).not.toContain('c');
  });
});

describe('resultat', () => {
  function played() {
    const race = new AlpineRace(setup({ runs: 2 }));
    race.startRun(1);
    // a, b (U8); c, d, e (D 9-10)
    const t1: Record<string, number> = { a: 50, b: 45, c: 40.004, d: 40.009, e: 39 };
    let t = 100;
    for (const id of ['a', 'b', 'c', 'd', 'e']) { imp(race, 1, t); imp(race, 4, t + t1[id]!); t += 100; }
    race.act({ a: 'dsq', racerId: 'e', reason: 'Port 4' });
    race.startRun(2);
    expect(race.queue).toEqual(['b', 'a', 'd', 'c']);
    const t2: Record<string, number> = { b: 44, a: 49, d: 41, c: 41.001 };
    for (const id of race.queue.slice()) { imp(race, 1, t); imp(race, 4, t + t2[id]!); t += 100; }
    return race;
  }

  it('åk 1: lika tid efter trunkering ger samma placering, högre startnummer först; DSQ sist', () => {
    const race = played();
    const d10 = classResults(race.setup, race.view().rides, 1)[1]!;
    expect(d10.rows.map(r => [r.racer.id, r.rank ?? r.status])).toEqual([['d', 1], ['c', 1], ['e', 'DSQ']]);
    expect(d10.rows[2]!.dsqReason).toBe('Port 4');
  });

  it('totalt är summan av trunkerade åktider', () => {
    const race = played();
    const d10 = classResults(race.setup, race.view().rides, 'total')[1]!;
    expect(d10.rows.map(r => [r.racer.id, r.rank ?? r.status, r.timeUs])).toEqual([
      ['d', 1, 81 * S],
      ['c', 1, 81 * S],
      ['e', 'DSQ', null],
    ]);
  });

  it('U8 utan placering sorteras på startnummer eller namn och tiderna döljs utåt', () => {
    const race = played();
    const u8 = classResults(race.setup, race.view().rides, 'total')[0]!;
    expect(u8.rows.map(r => r.racer.id)).toEqual(['a', 'b']);
    expect(u8.rows.every(r => r.rank === undefined)).toBe(true);
    const byName = { ...race.setup, classes: race.setup.classes.map(c => c.id === 'u8' ? { ...c, unrankedSort: 'name' as const } : c) };
    expect(classResults(byName, race.view().rides, 'total')[0]!.rows.map(r => r.racer.id)).toEqual(['b', 'a']);
    const pub = hideUnrankedTimes(race.setup, race.view().rides);
    expect(pub.filter(r => r.racerId === 'a').every(r => r.finishUs === undefined && r.hidden)).toBe(true);
    expect(pub.find(r => r.racerId === 'c')!.finishUs).toBeDefined();
  });

  it('U8 och yngre är utan placering som standard', () => {
    expect(defaultResultMode('U8 Mix')).toBe('unranked');
    expect(defaultResultMode('H 7-8')).toBe('unranked');
    expect(defaultResultMode('D 11-12')).toBe('ranked');
    expect(defaultResultMode('Herrar')).toBe('ranked');
    expect(defaultResultMode('U10')).toBe('ranked');
  });
});

describe('kontroller i paketet', () => {
  it('configure och setChannels kastar vid fel', () => {
    const race = new AlpineRace(emptyAlpineSetup());
    const bad = { ...emptyAlpineSetup(), classes: [{ id: 'a', name: 'A', resultMode: 'ranked' as const, unrankedSort: 'bib' as const }], racers: [
      { id: 'x', bib: 1, firstName: 'A', lastName: 'A', club: '', classId: 'a' }, { id: 'y', bib: 1, firstName: 'B', lastName: 'B', club: '', classId: 'a' }] };
    expect(() => race.configure(bad)).toThrow(/Startnummer 1 finns två gånger/);
    expect(() => race.setChannels({ start: 1, inter: [0, 0], finish: 1 })).toThrow(/samma kanal/);
    expect(() => race.startRun(1)).toThrow(/Inga åkare/);
  });
});
