import { describe, expect, it } from 'vitest';
import { formatSeconds, type Racer, type Status } from '@psl/core';
import { createBracket, confirmRun, getHeat, lanesFor, runningOrder, upcoming, seedOrder, swapLanes, undoRun, scoreRun, decideHeat, RunTimer, ranking, JuryRequiredError, NO_RACER, type RunRecord, type Bracket, type Lane } from '../src/index.js';

const P = 500_000; // tidspåslag 0,50 s (618.15)
const S = 1_000_000;

function racers(n: number): Racer[] {
  return Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, bib: i + 1, firstName: 'Åkare', lastName: `${i + 1}`, club: 'SLK' }));
}

/** Kör ett åk där röd/blå får given måltid (µs) eller status. */
function run(b: Bracket, heat: string, idx: 0 | 1, red: number | Status, blue: number | Status, jury?: Lane): RunRecord {
  const lanes = lanesFor(b, getHeat(b, heat), idx);
  const res = (v: number | Status) => (typeof v === 'number' ? { status: 'OK' as const, finishUs: v } : { status: v });
  const r: RunRecord = { red: lanes.red, blue: lanes.blue, redResult: res(red), blueResult: res(blue), ...(jury ? { juryWinner: jury } : {}) };
  confirmRun(b, heat, idx, r);
  return r;
}

describe('stege (618.16)', () => {
  it('parar 1–32, 2–31 … och summan blir alltid 33', () => {
    const b = createBracket(racers(32), P);
    const first = b.heats.filter(h => h.round === 0 && !h.bronze);
    expect(first).toHaveLength(16);
    for (const h of first) expect(b.racers[h.top!]!.bib + b.racers[h.bottom!]!.bib).toBe(33);
    expect(b.racers[first[0]!.top!]!.bib).toBe(1); // par 1 överst, åker först
    expect(b.racers[first[15]!.top!]!.bib).toBe(2); // par 2 underst, åker sist
  });

  it('vinnaren i par 1 möter vinnaren i par 16 i nästa omgång (618.20)', () => {
    const b = createBracket(racers(32), P);
    const h1 = getHeat(b, 'R0H1');
    expect([b.racers[h1.top!]!.bib, b.racers[h1.bottom!]!.bib]).toEqual([16, 17]);
    expect(seedOrder(8)).toEqual([1, 8, 5, 4, 3, 6, 7, 2]);
  });

  it('lägst startnummer åker röd i åk 1 och banorna byts i åk 2 (618.19)', () => {
    const b = createBracket(racers(8), P);
    const h = getHeat(b, 'R0H0');
    expect(lanesFor(b, h, 0)).toEqual({ red: 'r1', blue: 'r8' });
    run(b, 'R0H0', 0, 10 * S, 10 * S + 100_000);
    expect(lanesFor(b, h, 1)).toEqual({ red: 'r8', blue: 'r1' });
  });

  it('manuellt banbyte före åk 1', () => {
    const b = createBracket(racers(8), P);
    swapLanes(b, 'R0H0');
    expect(lanesFor(b, getHeat(b, 'R0H0'), 0)).toEqual({ red: 'r8', blue: 'r1' });
  });

  it('utan ensamåk går åkare utan motståndare vidare direkt (618.10)', () => {
    const b = createBracket(racers(6), P, { soloRuns: false }); // stege 8, seed 1 och 2 saknar motståndare
    expect(getHeat(b, 'R0H0').walkover).toBe(true);
    expect(getHeat(b, 'R1H0').top).toBe('r1');
    expect(getHeat(b, 'R0H3').winner).toBe('r2');
  });

  it('ensamåk: åk 1 ensam, åk 2 utgår, går vidare efter bekräftat åk', () => {
    const b = createBracket(racers(6), P); // ensamåk är standard
    const h = getHeat(b, 'R0H0');
    expect(h.walkover).toBe(false);
    expect(h.solo).toBe(true);
    expect(getHeat(b, 'R1H0').top).toBe(null);
    expect(lanesFor(b, h, 0)).toEqual({ red: 'r1', blue: NO_RACER });
    expect(() => lanesFor(b, h, 1)).toThrow(/utgår/);
    const order = runningOrder(b).filter(s => s.heatId === 'R0H0');
    expect(order).toEqual([{ heatId: 'R0H0', runIndex: 0 }]);
    expect(upcoming(b, 1)).toEqual([{ heatId: 'R0H0', runIndex: 0 }]);
    confirmRun(b, 'R0H0', 0, { red: 'r1', blue: NO_RACER, redResult: { status: 'OK', finishUs: 1 }, blueResult: { status: 'DNS' } });
    expect(h.winner).toBe('r1');
    expect(h.reason).toMatch(/Ensamåk/);
    expect(getHeat(b, 'R1H0').top).toBe('r1');
    undoRun(b, 'R0H0');
    expect(h.winner).toBe(null);
    expect(getHeat(b, 'R1H0').top).toBe(null);
  });

  it('ensamåk i semifinal ger ensam åkare i lilla finalen och plats 3', () => {
    const b = createBracket(racers(3), P); // stege 4: 1 ensam, 2 mot 3
    const run = (id: string, red: string, blue: string) => confirmRun(b, id, 0, { red, blue, redResult: { status: 'OK', finishUs: 1 }, blueResult: blue ? { status: 'OK', finishUs: 2 } : { status: 'DNS' } });
    run('R0H0', 'r1', NO_RACER);
    run('R0H1', 'r2', 'r3');
    confirmRun(b, 'R0H1', 1, { red: 'r3', blue: 'r2', redResult: { status: 'OK', finishUs: 3 }, blueResult: { status: 'OK', finishUs: 1 } });
    const br = getHeat(b, 'BRONZE');
    expect(br.solo).toBe(true);
    expect(br.top).toBe('r3');
    run('BRONZE', 'r3', NO_RACER);
    expect(ranking(b).find(r => r.racerId === 'r3')?.place).toBe(3);
  });

  it('vägrar fel banor och dubbla startnummer', () => {
    const b = createBracket(racers(8), P);
    expect(() => confirmRun(b, 'R0H0', 0, { red: 'r8', blue: 'r1', redResult: { status: 'OK', finishUs: 1 }, blueResult: { status: 'OK', finishUs: 2 } })).toThrow(/fel bana/);
    expect(() => createBracket([...racers(3), { id: 'x', bib: 2, firstName: '', lastName: '', club: '' }], P)).toThrow(/två gånger/);
  });
});

describe('körordning (618.19, 618.22)', () => {
  it('åk 1 för hela omgången, sedan åk 2; finalerna varvas', () => {
    const b = createBracket(racers(8), P);
    const order = runningOrder(b).map(s => `${s.heatId}:${s.runIndex + 1}`);
    expect(order).toEqual([
      'R0H0:1', 'R0H1:1', 'R0H2:1', 'R0H3:1',
      'R0H0:2', 'R0H1:2', 'R0H2:2', 'R0H3:2',
      'R1H0:1', 'R1H1:1', 'R1H0:2', 'R1H1:2',
      'BRONZE:1', 'R2H0:1', 'BRONZE:2', 'R2H0:2',
    ]);
  });

  it('kön visar bara åk som kan köras', () => {
    const b = createBracket(racers(8), P);
    expect(upcoming(b, 5).map(s => `${s.heatId}:${s.runIndex + 1}`)).toEqual(['R0H0:1', 'R0H1:1', 'R0H2:1', 'R0H3:1']);
    run(b, 'R0H0', 0, 10 * S, 11 * S);
    expect(upcoming(b, 5).map(s => `${s.heatId}:${s.runIndex + 1}`)).toEqual(['R0H1:1', 'R0H2:1', 'R0H3:1', 'R0H0:2']);
  });
});

describe('regler per åk (618.1, 618.24, 618.28)', () => {
  const base = { red: 'a', blue: 'b' };
  const ok = (t: number) => ({ status: 'OK' as const, finishUs: t });

  it('åk 1: vinnaren kan vinna med högst tidspåslaget', () => {
    const s = scoreRun({ ...base, redResult: ok(10 * S), blueResult: ok(12 * S) }, 0, P);
    expect(s.winner).toBe('a');
    expect(s.diffUs).toEqual({ a: 0, b: P });
  });

  it('åk 2: differensen begränsas inte', () => {
    const s = scoreRun({ ...base, redResult: ok(10 * S), blueResult: ok(12 * S) }, 1, P);
    expect(s.diffUs.b).toBe(2 * S);
  });

  it('åk 1: fall eller förseelse ger tidspåslaget, inte utslag', () => {
    for (const st of ['DNF', 'DSQ', 'DNS'] as const) {
      const s = scoreRun({ ...base, redResult: { status: st }, blueResult: ok(10 * S) }, 0, P);
      expect(s.diffUs).toEqual({ a: P, b: 0 });
      expect(s.losesHeat).toBeNull();
    }
  });

  it('åk 2: förseelse förlorar heatet', () => {
    const s = scoreRun({ ...base, redResult: ok(10 * S), blueResult: { status: 'DSQ' } }, 1, P);
    expect(s.losesHeat).toBe('b');
  });

  it('båda ur i åk 1 kräver juryn (618.27)', () => {
    expect(scoreRun({ ...base, redResult: { status: 'DNF' }, blueResult: { status: 'DNF' } }, 0, P).needsJury).toBe(true);
    const s = scoreRun({ ...base, redResult: { status: 'DNF' }, blueResult: { status: 'DNF' }, juryWinner: 'blue' }, 0, P);
    expect(s.diffUs).toEqual({ a: P, b: 0 });
  });
});

describe('heat (618.1, 618.25, 618.27)', () => {
  const bib = (id: string) => (id === 'a' ? 3 : 7);
  const ok = (t: number) => ({ status: 'OK' as const, finishUs: t });
  const r1 = (ra: number, rb: number): RunRecord => ({ red: 'a', blue: 'b', redResult: ok(ra), blueResult: ok(rb) });
  const r2 = (ra: number, rb: number): RunRecord => ({ red: 'b', blue: 'a', redResult: ok(rb), blueResult: ok(ra) });

  it('lägst sammanlagd differens vinner', () => {
    const d = decideHeat('a', 'b', [r1(10 * S, 10.2 * S), r2(10.3 * S, 10 * S)], P, bib);
    expect(d.decided && d.winner).toBe('b'); // a: 0 + 0.3, b: 0.2 + 0
  });

  it('DNF i åk 1 ger påslaget till åk 2: måste vinna åk 2 med mer än påslaget', () => {
    const dnf: RunRecord = { red: 'a', blue: 'b', redResult: { status: 'DNF' }, blueResult: ok(10 * S) };
    const short = decideHeat('a', 'b', [dnf, r2(10 * S, 10.4 * S)], P, bib); // a vinner åk 2 med 0,4
    expect(short.decided && short.winner).toBe('b');
    expect(short.totals).toEqual({ a: P, b: 0.4 * S });
    const enough = decideHeat('a', 'b', [dnf, r2(10 * S, 10.6 * S)], P, bib); // a vinner åk 2 med 0,6
    expect(enough.decided && enough.winner).toBe('a');
  });

  it('förlust i åk 1 ger differensen (högst påslaget) som påslag i åk 2', () => {
    const d = decideHeat('a', 'b', [r1(10 * S, 10.23 * S), r2(10.1 * S, 10 * S)], P, bib);
    expect(d.totals).toEqual({ a: 0.1 * S, b: 0.23 * S });
    expect(d.decided && d.winner).toBe('a');
  });

  it('lika summa: vinnaren av åk 2 går vidare', () => {
    const d = decideHeat('a', 'b', [r1(10 * S, 10.2 * S), r2(10.2 * S, 10 * S)], P, bib);
    expect(d.decided && d.winner).toBe('b');
    expect(d.decided && d.reason).toMatch(/åk 2/);
  });

  it('helt lika: lägst startnummer', () => {
    const d = decideHeat('a', 'b', [r1(10 * S, 10 * S), r2(10 * S, 10 * S)], P, bib);
    expect(d.decided && d.winner).toBe('a');
  });

  it('båda ur i åk 2: åk 1 avgör', () => {
    const out: RunRecord = { red: 'b', blue: 'a', redResult: { status: 'DNF' }, blueResult: { status: 'DNF' } };
    const d = decideHeat('a', 'b', [r1(10.1 * S, 10 * S), out], P, bib);
    expect(d.decided && d.winner).toBe('b');
  });

  it('juryn krävs när båda åker ur i åk 1 och inget beslut finns', () => {
    const b = createBracket(racers(8), P);
    expect(() => run(b, 'R0H0', 0, 'DNF', 'DNF')).toThrow(JuryRequiredError);
    expect(getHeat(b, 'R0H0').runs[0]).toBeNull();
    run(b, 'R0H0', 0, 'DNF', 'DNF', 'blue');
    expect(getHeat(b, 'R0H0').runs[0]).not.toBeNull();
  });
});

describe('ångra', () => {
  it('ångrar avgjort heat och tar bort vinnaren ur nästa omgång', () => {
    const b = createBracket(racers(8), P);
    run(b, 'R0H0', 0, 10 * S, 11 * S);
    run(b, 'R0H0', 1, 11 * S, 10 * S);
    expect(getHeat(b, 'R1H0').top).toBe('r1');
    undoRun(b, 'R0H0');
    expect(getHeat(b, 'R1H0').top).toBeNull();
    expect(getHeat(b, 'R0H0').runs[1]).toBeNull();
  });
});

describe('tidtagning av ett åk', () => {
  it('ordnar efter tidsstämpel även när paketen kommer i omvänd ordning', () => {
    const t = new RunTimer();
    t.arm();
    t.onImpulse({ lane: 'blue', stampUs: 10_000_900, seq: 2 }); // kommer först
    let v = t.view();
    expect(v.phase).toBe('one-finished');
    expect(v.first).toBe('blue');
    expect(v.referenceUs).toBe(10_000_900);
    t.onImpulse({ lane: 'red', stampUs: 10_000_780, seq: 1 }); // kommer sist men tidigare stämpel
    v = t.view();
    expect(v.phase).toBe('both-finished');
    expect(v.first).toBe('red');
    expect(v.diffUs).toBe(120);
    expect(v.reordered).toBe(true);
    expect(v.referenceUs).toBe(10_000_780);
  });

  it('impulser när ingen väntas hamnar bland oparade tider', () => {
    const t = new RunTimer();
    expect(t.onImpulse({ lane: 'red', stampUs: 1, seq: 1 })).toBe(false);
    t.arm();
    t.onImpulse({ lane: 'red', stampUs: 2, seq: 2 });
    expect(t.onImpulse({ lane: 'red', stampUs: 3, seq: 3 })).toBe(false);
    expect(t.unpaired.map(i => i.seq)).toEqual([1, 3]);
  });

  it('Tidtagning redo raderar inget: obekräftade tider blir oparade', () => {
    const t = new RunTimer();
    t.arm();
    t.onImpulse({ lane: 'red', stampUs: 5, seq: 5 });
    t.arm();
    expect(t.view().red.finishUs).toBeUndefined();
    expect(t.unpaired.map(i => i.seq)).toEqual([5]);
  });

  it('rättning: oparad tid tilldelas en bana och markeras manuell', () => {
    const t = new RunTimer();
    t.onImpulse({ lane: 'blue', stampUs: 7, seq: 7 });
    t.arm();
    t.assignUnpaired(0, 'red');
    expect(t.view().red).toEqual({ status: 'OK', finishUs: 7, manual: true });
  });

  it('status på ena banan och tid på andra avslutar åket', () => {
    const t = new RunTimer();
    t.arm();
    t.onImpulse({ lane: 'red', stampUs: 5, seq: 1 });
    t.setStatus('blue', 'DNF');
    expect(t.view().phase).toBe('both-finished');
  });

  it('formaterar med trunkering, inte avrundning', () => {
    expect(formatSeconds(1_234_999, 3)).toBe('1.234');
    expect(formatSeconds(270_000, 2)).toBe('0.27');
    expect(formatSeconds(5, 4)).toBe('0.0000');
  });
});

describe('resultatlista (618.29)', () => {
  it('ger plats 1–8 med utslagna i kvartsfinal rangordnade efter differens', () => {
    const b = createBracket(racers(8), P);
    // Kvartsfinaler: högre seed vinner, med olika marginaler.
    const margins: Record<string, number> = { R0H0: 50_000, R0H1: 300_000, R0H2: 100_000, R0H3: 200_000 };
    for (const id of Object.keys(margins)) run(b, id, 0, 10 * S, 10 * S + margins[id]!);
    for (const id of Object.keys(margins)) run(b, id, 1, 10 * S + margins[id]!, 10 * S);
    // Semifinaler: topp vinner.
    for (const id of ['R1H0', 'R1H1']) run(b, id, 0, 10 * S, 10.1 * S);
    for (const id of ['R1H0', 'R1H1']) run(b, id, 1, 10.1 * S, 10 * S);
    run(b, 'BRONZE', 0, 10 * S, 10.1 * S);
    run(b, 'R2H0', 0, 10 * S, 10.1 * S);
    run(b, 'BRONZE', 1, 10.1 * S, 10 * S);
    run(b, 'R2H0', 1, 10.1 * S, 10 * S);
    const list = ranking(b).map(r => `${r.place}:${r.bib}`);
    expect(list.slice(0, 4)).toEqual(['1:1', '2:2', '3:3', '4:4']);
    // Heat: 1–8, 4–5, 3–6, 2–7. Kvartsfinalförlorare: 8 (0.10), 6 (0.20), 7 (0.40), 5 (0.60)
    expect(list.slice(4)).toEqual(['5:8', '6:6', '7:7', '8:5']);
  });
});
