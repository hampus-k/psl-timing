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
  comp = new Competition();
  /** Loggen för den öppna tävlingen; null när ingen tävling är öppen. */
  store: EventStore | null;
  private listeners = new Set<() => void>();

  constructor(store: EventStore | null) {
    this.store = store;
    this.replay();
  }

  /** Byt till en annan tävlings logg (eller ingen). Den gamla loggen stängs inte här. */
  load(store: EventStore | null, info: { id: string; readonly: boolean } = { id: '', readonly: false }): void {
    this.store = store;
    this.comp = new Competition();
    this.replay();
    this.comp.competitionId = info.id;
    this.comp.readonly = info.readonly;
    this.changed();
  }

  /** Avslutad tävling: går att visa och skriva ut men inte ändra. */
  setReadonly(readonly: boolean): void {
    this.comp.readonly = readonly;
    this.changed();
  }

  private replay(): void {
    if (!this.store) return;
    for (const s of this.store.all()) {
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
    if (!this.store) throw new Error('Ingen tävling är öppen. Skapa eller öppna en under Tävlingar.');
    if (this.comp.readonly) throw new Error('Tävlingen är avslutad. Öppna den för ändring under Tävlingar.');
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
    this.changed();
    return true;
  }

  changed(): void {
    for (const l of this.listeners) l();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
