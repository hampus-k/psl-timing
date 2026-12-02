/**
 * Upptäcker luckor i klockans löpnummer.
 *
 * Tider kan komma i fel ordning, så en lucka räknas först som saknad när den
 * funnits en stund (graceMs). Då ber bryggan klockan om nedladdning, och
 * återkallade tider med saknade löpnummer skickas vidare. Återkallade tider
 * som redan är kända släpps här (servern tar bort dubbletter ändå).
 */
export class SeqTracker {
  private last: number | null = null;
  private missing = new Map<number, number>(); // seq → när luckan upptäcktes (ms)

  constructor(private modulo: number) {}

  /** Returnerar true om tiden ska skickas vidare till servern. */
  accept(seq: number, recalled: boolean, nowMs: number): boolean {
    if (recalled) {
      if (this.missing.delete(seq)) return true;
      return false;
    }
    this.missing.delete(seq);
    if (this.last === null) { this.last = seq; return true; }
    const step = (seq - this.last + this.modulo) % this.modulo;
    if (step === 0) return true; // samma igen (omsändning)
    if (step < this.modulo / 2) {
      for (let i = 1; i < step && i < 1000; i++) this.missing.set((this.last + i) % this.modulo, nowMs);
      this.last = seq;
    }
    return true;
  }

  /** Löpnummer som saknats längre än graceMs. */
  overdue(nowMs: number, graceMs: number): number[] {
    return [...this.missing].filter(([, at]) => nowMs - at >= graceMs).map(([s]) => s).sort((a, b) => a - b);
  }

  get missingSeqs(): number[] { return [...this.missing.keys()].sort((a, b) => a - b); }

  /** Ge upp luckor som inte gått att hämta efter maxAgeMs. */
  expire(nowMs: number, maxAgeMs: number): number[] {
    const gone: number[] = [];
    for (const [s, at] of this.missing) if (nowMs - at > maxAgeMs) { this.missing.delete(s); gone.push(s); }
    return gone;
  }
}
