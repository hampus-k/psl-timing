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
import type { CompetitionForm } from '@psl/core';
import { Competition } from './competition.js';
import type { CompetitionEvent, StoredEvent } from './events.js';
import type { RollbackView } from './competition.js';
import { EventStore } from './store.js';

interface Entry { id: number; at: number; event: CompetitionEvent; revokedBy: number | null }

/** Händelser som aldrig återkallas: klocktider (de blir oparade) och kanalinställningen. */
const keep = (e: CompetitionEvent) => e.t === 'impulse' || e.t === 'channels' || e.t === 'plan';
const meta = (e: CompetitionEvent) => e.t === 'rollback' || e.t === 'restore';

export class App {
  comp = new Competition();
  /** Loggen för den öppna tävlingen; null när ingen tävling är öppen. */
  store: EventStore | null;
  private entries: Entry[] = [];
  private info: { id: string; readonly: boolean; form: CompetitionForm } = { id: '', readonly: false, form: 'psl' };
  private listeners = new Set<() => void>();

  constructor(store: EventStore | null) {
    this.store = store;
    this.replay();
  }

  /** Byt till en annan tävlings logg (eller ingen). Den gamla loggen stängs inte här. */
  load(store: EventStore | null, info: { id: string; readonly: boolean; form?: CompetitionForm } = { id: '', readonly: false }): void {
    this.store = store;
    this.info = { id: info.id, readonly: info.readonly, form: info.form ?? 'psl' };
    this.replay();
    this.changed();
  }

  /** Avslutad tävling: går att visa och skriva ut men inte ändra. */
  setReadonly(readonly: boolean): void {
    this.info.readonly = readonly;
    this.comp.readonly = readonly;
    this.changed();
  }

  private replay(): void {
    this.entries = [];
    if (this.store) {
      for (const s of this.store.all()) {
        const e: Entry = { id: s.id, at: s.at, event: s.event, revokedBy: null };
        if (meta(s.event)) this.mark(e);
        this.entries.push(e);
      }
    }
    this.rebuild();
  }

  /** Märk vad en återgång eller ångrad återgång gör med de tidigare händelserna. */
  private mark(e: Entry): void {
    const ev = e.event;
    if (ev.t === 'rollback') {
      for (const x of this.entries) if (x.id > ev.toEventId && x.revokedBy === null && !keep(x.event) && !meta(x.event)) x.revokedBy = e.id;
    } else if (ev.t === 'restore') {
      for (const x of this.entries) if (x.revokedBy === ev.rollbackEventId) x.revokedBy = null;
      const rb = this.entries.find(x => x.id === ev.rollbackEventId);
      if (rb) rb.revokedBy = e.id; // återgången gäller inte längre
    }
  }

  /** Bygg läget från de händelser som gäller. */
  private rebuild(): void {
    const comp = new Competition();
    comp.setForm(this.info.form);
    for (const x of this.entries) {
      if (x.revokedBy !== null || meta(x.event)) continue;
      comp.eventId = x.id; comp.eventAt = x.at;
      try { comp.apply(x.event); }
      catch (err) {
        // Ska inte hända; loggas men stoppar inte uppstarten.
        console.error(`Händelse ${x.id} (${x.event.t}) kunde inte spelas upp: ${(err as Error).message}`);
      }
    }
    comp.version = this.entries.length;
    comp.competitionId = this.info.id;
    comp.readonly = this.info.readonly;
    comp.rollbacks = this.rollbackViews();
    this.comp = comp;
  }

  private rollbackViews(): RollbackView[] {
    return this.entries.filter(x => x.event.t === 'rollback').map(x => {
      const ev = x.event as Extract<CompetitionEvent, { t: 'rollback' }>;
      const later = this.entries.some(y => y.id > x.id && y.revokedBy === null && !keep(y.event) && !(meta(y.event) && y.event.t === 'restore'));
      return {
        eventId: x.id, at: x.at, toEventId: ev.toEventId,
        revoked: this.entries.filter(y => y.revokedBy === x.id).length,
        revokedHeats: this.entries.filter(y => y.revokedBy === x.id && y.event.t === 'confirm').length,
        canRestore: x.revokedBy === null && !later,
      };
    }).filter(r => r.revoked > 0 || r.canRestore);
  }

  /** Returnerar true om händelsen ändrade något (dubbletter av impulser ger false). */
  dispatch(event: CompetitionEvent): boolean {
    if (!this.store) throw new Error('Ingen tävling är öppen. Skapa eller öppna en under Tävlingar.');
    if (this.comp.readonly) throw new Error('Tävlingen är avslutad. Öppna den för ändring under Tävlingar.');
    if (meta(event)) {
      if (this.comp.alpine) throw new Error('Återgång finns inte för alpina tävlingar. Rätta med handgreppen i tidtagningen.');
      return this.dispatchMeta(event);
    }
    const before = this.comp.version;
    const at = Date.now();
    this.comp.eventId = (this.entries.at(-1)?.id ?? 0) + 1; this.comp.eventAt = at;
    this.comp.apply(event);
    if (event.t === 'impulse' && this.comp.lastImpulseDuplicate) {
      this.comp.version = before; // dubbletter loggas inte
      return false;
    }
    const stored = this.append(event, at);
    // Id:t från loggen gäller (normalt samma som gissningen ovan).
    if (stored.id !== this.comp.eventId) { const h = this.comp.history.at(-1); if (h && h.eventId === this.comp.eventId) h.eventId = stored.id; }
    this.entries.push({ id: stored.id, at: stored.at, event, revokedBy: null });
    this.comp.version = this.entries.length;
    if (this.comp.rollbacks.some(r => r.canRestore) && !keep(event)) this.comp.rollbacks = this.rollbackViews();
    this.changed();
    return true;
  }

  private dispatchMeta(event: Extract<CompetitionEvent, { t: 'rollback' | 'restore' }>): boolean {
    if (this.comp.timerBusyPublic()) throw new Error('Backa aktuellt åk till start först');
    if (event.t === 'rollback') {
      if (!this.comp.history.some(p => p.eventId === event.toEventId)) throw new Error('Den punkten finns inte i tävlingen');
      if (!this.entries.some(x => x.id > event.toEventId && x.revokedBy === null && !keep(x.event) && !meta(x.event))) throw new Error('Tävlingen står redan på den punkten');
    } else {
      const rb = this.comp.rollbacks.find(r => r.eventId === event.rollbackEventId);
      if (!rb?.canRestore) throw new Error('Återgången kan inte ångras: något har hänt i tävlingen efter den');
    }
    const stored = this.append(event);
    const e: Entry = { id: stored.id, at: stored.at, event, revokedBy: null };
    this.mark(e);
    this.entries.push(e);
    this.rebuild();
    this.changed();
    return true;
  }

  private append(event: CompetitionEvent, at = Date.now()): StoredEvent {
    try {
      return this.store!.append(event, at);
    } catch (err) {
      console.error('KRITISKT: kunde inte skriva till händelseloggen', err);
      process.exit(70);
    }
  }

  changed(): void {
    for (const l of this.listeners) l();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
