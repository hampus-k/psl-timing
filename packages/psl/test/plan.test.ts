import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN, formatClock, parseClock, parseInterval, planRows, planStatus, type PlanConfig } from '../src/plan.js';
import type { ScheduledRun } from '../src/schedule.js';

const slots = (n: number): ScheduledRun[] => Array.from({ length: n }, (_, i) => ({ classId: 'A', heatId: `h${i}`, runIndex: 0, heatNo: i + 1 }));
// Heat 1–8 nivå 3 (kvartsfinal), 9–12 nivå 2, 13–16 nivå 1.
const levelOf = (s: ScheduledRun) => (s.heatNo <= 8 ? 3 : s.heatNo <= 12 ? 2 : 1);
const plan = (p: Partial<PlanConfig>): PlanConfig => ({ ...DEFAULT_PLAN, firstStart: '10:00', intervalS: 60, ...p });
const heatAt = (rows: ReturnType<typeof planRows>, n: number) => formatClock(rows.find(r => r.kind === 'heat' && r.heatNo === n)!.at);

describe('Tidsschema', () => {
  it('tolkar tider och intervall', () => {
    expect(parseClock('9:30')).toBe(570);
    expect(parseClock('09.30')).toBe(570);
    expect(parseClock('25:00')).toBeNull();
    expect(parseInterval('40')).toBe(40);
    expect(parseInterval('40s')).toBe(40);
    expect(parseInterval('1m 20s')).toBe(80);
    expect(parseInterval('1 min 20 s')).toBe(80);
    expect(parseInterval('1:20')).toBe(80);
    expect(parseInterval('hej')).toBeNull();
  });

  it('startintervall mellan heat', () => {
    const r = planRows(slots(4), plan({ intervalS: 80 }), levelOf);
    expect([1, 2, 3, 4].map(n => heatAt(r, n))).toEqual(['10:00', '10:01', '10:03', '10:04']);
  });

  it('haspatrull efter vart N:e heat, inte efter sista', () => {
    const r = planRows(slots(10), plan({ patrolEvery: 5, patrolMinutes: 3 }), levelOf);
    expect(r.filter(x => x.kind === 'pause')).toEqual([{ kind: 'pause', type: 'patrull', at: 605, minutes: 3, beforeHeat: 6 }]);
    expect(heatAt(r, 5)).toBe('10:04');
    expect(heatAt(r, 6)).toBe('10:08');
  });

  it('lunch före en omgång ersätter patrullpausen där', () => {
    const r = planRows(slots(16), plan({ patrolEvery: 4, patrolMinutes: 3, lunchMinutes: 60, lunchAt: { level: 2 } }), levelOf);
    const pauses = r.filter(x => x.kind === 'pause').map(x => x.kind === 'pause' && `${x.type}@${x.beforeHeat}`);
    expect(pauses).toEqual(['patrull@5', 'lunch@9', 'patrull@13']);
    expect(heatAt(r, 9)).toBe('11:11'); // 10:00 + 8 min + patrull 3 + lunch 60
  });

  it('lunch före ett visst heat', () => {
    const r = planRows(slots(6), plan({ lunchMinutes: 30, lunchAt: { heatNo: 4 } }), levelOf);
    expect(heatAt(r, 4)).toBe('10:33');
  });

  it('läget: efter schemat, och förseningen växer medan vi väntar', () => {
    const p = plan({});
    const r = planRows(slots(6), p, levelOf);
    // Heat 1 och 2 klara, heat 2 klart 10:07 (planerat 10:01 + 1 min) → 5 min efter.
    let st = planStatus(r, p, new Map([[1, 601], [2, 607]]), 607);
    expect(st).toMatchObject({ lastDone: 2, next: 3, lateMin: 5 });
    expect(formatClock(st.forecast.get(3)!)).toBe('10:07');
    expect(formatClock(st.forecastEnd!)).toBe('10:11');
    // Klockan 10:15 och heat 3 har inte startat: 13 min efter.
    st = planStatus(r, p, new Map([[1, 601], [2, 607]]), 615);
    expect(st.lateMin).toBe(13);
  });

  it('före schemat och före första start', () => {
    const p = plan({});
    const r = planRows(slots(6), p, levelOf);
    expect(planStatus(r, p, new Map([[1, 600], [2, 600.5], [3, 601]]), 601).lateMin).toBe(-2);
    expect(planStatus(r, p, new Map(), 590)).toMatchObject({ lateMin: 0, next: 1, lastDone: null });
  });
});
