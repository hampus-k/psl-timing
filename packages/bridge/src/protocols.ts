import {
  BleCommands, BleMsg, Commands, Flags, FrameDecoder, LineSplitter, Msg, TimerCommands,
  parseBleTime, parseLoginAnswer, parseTimeEvent, parseTimerLine,
} from '@psl/fds';
import type { ClockTime, Protocol, Transport } from './types.js';

type Emit = (time: Omit<ClockTime, 'source'>) => void;
type Log = (msg: string) => void;

/** FDS-Binary över USB eller RS232. Rekommenderat: ramar med checksumma. */
export class FdsBinaryProtocol implements Protocol {
  readonly name = 'FDS-Binary';
  private t: Transport | null = null;
  private seq = 1;

  async attach(t: Transport, emit: Emit, log: Log): Promise<void> {
    this.t = t;
    const dec = new FrameDecoder(f => {
      const p = f.payload;
      // Svar på våra kommandon kan bära data, t.ex. 130 vid recall.
      if (p.length === 0) return;
      if (f.flags & Flags.ERROR) { log(`Klockan svarade med fel på kommando ${f.seq}`); return; }
      try {
        const ev = parseTimeEvent(p);
        if (ev && ev.source !== 'unknown') {
          emit({ stampUs: ev.stampUs, channel: ev.channel, seq: ev.seq, manual: ev.source === 'manual', recalled: ev.kind !== 'new', receivedAtMs: Date.now() });
        }
        if (ev?.missedBefore) log('Klockan rapporterar missade tider (radio-timeout)');
      } catch (err) { log((err as Error).message); }
    }, log);
    t.onData(c => dec.push(c));
  }

  private nextSeq(): number {
    this.seq = (this.seq % 255) + 1;
    return this.seq;
  }

  async requestDownload(): Promise<void> {
    await this.t?.write(Commands.downloadRun(this.nextSeq(), 0));
  }

  async manualInput(input: number): Promise<void> {
    await this.t?.write(Commands.manualInput(this.nextSeq(), input));
  }
}

/** FDS-Timer (Tag Heuer-kompatibelt) – text. Löpnumret går 0–9999. */
export class FdsTimerProtocol implements Protocol {
  readonly name = 'FDS-Timer (Tag Heuer)';
  private t: Transport | null = null;

  async attach(t: Transport, emit: Emit, log: Log): Promise<void> {
    this.t = t;
    const split = new LineSplitter(line => {
      try {
        const l = parseTimerLine(line);
        if (l) emit({ stampUs: l.stampUs, channel: l.channel, seq: l.seq, manual: l.manual, recalled: l.kind === 'recalled', receivedAtMs: Date.now() });
        else if (/^[TA]N/.test(line)) log(`Kunde inte tolka raden från klockan: ${JSON.stringify(line)}`);
      } catch (err) { log((err as Error).message); }
    });
    const td = new TextDecoder('latin1');
    t.onData(c => split.push(td.decode(c, { stream: true })));
  }

  async requestDownload(): Promise<void> {
    await this.t?.write(new TextEncoder().encode(TimerCommands.downloadRun(0)));
  }
}

/**
 * FDS BLE. Varje 032 kvitteras, annars skickar TBoxen om den.
 * Inloggning utan lösenord: BLE-lösenordet måste vara avstängt i TBoxen.
 * Samma token används vid återanslutning så att TBoxen fortsätter sessionen.
 */
export class FdsBleProtocol implements Protocol {
  readonly name = 'FDS BLE';
  private seq = 0;
  readonly token = Math.floor(Math.random() * 0xffff) + 1;

  async attach(t: Transport, emit: Emit, log: Log): Promise<void> {
    t.onData(f => {
      if (f[0] === BleMsg.NEW_TIME) {
        try {
          const ev = parseBleTime(f);
          if (!ev) return;
          // Kvittera först så att TBoxen inte skickar om i onödan; servern tar bort dubbletter.
          if (ev.frameSeq !== 0) void t.write(BleCommands.ack(ev.frameSeq));
          if (ev.source !== 'unknown') emit({ stampUs: ev.stampUs, channel: ev.channel, seq: ev.seq, manual: ev.source === 'manual', recalled: false, receivedAtMs: Date.now() });
        } catch (err) { log((err as Error).message); }
      } else if (f[0] === BleMsg.LOGIN) {
        const a = parseLoginAnswer(f);
        log(a?.ok ? 'Inloggad på TBoxen via BLE' : 'BLE-inloggningen misslyckades. Stäng av BLE-lösenordet i TBoxen.');
      }
    });
    this.seq = (this.seq % 255) + 1;
    await t.write(BleCommands.login(this.seq, this.token));
  }

  /** BLE-protokollet saknar nedladdning av åk; luckor rapporteras bara. */
  async requestDownload(): Promise<void> {}
}
