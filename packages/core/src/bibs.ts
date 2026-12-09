/**
 * Nummerlappsserier, t.ex. "2-99, 121-188". Används för att ge nummer till
 * åkare som läggs till för hand och till åkare vars startnummer krockar.
 */

export interface BibSeries {
  ranges: [number, number][];
  error?: string;
}

/** Övre gräns för en öppen serie som "201-". */
export const OPEN_BIB_END = 99_999;

/** Tolka "2-99, 121-188, 200, 301-" (sista utan slut = öppen). Tom text = inga serier (alla nummer tillåtna). */
export function parseBibSeries(text: string): BibSeries {
  const ranges: [number, number][] = [];
  for (const part of text.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:[-–](\d*))?$/.exec(part);
    if (!m) return { ranges, error: `Kan inte tolka "${part}". Skriv t.ex. 2-99, 121-188.` };
    const a = Number(m[1]), b = m[2] === undefined ? a : m[2] === '' ? OPEN_BIB_END : Number(m[2]);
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

/** Kön i klassnamnet: D/F (dam, flickor) före H/P (herr, pojkar). */
const genderKey = (name: string) => (/^\s*[DF]/i.test(name) ? 0 : /^\s*[HP]/i.test(name) ? 1 : 2);
/** Första talet i klassnamnet, t.ex. 11 i "D 11-12". */
const ageKey = (name: string) => Number(/\d+/.exec(name)?.[0] ?? 1e9);

/**
 * Klassordning för nummerlappar: lägsta klass först (yngst), damklass före
 * herrklass i samma ålder. "D 10, H 10, D 11-12, H 11-12, …".
 */
export function classBibOrder(names: readonly string[]): string[] {
  return [...names].sort((a, b) => ageKey(a) - ageKey(b) || genderKey(a) - genderKey(b) || a.localeCompare(b, 'sv'));
}

/**
 * Löpande nummerlappar efter ranking: klasserna i `classBibOrder`, inom klassen
 * rank 1 först (eller i `order` om den ges). Numren tas i tur och ordning ur serierna (från 1 om inga serier).
 */
export function numberByRanking(classes: readonly { className: string; ranked: readonly { id: string }[] }[], series: BibSeries, order?: readonly string[]): { bibs: Map<string, number>; missing: number; ranges: { className: string; first: number; last: number }[] } {
  const byName = new Map(classes.map(c => [c.className, c]));
  const bibs = new Map<string, number>();
  const used = new Set<number>();
  const ranges: { className: string; first: number; last: number }[] = [];
  let missing = 0;
  const names = classBibOrder(classes.map(c => c.className));
  // Egen ordning först; klasser som saknas i den kommer efter, i standardordning.
  const sequence = order ? [...order.filter(n => byName.has(n)), ...names.filter(n => !order.includes(n))] : names;
  for (const name of sequence) {
    let first = 0, last = 0;
    for (const r of byName.get(name)!.ranked) {
      const b = nextFreeBib(series, used);
      if (b === null) { missing++; continue; }
      used.add(b); bibs.set(r.id, b);
      if (!first) first = b;
      last = b;
    }
    if (first) ranges.push({ className: name, first, last });
  }
  return { bibs, missing, ranges };
}
