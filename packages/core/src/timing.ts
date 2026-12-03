/**
 * Tidtagning av ett åk: gemensam start, en målkanal per bana.
 *
 * Grundregel: ordningen bestäms ALLTID av tidsstämpeln från klockan, aldrig
 * av i vilken ordning paketen kommer fram. Två nästan samtidiga målgångar kan
 * komma fram i omvänd ordning (radio, USB-buffring, BLE) och det ska inte
 * påverka resultatet.
 *
 * Skriven utan beroenden och med enkel tillståndsmodell så att den kan portas
 * till C på en mikrokontroller.
 */
import type { Lane, LaneResult, Status } from './types.js';

export interface Impulse {
  lane: Lane;
  /** Tidsstämpel från klockan i µs. */
  stampUs: number;
  /** Klockans löpnummer, för luckdetektering och dubbletter. */
  seq: number;
  /** Lokal mottagningstid (ms), bara för diagnostik. */
  receivedAtMs?: number;
  manual?: boolean;
  /** Stabil identitet (t.ex. klocka + löpnummer), följer med när tiden flyttas. */
  id?: string;
  /** Klockans kanal, för visning av oparade tider. */
  channel?: number;
}

export type RunPhase = 'idle' | 'armed' | 'one-finished' | 'both-finished';

export interface RunView {
  phase: RunPhase;
  red: LaneResult;
  blue: LaneResult;
  /** Bana som gick i mål först enligt tidsstämpel. */
  first: Lane | null;
  /** Exakt differens i µs när båda har tid. */
  diffUs: number | null;
  /** Tidigaste kända målstämpel, referens för rullande tid. */
  referenceUs: number | null;
  /** Sant om paketen kom i annan ordning än stämplarna. */
  reordered: boolean;
}

export class RunTimer {
  private armed = false;
  private finish: Record<Lane, Impulse | null> = { red: null, blue: null };
  private status: Record<Lane, Status> = { red: 'OK', blue: 'OK' };
  private arrival: Lane[] = [];
  /** Ensamåk: banan utan åkare. Räknas som klar men inte som en målgång. */
  private absent: Lane | null = null;
  /** Impulser som kom när ingen väntades ("oparade tider"). */
  readonly unpaired: Impulse[] = [];

  /** "Tidtagning redo". Tidigare obekräftade tider flyttas till oparade, inget raderas. */
  arm(): void {
    for (const l of ['red', 'blue'] as const) {
      const f = this.finish[l];
      if (f) this.unpaired.push(f);
    }
    this.finish = { red: null, blue: null };
    this.status = { red: 'OK', blue: 'OK' };
    this.arrival = [];
    this.absent = null;
    this.armed = true;
  }

  /** Ensamåk: banan har ingen åkare. Tider i den banan läggs bland oparade. */
  setAbsent(lane: Lane): void {
    if (this.finish[lane]) { this.unpaired.push(this.finish[lane]!); this.finish[lane] = null; }
    this.absent = lane;
    this.status[lane] = 'DNS';
  }

  /** "Tillbaka till start": som arm men lämnar åket ej redo. */
  reset(): void {
    this.arm();
    this.armed = false;
  }

  /** Ta emot en målimpuls. Returnerar false om den lades bland oparade. */
  onImpulse(imp: Impulse): boolean {
    const l = imp.lane;
    if (!this.armed || this.finish[l] !== null || this.status[l] !== 'OK') {
      this.unpaired.push(imp);
      return false;
    }
    this.finish[l] = imp;
    this.arrival.push(l);
    return true;
  }

  setStatus(lane: Lane, status: Status): void {
    if (status !== 'OK' && this.finish[lane]) {
      this.unpaired.push(this.finish[lane]!);
      this.finish[lane] = null;
    }
    this.status[lane] = status;
  }

  /** Lägg en tid direkt bland oparade (t.ex. okänd kanal). */
  addUnpaired(imp: Impulse): void {
    this.unpaired.push(imp);
  }

  /** Tilldela en oparad impuls via dess id. */
  assignUnpairedById(id: string, lane: Lane): void {
    const i = this.unpaired.findIndex(x => x.id === id);
    if (i < 0) throw new Error('Den oparade tiden finns inte');
    this.assignUnpaired(i, lane);
  }

  /** Radera en oparad tid, eller alla om inget id ges. Raderade tider kommer inte tillbaka vid ny nedladdning. */
  discardUnpaired(id?: string): void {
    if (id === undefined) { this.unpaired.length = 0; return; }
    const i = this.unpaired.findIndex(x => x.id === id);
    if (i < 0) throw new Error('Den oparade tiden finns inte');
    this.unpaired.splice(i, 1);
  }

  /** Nytt åk med de oparade tiderna kvar. */
  next(): RunTimer {
    const t = new RunTimer();
    t.unpaired.push(...this.unpaired);
    return t;
  }

  /** Tilldela en oparad impuls till en bana (rättning av måltid). */
  assignUnpaired(index: number, lane: Lane): void {
    const imp = this.unpaired[index];
    if (!imp) throw new Error('Ingen sådan oparad tid');
    if (!this.armed) throw new Error('Tryck Tidtagning redo först');
    const old = this.finish[lane];
    this.unpaired.splice(index, 1);
    if (old) this.unpaired.push(old);
    this.finish[lane] = { ...imp, lane, manual: true };
    this.status[lane] = 'OK';
    this.arrival = this.arrival.filter(x => x !== lane).concat(lane);
  }

  private done(l: Lane): boolean {
    return this.finish[l] !== null || this.status[l] !== 'OK';
  }

  view(): RunView {
    const r = this.finish.red, b = this.finish.blue;
    const res = (l: Lane): LaneResult => {
      const f = this.finish[l];
      if (this.status[l] !== 'OK') return { status: this.status[l] };
      return f ? { status: 'OK', finishUs: f.stampUs, ...(f.manual ? { manual: true } : {}) } : { status: 'OK' };
    };
    let first: Lane | null = null;
    if (r && b) first = r.stampUs <= b.stampUs ? 'red' : 'blue';
    else if (r) first = 'red';
    else if (b) first = 'blue';
    const stamps = [r, b].filter((x): x is Impulse => x !== null).map(x => x.stampUs);
    const both = this.done('red') && this.done('blue');
    const any = (['red', 'blue'] as const).some(l => l !== this.absent && this.done(l));
    return {
      phase: !this.armed ? 'idle' : both ? 'both-finished' : any ? 'one-finished' : 'armed',
      red: res('red'),
      blue: res('blue'),
      first,
      diffUs: r && b ? Math.abs(r.stampUs - b.stampUs) : null,
      referenceUs: stamps.length ? Math.min(...stamps) : null,
      reordered: r !== null && b !== null && this.arrival.length === 2 && this.arrival[0] !== first,
    };
  }
}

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
