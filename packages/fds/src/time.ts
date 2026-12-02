/**
 * Gemensam tidsbas för alla FDS-protokoll: mikrosekunder sedan 2001-01-01 00:00
 * i klockans egen tid (TBoxens lokala tid, ingen tidszon tillagd).
 *
 * FDS-Binary och BLE räknar dagar från 2001-01-01. FDS-Timer (Tag Heuer-läget)
 * räknar dagar från 2000-01-01, alltså 366 dagar mer (2000 var skottår).
 */
export const US_PER_DAY = 86_400_000_000;

export function stampUs(daysSince2001: number, secOfDay: number, ms: number, us: number): number {
  return daysSince2001 * US_PER_DAY + secOfDay * 1_000_000 + ms * 1000 + us;
}

export const DAYS_2000_TO_2001 = 366;
