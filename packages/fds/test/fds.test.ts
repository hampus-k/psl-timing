import { describe, expect, it } from 'vitest';
import {
  lrc, encodeFrame, FrameDecoder, parseTimeEvent, Msg, Commands, type BinaryFrame,
  parseTimerLine, withChecksum, cs16, LineSplitter,
  parseBleTime, BleCommands, US_PER_DAY,
} from '../src/index.js';

const hex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map(x => parseInt(x, 16)));

describe('FDS-Binary checksumma (spec 8.6)', () => {
  it.each([
    ['00 01 03 01', 0x0a, 0x05],           // Läs version PC → TBox
    ['02 01 02 0A 00', 0x28, 0x0f],        // Skriv summer
    ['02 10', 0x14, 0x12],                 // ACK på summer
    ['1A 00 0A 00 B6 DE 00 00 EF 00 8B 1D 78 00 02', 0xa4, 0xc9], // Start synchro
  ])('%s', (body, l2, l1) => {
    expect(lrc(hex(body))).toEqual([l2, l1]);
  });
});

describe('FDS-Binary ramar', () => {
  it('kodar och dubblerar 0x10 i data men inte i checksumman', () => {
    const f = encodeFrame({ seq: 2, flags: 0x10, payload: Uint8Array.of() });
    expect([...f]).toEqual([0x10, 0x02, 0x02, 0x10, 0x10, 0x10, 0x03, 0x14, 0x12]);
  });

  it('avkodar en ström som delas byte för byte, med skräp före', () => {
    const frames: BinaryFrame[] = [];
    const d = new FrameDecoder(f => frames.push(f));
    const a = encodeFrame({ seq: 0x10, flags: 1, payload: Uint8Array.of(0x10, 0x81, 0x10) });
    const b = encodeFrame({ seq: 7, flags: 0, payload: Uint8Array.of(1, 2, 3) });
    for (const x of [0xff, 0x03, 0x10, ...a, ...b]) d.push([x]);
    expect(frames).toHaveLength(2);
    expect(frames[0]).toMatchObject({ seq: 0x10, flags: 1 });
    expect([...frames[0]!.payload]).toEqual([0x10, 0x81, 0x10]);
    expect([...frames[1]!.payload]).toEqual([1, 2, 3]);
  });

  it('kastar ram med fel checksumma och fortsätter med nästa', () => {
    const frames: BinaryFrame[] = []; const errs: string[] = [];
    const d = new FrameDecoder(f => frames.push(f), e => errs.push(e));
    const bad = encodeFrame({ seq: 1, flags: 0, payload: Uint8Array.of(5) }); bad[bad.length - 1]! ^= 1;
    d.push([...bad, ...encodeFrame({ seq: 2, flags: 0, payload: Uint8Array.of(6) })]);
    expect(errs).toHaveLength(1);
    expect(frames.map(f => f.seq)).toEqual([2]);
  });
});

/** Bygg ett 129-meddelande enligt spec 8.8.1. */
function newTime(o: { sec: number; day: number; ms: number; us: number; ch: number; seq: number; bib: number; flags: number; input: number; rssi?: number }) {
  const p = new Uint8Array(o.rssi === undefined ? 18 : 19);
  const dv = new DataView(p.buffer);
  p[0] = Msg.NEW_TIME;
  dv.setUint32(2, o.sec, true); dv.setUint16(6, o.day, true);
  dv.setUint16(8, o.ms | ((o.us >> 8) << 12), true); p[10] = o.us & 0xff;
  p[11] = o.ch; dv.setUint16(12, o.seq, true); dv.setUint16(14, o.bib, true);
  p[16] = o.flags; p[17] = o.input;
  if (o.rssi !== undefined) p[18] = o.rssi;
  return p;
}

describe('Meddelande 129 – ny tid', () => {
  it('räknar ut µs sedan 2001-01-01 med µs-upplösning', () => {
    const ev = parseTimeEvent(newTime({ sec: 36_000, day: 9466, ms: 123, us: 456, ch: 2, seq: 17, bib: 42, flags: 0x10, input: 1, rssi: 70 }))!;
    expect(ev.stampUs).toBe(9466 * US_PER_DAY + 36_000_123_456);
    expect(ev).toMatchObject({ kind: 'new', channel: 2, seq: 17, bib: 42, source: 'input', radioRx: 1, missedBefore: false, input: 1, rssiDbm: -70 });
  });

  it('µs över 255 använder de höga bitarna i ms-fältet', () => {
    const ev = parseTimeEvent(newTime({ sec: 0, day: 0, ms: 999, us: 999, ch: 1, seq: 1, bib: 0, flags: 0x41, input: 0 }))!;
    expect(ev.stampUs).toBe(999_999);
    expect(ev.source).toBe('manual');
    expect(ev.missedBefore).toBe(true);
    expect(ev.rssiDbm).toBeUndefined();
  });

  it('ignorerar andra meddelanden', () => {
    expect(parseTimeEvent(Uint8Array.of(Msg.TIME_TICK, 0))).toBeNull();
  });

  it('nedladdningskommandot ser ut som i spec', () => {
    const frames: BinaryFrame[] = [];
    new FrameDecoder(f => frames.push(f)).push(Commands.downloadRun(5, 0));
    expect([...frames[0]!.payload]).toEqual([Msg.DOWNLOAD_RUN, 0, 0, 0]);
    expect(frames[0]!.flags).toBe(1);
  });
});

describe('FDS-Timer (Tag Heuer-läge)', () => {
  it('beräknar CS16 som summan av databytes', () => {
    expect(cs16('AB')).toBe(0x41 + 0x42);
    expect(cs16('#AB')).toBe(0x41 + 0x42);
  });

  it('tolkar en tidrad och räknar om dagarna från 2000 till 2001', () => {
    const data = 'TN 0042 0017 02 10:00:00.12345 09832';
    const l = parseTimerLine(withChecksum(data).replace(/\r\n$/, ''))!;
    expect(l).toMatchObject({ kind: 'new', bib: 42, seq: 17, channel: 2, manual: false });
    expect(l.stampUs).toBe((9832 - 366) * US_PER_DAY + 36_000_123_450);
  });

  it('känner igen manuella kanaler och återkallade tider', () => {
    const l = parseTimerLine('AN 0000 0003 M1 00:00:01.5 09832')!;
    expect(l).toMatchObject({ kind: 'recalled', channel: 1, manual: true });
    expect(l.stampUs % US_PER_DAY).toBe(1_500_000);
  });

  it('tolkar rader från en riktig TBox (utan startnummer, timme utan nolla)', () => {
    // Avlyssnat 2026-12-04, COM5 9600 8N1.
    const l = parseTimerLine('TN        10 M2  8:17:39.07500  9834\t06A4')!;
    expect(l).toMatchObject({ kind: 'new', bib: 0, seq: 10, channel: 2, manual: true });
    expect(l.stampUs).toBe((9834 - 366) * US_PER_DAY + (8 * 3600 + 17 * 60 + 39) * 1e6 + 75_000);
    expect(parseTimerLine('TN        10 M3  8:17:40.52500  9834\t069D')).toMatchObject({ seq: 10, channel: 3 });
    expect(parseTimerLine('TN        14 M2  8:17:44.63500  9834\t06A6')).toMatchObject({ seq: 14, channel: 2 });
    expect(cs16('TN        11 M3  8:17:42.14500  9834')).toBe(0x069e);
  });

  it('läser en ström med riktiga TBox-rader', () => {
    const got: number[] = [];
    const s = new LineSplitter(l => got.push(parseTimerLine(l)!.seq));
    s.push('TN        12 M2  8:17:42.65500  9834\t06A4\r\nTN        12 M3  8:1');
    s.push('7:43.18500  9834\t06A4\r\n');
    expect(got).toEqual([12, 12]);
  });

  it('kastar vid fel checksumma', () => {
    expect(() => parseTimerLine('TN 0042 0017 02 10:00:00.12345 09832\t0000')).toThrow(/checksumma/);
  });

  it('delar upp en ström i rader', () => {
    const lines: string[] = [];
    const s = new LineSplitter(l => lines.push(l));
    s.push('TN 0001 0001 01 00:00'); s.push(':01.00000 00001\r\nTN'); s.push(' 0002\r\n');
    expect(lines).toEqual(['TN 0001 0001 01 00:00:01.00000 00001', 'TN 0002']);
  });
});

describe('BLE', () => {
  it('tolkar meddelande 032 och kvitterar med samma seq', () => {
    const f = new Uint8Array(20); const dv = new DataView(f.buffer);
    f[0] = 32; f[1] = 9; f[2] = 0; f[3] = 0;
    dv.setUint32(4, 45_296, true); dv.setUint16(8, 9466, true);
    dv.setUint16(10, 250 | (1 << 12), true); f[12] = 4; // 260 µs
    f[13] = 3; dv.setUint16(14, 100, true); dv.setUint16(16, 7, true); f[18] = 0x20; f[19] = 2;
    const ev = parseBleTime(f)!;
    expect(ev.stampUs).toBe(9466 * US_PER_DAY + 45_296_250_260);
    expect(ev).toMatchObject({ frameSeq: 9, channel: 3, seq: 100, bib: 7, radioRx: 2, input: 2 });
    expect([...BleCommands.ack(ev.frameSeq)]).toEqual([1, 9, 0, 0]);
  });

  it('inloggning utan lösenord', () => {
    expect([...BleCommands.login(1, 0xbeef)]).toEqual([2, 1, 6, 0, 0xef, 0xbe]);
  });
});
