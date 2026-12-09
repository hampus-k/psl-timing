/** Hjälp för de alpina vyerna. */
import type { AlpineClass, AlpineRacer, AlpineView, Discipline, Ride, RunNo, TaClass } from '@psl/alpine';
import { defaultResultMode } from '@psl/alpine';
import type { TaEntry } from './entryfile';
import { fold } from './entryfile';

/** Disciplin ur anmälningsfilens text. null = parallell eller okänd. */
export function disciplineOf(text: string | undefined): Discipline | null {
  const t = fold(text ?? '');
  if (!t || /parallel/.test(t)) return null;
  if (/stor|giant|^gs$/.test(t)) return 'GS';
  if (/super|^sg$/.test(t)) return 'SG';
  if (/stort|down|^dh$/.test(t)) return 'DH';
  if (/slalom|^sl$/.test(t)) return 'SL';
  return null;
}

/** Sorteringsnyckel för klassnamn: ålder, sedan dam före herr (Hampus 2026-12-03), mix sist. */
function classKey(name: string): [number, number, string] {
  const m = /(\d{1,2})/.exec(name);
  const age = m ? Number(m[1]) : 99;
  const f = fold(name);
  const g = /^(d|f|dam|flick)/.test(f) ? 0 : /^(h|p|herr|poj)/.test(f) ? 1 : 2;
  return [age, g, name];
}

export function defaultClassOrder(names: string[]): string[] {
  return [...names].sort((a, b) => {
    const x = classKey(a), y = classKey(b);
    return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2], 'sv');
  });
}

const classId = (name: string) => 'k-' + fold(name).replace(/\s+/g, '-');

/** Anmälda → klasser och åkare (utan startnummer). */
export function fromEntries(entries: readonly TaEntry[], keep: readonly AlpineClass[] = []): { classes: AlpineClass[]; racers: AlpineRacer[] } {
  const names = defaultClassOrder([...new Set(entries.map(e => e.className.trim() || 'Utan klass'))]);
  const old = new Map(keep.map(c => [c.name, c]));
  // Klassens uppgifter i SSF TA följer med (första anmälan i klassen som har dem).
  const taOf = new Map<string, TaClass>();
  for (const e of entries) { const n = e.className.trim() || 'Utan klass'; if (e.taClass && !taOf.has(n)) taOf.set(n, e.taClass); }
  const classes = names.map((n): AlpineClass => {
    const c = old.get(n) ?? { id: classId(n), name: n, resultMode: defaultResultMode(n), unrankedSort: 'bib' as const };
    const ta = taOf.get(n);
    if (ta) return { ...c, ta };
    const { ta: _old, ...rest } = c;
    return rest;
  });
  const ids = new Set<string>();
  const racers = entries.map((e, i) => {
    let id = e.personId?.trim() || `r${i + 1}`;
    while (ids.has(id)) id += '+';
    ids.add(id);
    return {
      id, bib: 0, firstName: e.firstName, lastName: e.lastName, club: e.club,
      classId: classId(e.className.trim() || 'Utan klass'),
      ...(e.personId ? { personId: e.personId } : {}), ...(e.born ? { born: e.born } : {}),
      ...(e.ta ? { ta: e.ta } : {}),
    };
  });
  return { classes, racers };
}

export const fullName = (r: { firstName: string; lastName: string }) => `${r.firstName} ${r.lastName}`.trim();

export function rideOf(a: AlpineView | null | undefined, run: RunNo, id: string): Ride | undefined {
  return a?.rides.find(r => r.run === run && r.racerId === id);
}

/** Text för en åkares status i ett åk. */
export function statusText(r: Ride | undefined): string {
  if (!r) return '';
  if (r.dsqReason !== undefined) return `DSQ ${r.dsqReason}`;
  return r.status && r.status !== 'OK' ? r.status : '';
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

/** Tolka en handskriven åktid: "45,12", "45.12" eller "1.02,34" / "1:02.34". */
export function parseRunTime(text: string): number | null {
  const m = /^\s*(?:(\d+)[:.](?=\d{2}[,.]))?(\d{1,3})[,.](\d{1,3})\s*$/.exec(text);
  if (!m) return null;
  const min = Number(m[1] ?? 0), s = Number(m[2]), frac = m[3]!.padEnd(3, '0');
  return ((min * 60 + s) * 1000 + Number(frac)) * 1000;
}
