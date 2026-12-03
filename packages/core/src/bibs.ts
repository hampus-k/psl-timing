/**
 * Nummerlappsserier, t.ex. "2-99, 121-188". Används för att ge nummer till
 * åkare som läggs till för hand och till åkare vars startnummer krockar.
 */

export interface BibSeries {
  ranges: [number, number][];
  error?: string;
}

/** Tolka "2-99, 121-188, 200". Tom text = inga serier (alla nummer tillåtna). */
export function parseBibSeries(text: string): BibSeries {
  const ranges: [number, number][] = [];
  for (const part of text.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:[-–](\d+))?$/.exec(part);
    if (!m) return { ranges, error: `Kan inte tolka "${part}". Skriv t.ex. 2-99, 121-188.` };
    const a = Number(m[1]), b = Number(m[2] ?? m[1]);
    if (a < 1 || b < a) return { ranges, error: `Serien ${part} är ogiltig.` };
    ranges.push([a, b]);
  }
  ranges.sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i]![0] <= ranges[i - 1]![1]) return { ranges, error: 'Serierna överlappar varandra.' };
  }
  return { ranges };
}

export const inSeries = (s: BibSeries, bib: number) => !s.ranges.length || s.ranges.some(([a, b]) => bib >= a && bib <= b);

export const seriesSize = (s: BibSeries) => s.ranges.reduce((n, [a, b]) => n + b - a + 1, 0);

/** Lägsta lediga nummer i serierna (eller efter högsta använda om inga serier). null om slut. */
export function nextFreeBib(s: BibSeries, used: ReadonlySet<number>): number | null {
  if (!s.ranges.length) {
    let n = 1;
    while (used.has(n)) n++;
    return n;
  }
  for (const [a, b] of s.ranges) for (let n = a; n <= b; n++) if (!used.has(n)) return n;
  return null;
}

/** Nummer som används mer än en gång. */
export function duplicateBibs(bibs: readonly number[]): number[] {
  const seen = new Set<number>(), dup = new Set<number>();
  for (const b of bibs) (seen.has(b) ? dup : seen).add(b);
  return [...dup].sort((a, b) => a - b);
}
