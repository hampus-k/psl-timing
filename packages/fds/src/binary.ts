/**
 * FDS-Binary (TBox/DBox Wired Communication Protocols v1.14, kap. 8).
 *
 * Ram: DLE SOF SEQ FLAGS PAYLOAD DLE EOF LRC2 LRC1
 *  - 0x10 i header/payload skickas dubbelt (inte i checksumman).
 *  - LRC1 = summa av header+payload, LRC2 = summa av LRC1-värdena (mod 256).
 *  - Flerbytevärden är little endian.
 */
import { stampUs } from './time.js';

export const DLE = 0x10, SOF = 0x02, EOF = 0x03;

export const Flags = {
  ACK_REQUESTED: 0x01,
  ACK_NO_DATA: 0x10,
  ACK_WITH_DATA: 0x30,
  ERROR: 0x40,
} as const;

export const Msg = {
  WRITE_PARAM: 2, READ_PARAM: 3, PARAM: 4,
  START_SYNCHRO: 10, DOWNLOAD_RUN: 11, RECALL_TIME: 12, PRINT_LINE: 13,
  MANUAL_INPUT: 15, NEXT_BIB: 16,
  TOP_SYNCHRO: 128, NEW_TIME: 129, RECALLED_TIME: 130, TIME_TICK: 131, IDENTED_TIME: 136,
} as const;

export interface BinaryFrame { seq: number; flags: number; payload: Uint8Array }

export function lrc(bytes: ArrayLike<number>): [lrc2: number, lrc1: number] {
  let l1 = 0, l2 = 0;
  for (let i = 0; i < bytes.length; i++) { l1 = (l1 + bytes[i]!) & 0xff; l2 = (l2 + l1) & 0xff; }
  return [l2, l1];
}

export function encodeFrame(f: BinaryFrame): Uint8Array {
  const body = [f.seq & 0xff, f.flags & 0xff, ...f.payload];
  const [l2, l1] = lrc(body);
  const out = [DLE, SOF];
  for (const b of body) { out.push(b); if (b === DLE) out.push(DLE); }
  out.push(DLE, EOF, l2, l1);
  return Uint8Array.from(out);
}

/**
 * Strömmande avkodare: mata in bytes i godtyckliga bitar (USB-paket delas
 * var som helst). Trasiga ramar (fel checksumma) rapporteras och kastas.
 */
export class FrameDecoder {
  private state: 'hunt' | 'dle-hunt' | 'body' | 'dle-body' | 'lrc2' | 'lrc1' = 'hunt';
  private body: number[] = [];
  private l2 = 0;
  constructor(private onFrame: (f: BinaryFrame) => void, private onError: (msg: string) => void = () => {}) {}

  push(chunk: ArrayLike<number>): void {
    for (let i = 0; i < chunk.length; i++) this.byte(chunk[i]!);
  }

  private byte(b: number): void {
    switch (this.state) {
      case 'hunt': if (b === DLE) this.state = 'dle-hunt'; break;
      case 'dle-hunt':
        if (b === SOF) { this.body = []; this.state = 'body'; } else this.state = b === DLE ? 'dle-hunt' : 'hunt';
        break;
      case 'body': if (b === DLE) this.state = 'dle-body'; else this.body.push(b); break;
      case 'dle-body':
        if (b === DLE) { this.body.push(DLE); this.state = 'body'; }
        else if (b === EOF) this.state = 'lrc2';
        else if (b === SOF) { this.onError('Ny ram startade innan föregående avslutades'); this.body = []; this.state = 'body'; }
        else { this.onError(`Ogiltig byte 0x${b.toString(16)} efter DLE`); this.state = 'hunt'; }
        break;
      case 'lrc2': this.l2 = b; this.state = 'lrc1'; break;
      case 'lrc1': {
        this.state = 'hunt';
        const [e2, e1] = lrc(this.body);
        if (e2 !== this.l2 || e1 !== b) { this.onError('Fel checksumma, ramen kastas'); return; }
        if (this.body.length < 2) { this.onError('För kort ram'); return; }
        this.onFrame({ seq: this.body[0]!, flags: this.body[1]!, payload: Uint8Array.from(this.body.slice(2)) });
      }
    }
  }
}

const u16 = (p: Uint8Array, o: number) => p[o]! | (p[o + 1]! << 8);
const u32 = (p: Uint8Array, o: number) => (p[o]! | (p[o + 1]! << 8) | (p[o + 2]! << 16) | (p[o + 3]! << 24)) >>> 0;

/** Packade ms+µs: byte o..o+1 LE = ms (bit 0–11) + µs bit 8–11 (bit 12–15), byte o+2 = µs bit 0–7. */
export function unpackMsUs(p: Uint8Array, o: number): { ms: number; us: number } {
  const v = u16(p, o);
  return { ms: v & 0x0fff, us: (((v >> 12) & 0x0f) << 8) | p[o + 2]! };
}

export type TimeSource = 'input' | 'manual' | 'soft' | 'copied' | 'inserted' | 'unknown';
const SOURCES: TimeSource[] = ['input', 'manual', 'soft', 'copied', 'inserted'];

export interface TimeEvent {
  kind: 'new' | 'recalled' | 'idented';
  stampUs: number;
  channel: number;
  seq: number;
  bib: number;
  source: TimeSource;
  /** 0 = ej radio, 1 = första sändningen, 2 = 2–4 försök, 3 = fler än 4 försök. */
  radioRx: number;
  /** Klockan har missat tider på grund av timeout. */
  missedBefore: boolean;
  relayed: boolean;
  input: number;
  rssiDbm?: number;
}

export function parseFlags(f: number) {
  return {
    source: SOURCES[f & 0x0f] ?? 'unknown',
    radioRx: (f >> 4) & 0x03,
    missedBefore: (f & 0x40) !== 0,
    relayed: (f & 0x80) !== 0,
  };
}

/** Meddelande 129/130/136 (payload börjar med meddelande-id). */
export function parseTimeEvent(p: Uint8Array): TimeEvent | null {
  const id = p[0];
  if (id !== Msg.NEW_TIME && id !== Msg.RECALLED_TIME && id !== Msg.IDENTED_TIME) return null;
  if (p.length < 18) throw new Error(`Tidsmeddelande för kort (${p.length} bytes)`);
  const sec = u32(p, 2), day = u16(p, 6);
  const { ms, us } = unpackMsUs(p, 8);
  const ev: TimeEvent = {
    kind: id === Msg.NEW_TIME ? 'new' : id === Msg.RECALLED_TIME ? 'recalled' : 'idented',
    stampUs: stampUs(day, sec, ms, us),
    channel: p[11]!, seq: u16(p, 12), bib: u16(p, 14),
    ...parseFlags(p[16]!),
    input: p[17]!,
  };
  if (p.length > 18) ev.rssiDbm = -p[18]!;
  return ev;
}

/** Kommandon PC → TBox. */
export const Commands = {
  readParam: (seq: number, paramId: number): Uint8Array =>
    encodeFrame({ seq, flags: Flags.ACK_REQUESTED, payload: Uint8Array.of(Msg.READ_PARAM, paramId) }),
  /** Ladda ner ett åk (0 = aktuellt). Tiderna kommer som 130-meddelanden. */
  downloadRun: (seq: number, run = 0): Uint8Array =>
    encodeFrame({ seq, flags: Flags.ACK_REQUESTED, payload: Uint8Array.of(Msg.DOWNLOAD_RUN, 0, run & 0xff, run >> 8) }),
  /** Manuell impuls: input 0 = In1, 1 = In2, 2.. = Radio A.. (TBox-41). */
  manualInput: (seq: number, input: number): Uint8Array =>
    encodeFrame({ seq, flags: Flags.ACK_REQUESTED, payload: Uint8Array.of(Msg.MANUAL_INPUT, 0, input) }),
} as const;
