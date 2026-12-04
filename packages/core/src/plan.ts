/**
 * Tidsschema för tävlingsledningen: ungefärliga hålltider per heat utifrån
 * första start, startintervall, haspatrullens pauser och lunch.
 *
 * Tider är minuter sedan midnatt (lokal tid på tävlingsdagen).
 * - Heat n planeras till första start + (n − 1) · intervall + pauser före n.
 * - Haspatrullen: en paus efter vart N:e heat (efter heat N, 2N, …), räknat på
 *   heatnummer. Ingen patrullpaus där lunchen ligger, och ingen efter sista heatet.
 * - Lunch: före en nivå (t.ex. kvartsfinalerna, alla klasser) eller före ett heatnummer.
 */
import type { ScheduledRun } from './schedule.js';

export interface PlanConfig {
  /** Första start, "HH:MM". */
  firstStart: string;
  /** Startintervall mellan heat i sekunder. */
  intervalS: number;
  /** Haspatrull: paus efter vart everyHeats:e heat (0 = ingen). */
  patrolEvery: number;
  patrolMinutes: number;
  /** Lunchens längd i minuter (0 = ingen lunch). */
  lunchMinutes: number;
  /** Var lunchen ligger: före en nivå (1 = finaler, 2 = semifinaler, 3 = kvartsfinaler …) eller före ett heat. */
  lunchAt: { level: number } | { heatNo: number } | null;
}

export const DEFAULT_PLAN: PlanConfig = { firstStart: '10:00', intervalS: 40, patrolEvery: 0, patrolMinutes: 3, lunchMinutes: 0, lunchAt: null };

export type PlanRow =
  | { kind: 'heat'; heatNo: number; at: number }
  | { kind: 'pause'; type: 'patrull' | 'lunch'; at: number; minutes: number; beforeHeat: number };

/** Nivån för ett heat: 1 = finaler (även lilla finalen), 2 = semifinaler … */
export type LevelOf = (slot: ScheduledRun) => number;

/** "HH:MM" → minuter sedan midnatt. */
export function parseClock(s: string): number | null {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(s);
  if (!m) return null;
  const h = +m[1]!, min = +m[2]!;
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/** Minuter sedan midnatt → "HH:MM" (avrundat till hel minut). */
export function formatClock(min: number): string {
  const t = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** "40", "40s", "1m 20s", "1:20", "1 min 20 s", "80 s" → sekunder. */
export function parseInterval(s: string): number | null {
  const t = s.trim().toLowerCase().replace(',', '.');
  let m = /^(\d+):(\d{1,2})$/.exec(t);
  if (m) return +m[1]! * 60 + +m[2]!;
  m = /^(?:(\d+(?:\.\d+)?)\s*m(?:in)?)?\s*(?:(\d+(?:\.\d+)?)\s*s(?:ek)?)?$/.exec(t);
  if (m && (m[1] || m[2])) return Math.round(+(m[1] ?? 0) * 60 + +(m[2] ?? 0));
  m = /^(\d+(?:\.\d+)?)$/.exec(t);
  return m ? Math.round(+m[1]!) : null;
}

/** 80 → "1 min 20 s", 40 → "40 s". */
export function formatInterval(sec: number): string {
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return m ? (s ? `${m} min ${s} s` : `${m} min`) : `${s} s`;
}

/** Var lunchen hamnar: före vilket heatnummer (null = ingen lunch). */
export function lunchBefore(slots: readonly ScheduledRun[], plan: PlanConfig, levelOf: LevelOf): number | null {
  if (!plan.lunchMinutes || !plan.lunchAt) return null;
  if ('heatNo' in plan.lunchAt) {
    const n = plan.lunchAt.heatNo;
    return slots.some(s => s.heatNo === n) && n > 1 ? n : null;
  }
  const lvl = plan.lunchAt.level;
  const first = slots.find(s => levelOf(s) === lvl);
  return first && first.heatNo > 1 ? first.heatNo : null;
}

/** Planerade tider för alla heat, med pauserna som egna rader. */
export function planRows(slots: readonly ScheduledRun[], plan: PlanConfig, levelOf: LevelOf): PlanRow[] {
  const start = parseClock(plan.firstStart);
  if (start === null || !slots.length) return [];
  const interval = Math.max(0, plan.intervalS) / 60;
  const lunch = lunchBefore(slots, plan, levelOf);
  const last = slots[slots.length - 1]!.heatNo;
  const rows: PlanRow[] = [];
  let t = start;
  for (const s of slots) {
    if (s.heatNo > 1) {
      t += interval;
      if (s.heatNo === lunch) {
        rows.push({ kind: 'pause', type: 'lunch', at: t, minutes: plan.lunchMinutes, beforeHeat: s.heatNo });
        t += plan.lunchMinutes;
      } else if (plan.patrolEvery > 0 && plan.patrolMinutes > 0 && (s.heatNo - 1) % plan.patrolEvery === 0 && s.heatNo - 1 < last) {
        rows.push({ kind: 'pause', type: 'patrull', at: t, minutes: plan.patrolMinutes, beforeHeat: s.heatNo });
        t += plan.patrolMinutes;
      }
    }
    rows.push({ kind: 'heat', heatNo: s.heatNo, at: t });
  }
  return rows;
}

export interface PlanStatus {
  /** Minuter efter schemat (negativt = före). */
  lateMin: number;
  /** Senast körda heat, och nästa. */
  lastDone: number | null;
  next: number | null;
  /** Prognos per heat (planerad tid + förseningen) för de heat som återstår. */
  forecast: Map<number, number>;
  /** Planerat och prognostiserat slut (sista heatets start + ett intervall). */
  plannedEnd: number | null;
  forecastEnd: number | null;
}

/**
 * Var vi är jämfört med planen.
 * @param done heatnummer som är körda, med klockslaget (minuter sedan midnatt) då de bekräftades
 * @param now klockslaget nu
 *
 * Förseningen är hur mycket senare det senast körda heatet blev klart än planerat
 * (planerad start + ett intervall). Om nästa heat redan borde ha startat räknas
 * förseningen från nu i stället, så att den växer medan vi väntar. Återstående
 * heat flyttas lika mycket; pauserna antas hållas (gissning, de kan kortas).
 */
export function planStatus(rows: readonly PlanRow[], plan: PlanConfig, done: ReadonlyMap<number, number>, now: number): PlanStatus {
  const heats = rows.filter((r): r is Extract<PlanRow, { kind: 'heat' }> => r.kind === 'heat');
  const at = new Map(heats.map(h => [h.heatNo, h.at]));
  const interval = Math.max(0, plan.intervalS) / 60;
  let lastDone: number | null = null;
  for (const h of heats) if (done.has(h.heatNo)) lastDone = h.heatNo;
  const next = heats.find(h => !done.has(h.heatNo))?.heatNo ?? null;
  let late = 0;
  if (lastDone !== null) late = done.get(lastDone)! - (at.get(lastDone)! + interval);
  if (next !== null && now > at.get(next)!) late = Math.max(late, now - at.get(next)!);
  const forecast = new Map<number, number>();
  for (const h of heats) if (!done.has(h.heatNo)) forecast.set(h.heatNo, h.at + late);
  const lastHeat = heats[heats.length - 1];
  const plannedEnd = lastHeat ? lastHeat.at + interval : null;
  const forecastEnd = plannedEnd === null ? null : next === null ? (lastDone !== null ? done.get(lastDone)! : plannedEnd) : plannedEnd + late;
  return { lateMin: late, lastDone, next, forecast, plannedEnd, forecastEnd };
}
