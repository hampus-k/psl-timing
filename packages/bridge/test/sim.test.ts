import { afterEach, describe, expect, it, vi } from 'vitest';
import { FrameDecoder } from '@psl/fds';
import { DEFAULT_ALPINE_RULES, DEFAULT_PSL_RULES, parseSpan, SimTransport, type SimRules } from '../src/sim.js';

/** Kanalerna i de impulser simulatorn skickar, i ordning. */
async function channels(rules: SimRules, ms: number): Promise<number[]> {
  vi.useFakeTimers();
  const sim = new SimTransport(rules);
  const out: number[] = [];
  const dec = new FrameDecoder(f => out.push(f.payload[11]!));
  sim.onData(c => dec.push(c));
  await sim.open();
  await vi.advanceTimersByTimeAsync(ms);
  await sim.close();
  return out;
}

afterEach(() => { vi.useRealTimers(); });

describe('klocksimulatorns regler', () => {
  it('tolkar intervall', () => {
    expect(parseSpan('8')).toEqual([8, 8]);
    expect(parseSpan('6-10')).toEqual([6, 10]);
    expect(parseSpan('0,5–1,5')).toEqual([0.5, 1.5]);
    expect(() => parseSpan('10-6')).toThrow(/minst/);
    expect(() => parseSpan('abc')).toThrow(/tolka/);
  });

  it('alpint: start, mellantider, mål, DNF och antal', async () => {
    const r: SimRules = { ...DEFAULT_ALPINE_RULES, interval: [5, 5], run: [3, 3], splits: 1, dnfEvery: 2, count: 3 };
    // Åkare 1: 1 2 4, åkare 2: bara start (DNF), åkare 3: 1 2 4; sedan slut.
    expect(await channels(r, 60_000)).toEqual([1, 2, 4, 1, 1, 2, 4]);
  });

  it('alpint: inga mellantider', async () => {
    const r: SimRules = { ...DEFAULT_ALPINE_RULES, interval: [5, 5], run: [3, 3], splits: 0, dnfEvery: 0, count: 2 };
    expect(await channels(r, 60_000)).toEqual([1, 4, 1, 4]);
  });

  it('PSL: röd och blå per heat, tappad målgång', async () => {
    const r: SimRules = { ...DEFAULT_PSL_RULES, interval: [5, 5], run: [2, 2], diff: 0, reverseEvery: 0, dropEvery: 2, count: 2 };
    const ch = await channels(r, 60_000);
    expect(ch.filter(c => c === 1).length + ch.filter(c => c === 4).length).toBe(3); // ett heat tappar en
    expect(ch.every(c => c === 1 || c === 4)).toBe(true);
  });
});
