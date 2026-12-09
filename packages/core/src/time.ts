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
