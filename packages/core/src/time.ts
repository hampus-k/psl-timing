/** Tidsformat och rullande tid, gemensamt för alla tävlingsformer. Tider i µs. */

/**
 * Rullande tid för visning: tid sedan första målgång, beräknad lokalt från
 * referensstämpeln och en uppskattad koppling klocktid ↔ lokal tid.
 * offsetUs = klocktid − lokal tid (servern håller den uppdaterad).
 */
export function rollingUs(referenceUs: number, localNowUs: number, offsetUs: number): number {
  return Math.max(0, localNowUs + offsetUs - referenceUs);
}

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
