/** Tidsformat, gemensamt för alla tävlingsformer. Tider i µs. */

/** Formatera µs som sekunder med givet antal decimaler, trunkerat (inte avrundat) som tidtagning brukar. */
export function formatSeconds(us: number, decimals: 2 | 3 | 4 = 3): string {
  const neg = us < 0;
  const abs = Math.abs(us);
  const unit = 10 ** (6 - decimals);
  const t = Math.floor(abs / unit);
  const s = Math.floor(t / 10 ** decimals);
  const frac = String(t % 10 ** decimals).padStart(decimals, '0');
  return `${neg ? '-' : ''}${s}.${frac}`;
}

export const US_PER_DAY = 86_400_000_000;

/** Klockslag ur en TBox-stämpel: HH:MM:SS.ffff (decimals 1–4). */
export function timeOfDay(stampUs: number, decimals = 4): string {
  const us = ((stampUs % US_PER_DAY) + US_PER_DAY) % US_PER_DAY;
  const s = Math.floor(us / 1e6);
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  const frac = Math.floor((us % 1e6) / 10 ** (6 - decimals));
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}.${p(frac, decimals)}`;
}

/** "2,34" – sekunder med decimalkomma och given precision, trunkerat. Över en minut: "1.02,34". */
export function timeSv(us: number, decimals: 2 | 3 = 2): string {
  const unit = 10 ** (6 - decimals);
  const t = Math.floor(us / unit);
  const frac = String(t % 10 ** decimals).padStart(decimals, '0');
  const s = Math.floor(t / 10 ** decimals);
  if (s < 60) return `${s},${frac}`;
  return `${Math.floor(s / 60)}.${String(s % 60).padStart(2, '0')},${frac}`;
}

/** Tolka en åktid som tidtagaren skriver: "45,12", "45.12" eller "1.02,34" / "1:02.34". */
export function parseTypedRunTime(text: string): number | null {
  const m = /^\s*(?:(\d+)[:.](?=\d{2}[,.]))?(\d{1,3})[,.](\d{1,3})\s*$/.exec(text);
  if (!m) return null;
  const min = Number(m[1] ?? 0), s = Number(m[2]), frac = m[3]!.padEnd(3, '0');
  return ((min * 60 + s) * 1000 + Number(frac)) * 1000;
}
