/**
 * Körschema för flera klasser i samma backe.
 *
 * Standard är "utifrån och in": varje omgång har en nivå = antal omgångar
 * kvar till finalen. Störst nivå körs först. En 32-stege börjar ensam med
 * sextondelsfinalerna; när den kommit ner till åttondelar körs de tillsammans
 * med 16-stegarnas första omgång, och så vidare. Alla klasser når finalerna
 * samtidigt och vilan mellan åken fördelas jämnt.
 *
 * Inom en nivå: åk 1 för alla heat i alla klasser (i vald klassordning),
 * sedan åk 2 (618.19). Finalnivån: lilla final åk 1 och final åk 1 för varje
 * klass, sedan åk 2 (618.22).
 *
 * Heaten numreras i den ordning deras åk 1 körs. Walk over-heat får inget nummer.
 */
import { type Bracket, type Heat, roundCount } from './bracket.js';

export interface ClassLadder {
  id: string;
  name: string;
  bracket: Bracket;
}

export interface ScheduledRun {
  classId: string;
  heatId: string;
  runIndex: 0 | 1;
  /** Heatnummer i hela tävlingen, 1, 2, 3 … */
  heatNo: number;
}

/** Nivå för en omgång: 1 = final, 2 = semifinal, … */
export const levelOf = (b: Bracket, round: number) => roundCount(b.size) - round;

/**
 * @param classes klasserna i den ordning de ska gå inom varje nivå
 */
export function buildSchedule(classes: readonly ClassLadder[]): ScheduledRun[] {
  const maxLevel = Math.max(0, ...classes.map(c => roundCount(c.bracket.size)));
  const order: Omit<ScheduledRun, 'heatNo'>[] = [];
  const playable = (h: Heat) => !h.walkover;
  for (let level = maxLevel; level >= 1; level--) {
    const perClass = classes.map(c => {
      const round = roundCount(c.bracket.size) - level;
      if (round < 0) return { c, heats: [] as Heat[] };
      const heats = c.bracket.heats
        .filter(h => h.round === round && playable(h))
        .sort((x, y) => (level === 1 ? Number(y.bronze) - Number(x.bronze) : 0) || x.index - y.index);
      return { c, heats };
    });
    // Finalnivån: alla klassers lilla finaler före finalerna, i varje åk (618.22).
    const groups = level === 1
      ? [perClass.map(x => ({ c: x.c, heats: x.heats.filter(h => h.bronze) })), perClass.map(x => ({ c: x.c, heats: x.heats.filter(h => !h.bronze) }))]
      : [perClass];
    for (const runIndex of [0, 1] as const) {
      for (const g of groups) for (const { c, heats } of g) for (const h of heats) if (runIndex === 0 || !h.solo) order.push({ classId: c.id, heatId: h.id, runIndex });
    }
  }
  const numbers = new Map<string, number>();
  let next = 1;
  return order.map(s => {
    const key = `${s.classId}/${s.heatId}`;
    if (!numbers.has(key)) numbers.set(key, next++);
    return { ...s, heatNo: numbers.get(key)! };
  });
}

/**
 * Standardordning för klasserna: största stegen först, sedan flest åkare,
 * sedan namn. Inom en nivå går klasserna i denna ordning.
 */
export function defaultClassOrder(classes: readonly ClassLadder[]): string[] {
  const count = (c: ClassLadder) => Object.keys(c.bracket.racers).length;
  return [...classes]
    .sort((a, b) => b.bracket.size - a.bracket.size || count(b) - count(a) || a.name.localeCompare(b.name, 'sv'))
    .map(c => c.id);
}
