/**
 * FDS TBox över Bluetooth LE (TBox BLE Communication Protocol v1.1).
 *
 * TBoxen är perifer enhet. Ramar på 20 bytes: [id, seq, cmd(2), data(0–16)].
 * Seq 0 = ingen kvittens. Varje tidshändelse (032) MÅSTE kvitteras med samma
 * seq, annars skickar TBoxen om den. Inloggning utan lösenord kräver att
 * BLE-lösenordet är avstängt i TBoxen. Vid återanslutning loggar man in med
 * samma sessionsnyckel.
 */
import { stampUs } from './time.js';
import { parseFlags, unpackMsUs, type TimeSource } from './binary.js';

export const BLE_SERVICE = '09830001-a35c-11e5-bf7f-feff819cdc9f';
/** TBox → app (notifieringar). */
export const BLE_TBOX_TX = '09830003-a35c-11e5-bf7f-feff819cdc9f';
/** App → TBox (skrivning). */
export const BLE_TBOX_RX = '09830002-a35c-11e5-bf7f-feff819cdc9f';

export const BleMsg = { ACK: 1, LOGIN: 2, LOGOUT: 3, WRITE_PARAM: 6, READ_PARAM: 7, EVENT_PARAM: 8, START_SYNCHRO: 30, TOP_SYNCHRO: 31, NEW_TIME: 32 } as const;

export interface BleTimeEvent {
  frameSeq: number;
  stampUs: number;
  channel: number;
  seq: number;
  bib: number;
  source: TimeSource;
  radioRx: number;
  missedBefore: boolean;
  relayed: boolean;
  input: number;
}

const u16 = (p: Uint8Array, o: number) => p[o]! | (p[o + 1]! << 8);
const u32 = (p: Uint8Array, o: number) => (p[o]! | (p[o + 1]! << 8) | (p[o + 2]! << 16) | (p[o + 3]! << 24)) >>> 0;

export function parseBleTime(f: Uint8Array): BleTimeEvent | null {
  if (f[0] !== BleMsg.NEW_TIME) return null;
  if (f.length < 20) throw new Error(`BLE-tidsram för kort (${f.length} bytes)`);
  const { ms, us } = unpackMsUs(f, 10);
  return {
    frameSeq: f[1]!,
    stampUs: stampUs(u16(f, 8), u32(f, 4), ms, us),
    channel: f[13]!, seq: u16(f, 14), bib: u16(f, 16),
    ...parseFlags(f[18]!),
    input: f[19]!,
  };
}

export const BleCommands = {
  /** Kvittens på en mottagen ram (krävs för 032). */
  ack: (seq: number) => Uint8Array.of(BleMsg.ACK, seq, 0, 0),
  /** Inloggning utan lösenord; token = 16-bitars slumptal per anslutning. */
  login: (seq: number, token: number) => Uint8Array.of(BleMsg.LOGIN, seq, 6, 0, token & 0xff, (token >> 8) & 0xff),
} as const;

/** Svar på inloggning: 4 = klar, 5 = misslyckad. */
export function parseLoginAnswer(f: Uint8Array): { ok: boolean; firstConnection: boolean } | null {
  if (f[0] !== BleMsg.LOGIN) return null;
  return { ok: f[2] === 4, firstConnection: f[2] === 4 && ((f[4] ?? 0) & 0x01) !== 0 };
}
