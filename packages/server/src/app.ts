/**
 * Kärnan i servern utan nätverk: logg + tillstånd. Lätt att testa.
 *
 * Ordning för varje händelse:
 *   1. apply() på tillståndet – kastar om händelsen inte är tillåten (inget skrivs).
 *   2. append() till SQLite med synchronous=FULL – på disk innan vi går vidare.
 *   3. Kvittens och nytt läge till klienterna.
 * Misslyckas steg 2 är minnet före disken; processen avslutas då och
 * startas om från loggen (se cli.ts).
 */
import { Competition } from './competition.js';
import type { CompetitionEvent } from './events.js';
import { EventStore } from './store.js';

export class App {
  readonly comp = new Competition();
  private listeners = new Set<() => void>();

  constructor(readonly store: EventStore) {
    for (const s of store.all()) {
      try { this.comp.apply(s.event); }
      catch (err) {
        // Ska inte hända; loggas men stoppar inte uppstarten.
        console.error(`Händelse ${s.id} (${s.event.t}) kunde inte spelas upp: ${(err as Error).message}`);
        this.comp.version++;
      }
    }
  }

  /** Returnerar true om händelsen ändrade något (dubbletter av impulser ger false). */
  dispatch(event: CompetitionEvent): boolean {
    const before = this.comp.version;
    this.comp.apply(event);
    if (event.t === 'impulse' && this.comp.lastImpulseDuplicate) {
      this.comp.version = before; // dubbletter loggas inte
      return false;
    }
    try {
      this.store.append(event);
    } catch (err) {
      console.error('KRITISKT: kunde inte skriva till händelseloggen', err);
      process.exit(70);
    }
    for (const l of this.listeners) l();
    return true;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
