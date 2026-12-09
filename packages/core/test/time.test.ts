import { describe, expect, it } from 'vitest';
import { formatSeconds, parseTypedRunTime, timeOfDay, timeSv, US_PER_DAY } from '../src/index.js';

describe('tidsformat', () => {
  it('formatSeconds trunkerar', () => {
    expect(formatSeconds(43_839_999)).toBe('43.839');
    expect(formatSeconds(43_839_999, 2)).toBe('43.83');
    expect(formatSeconds(-1_500_000, 2)).toBe('-1.50');
  });
  it('timeSv med decimalkomma och minuter', () => {
    expect(timeSv(3_980_000)).toBe('3,98');
    expect(timeSv(94_009_999)).toBe('1.34,00');
    expect(timeSv(9_999_999, 3)).toBe('9,999');
  });
  it('timeOfDay ur en stämpel, även över dygnsgräns', () => {
    const t = ((11 * 60 + 55) * 60 + 3) * 1e6 + 501_234;
    expect(timeOfDay(t, 2)).toBe('11:55:03.50');
    expect(timeOfDay(t + 3 * US_PER_DAY)).toBe('11:55:03.5012');
  });
  it('parseTypedRunTime', () => {
    expect(parseTypedRunTime('45,12')).toBe(45_120_000);
    expect(parseTypedRunTime('1.02,34')).toBe(62_340_000);
    expect(parseTypedRunTime('1:02.34')).toBe(62_340_000);
    expect(parseTypedRunTime('abc')).toBeNull();
  });
});
