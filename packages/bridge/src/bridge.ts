/**
 * Bryggan: klocka (transport + protokoll) → luckkontroll → server.
 * Återansluter till klockan själv om USB-sladden dras ur eller BLE tappar.
 */
import { SeqTracker } from './gaps.js';
import type { ServerLink } from './link.js';
import type { ClockTime, Protocol, Transport } from './types.js';

export interface BridgeOptions {
  /** Klockans identitet; samma klocka via USB och BLE ska ha samma id. */
  clockId: string;
  /** Hur länge en lucka får finnas innan nedladdning begärs. */
  graceMs?: number;
  /** När en lucka ges upp och rapporteras som saknad. */
  giveUpMs?: number;
  log?: (m: string) => void;
}

export class Bridge {
  private seq: SeqTracker;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastDownloadMs = 0;
  private connected = false;
  private lastMessage = '';
  private lost: number[] = [];
  private stopped = false;
  private readonly log: (m: string) => void;

  constructor(
    private makeTransport: () => Transport,
    private protocol: Protocol,
    private link: Pick<ServerLink, 'sendTime' | 'setStatus'>,
    private opt: BridgeOptions,
  ) {
    // FDS-Timer räknar 0–9999, Binary och BLE 16 bitar.
    this.seq = new SeqTracker(protocol.name.startsWith('FDS-Timer') ? 10_000 : 65_536);
    this.log = opt.log ?? console.log;
  }

  /** Ta emot en tid från protokollet (publik för tester). */
  handle(t: Omit<ClockTime, 'source'>): void {
    if (!this.seq.accept(t.seq, t.recalled, Date.now())) return;
    this.link.sendTime({ ...t, source: this.opt.clockId });
    if (t.recalled) this.note(`Hämtade löpnummer ${t.seq} från klockan`);
    else this.report();
  }

  async start(): Promise<void> {
    this.timer = setInterval(() => void this.tick(), 250);
    await this.connectLoop();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  private transport: Transport | null = null;

  private async connectLoop(): Promise<void> {
    let delay = 1000;
    while (!this.stopped) {
      const t = this.makeTransport();
      try {
        await t.open();
        await this.protocol.attach(t, x => this.handle(x), m => this.note(m));
        this.transport = t;
        this.connected = true;
        this.note(`Ansluten till klockan: ${this.protocol.name} via ${t.description}`);
        // Hämta det som kan ha missats medan klockan var bortkopplad.
        if (this.seq.missingSeqs.length) await this.protocol.requestDownload();
        await new Promise<void>(res => t.onClose(r => { this.note(`Klockan kopplades från: ${r}`); res(); }));
        delay = 1000;
      } catch (err) {
        this.note(`Kan inte ansluta till klockan: ${(err as Error).message}`);
      }
      this.connected = false; this.transport = null;
      await t.close().catch(() => {});
      this.report();
      if (this.stopped) return;
      await new Promise(r => setTimeout(r, delay));
      delay = Math.min(delay * 2, 10_000);
    }
  }

  private async tick(): Promise<void> {
    const now = Date.now();
    const overdue = this.seq.overdue(now, this.opt.graceMs ?? 400);
    if (overdue.length && this.connected && now - this.lastDownloadMs > 3000) {
      this.lastDownloadMs = now;
      this.note(`Saknar löpnummer ${overdue.join(', ')}, hämtar åket från klockan`);
      await this.protocol.requestDownload().catch(e => this.note(`Nedladdning misslyckades: ${(e as Error).message}`));
    }
    const gone = this.seq.expire(now, this.opt.giveUpMs ?? 15_000);
    if (gone.length) {
      this.lost.push(...gone);
      this.note(`Löpnummer ${gone.join(', ')} gick inte att hämta. Kontrollera klockans minne.`);
    }
  }

  private note(m: string): void {
    this.lastMessage = m;
    this.log(m);
    this.report();
  }

  private report(): void {
    this.link.setStatus({
      connected: this.connected,
      description: this.transport ? `${this.protocol.name} via ${this.transport.description}` : this.protocol.name,
      message: this.lastMessage,
      missing: [...this.seq.missingSeqs, ...this.lost.slice(-20)],
      updatedAtMs: Date.now(),
    });
  }
}
