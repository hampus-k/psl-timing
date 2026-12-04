import { describe, expect, it, vi, afterEach } from 'vitest';
import { encodeFrame, Msg, FrameDecoder, withChecksum, BleMsg } from '@psl/fds';
import { Bridge, FdsBinaryProtocol, FdsBleProtocol, FdsTimerProtocol, SeqTracker, type ClockTime, type Transport } from '../src/index.js';

class FakeTransport implements Transport {
  description = 'fake';
  written: Uint8Array[] = [];
  private data: ((c: Uint8Array) => void)[] = [];
  private closers: ((r: string) => void)[] = [];
  async open() {}
  async write(d: Uint8Array) { this.written.push(d); }
  async close() {}
  onData(f: (c: Uint8Array) => void) { this.data.push(f); }
  onClose(f: (r: string) => void) { this.closers.push(f); }
  feed(c: Uint8Array) { for (const f of this.data) f(c); }
  drop() { for (const f of this.closers) f('test'); }
}

function time129(seq: number, sec: number, ch: number, id = Msg.NEW_TIME): Uint8Array {
  const p = new Uint8Array(18); const dv = new DataView(p.buffer);
  p[0] = id; dv.setUint32(2, sec, true); dv.setUint16(6, 9000, true); dv.setUint16(8, 0, true);
  p[11] = ch; dv.setUint16(12, seq, true); p[16] = 0x00; // källa: ingång
  return encodeFrame({ seq: 0, flags: 0, payload: p });
}

const fakeLink = () => {
  const sent: ClockTime[] = [];
  return { sent, sendTime: (t: ClockTime) => sent.push(t), setStatus: () => {} };
};

afterEach(() => vi.useRealTimers());

describe('SeqTracker', () => {
  it('upptäcker luckor, tål omvänd ordning och fyller med återkallade', () => {
    const s = new SeqTracker(65_536);
    expect(s.accept(10, false, 0)).toBe(true);
    s.accept(13, false, 0);
    expect(s.missingSeqs).toEqual([11, 12]);
    s.accept(12, false, 10);          // kom sent, inte saknad längre
    expect(s.missingSeqs).toEqual([11]);
    expect(s.accept(11, true, 20)).toBe(true);   // hämtad
    expect(s.accept(10, true, 20)).toBe(false);  // redan känd
    expect(s.missingSeqs).toEqual([]);
  });

  it('hanterar att löpnumret slår runt', () => {
    const s = new SeqTracker(10_000);
    s.accept(9998, false, 0); s.accept(1, false, 0);
    expect(s.missingSeqs).toEqual([0, 9999]);
  });
});

describe('Bridge med FDS-Binary', () => {
  it('skickar tider vidare och begär nedladdning vid lucka', async () => {
    vi.useFakeTimers();
    const t = new FakeTransport(); const link = fakeLink();
    const b = new Bridge(() => t, new FdsBinaryProtocol(), link, { clockId: 'tbox', log: () => {} });
    void b.start();
    await vi.advanceTimersByTimeAsync(1);
    t.feed(time129(1, 100, 2));
    t.feed(time129(3, 101, 3)); // 2 saknas
    expect(link.sent.map(x => x.seq)).toEqual([1, 3]);
    expect(link.sent[0]).toMatchObject({ channel: 2, source: 'tbox', recalled: false });
    await vi.advanceTimersByTimeAsync(800);
    const cmds: number[] = [];
    const dec = new FrameDecoder(f => cmds.push(f.payload[0]!));
    for (const w of t.written) dec.push(w);
    expect(cmds).toContain(Msg.DOWNLOAD_RUN);
    // Klockan svarar med hela åket; bara det saknade skickas vidare.
    for (const s of [1, 2, 3]) t.feed(time129(s, 100 + s, 2, Msg.RECALLED_TIME));
    expect(link.sent.map(x => x.seq)).toEqual([1, 3, 2]);
    expect(link.sent[2]!.recalled).toBe(true);
    await b.stop();
  });
});

describe('FDS-Timer', () => {
  it('läser rader som kommer i bitar', async () => {
    const t = new FakeTransport(); const out: Omit<ClockTime, 'source'>[] = [];
    await new FdsTimerProtocol().attach(t, x => out.push(x), () => {});
    const line = new TextEncoder().encode(withChecksum('TN 0007 0042 03 12:00:00.50000 09832'));
    t.feed(line.slice(0, 10)); t.feed(line.slice(10));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ seq: 42, channel: 3, manual: false });
  });
});

describe('FDS BLE', () => {
  it('loggar in och kvitterar varje tid', async () => {
    const t = new FakeTransport(); const out: Omit<ClockTime, 'source'>[] = [];
    const p = new FdsBleProtocol();
    await p.attach(t, x => out.push(x), () => {});
    expect(t.written[0]![0]).toBe(BleMsg.LOGIN);
    const f = new Uint8Array(20); f[0] = 32; f[1] = 5; f[13] = 2; f[14] = 9;
    t.feed(f);
    expect(out[0]).toMatchObject({ seq: 9, channel: 2 });
    expect([...t.written[1]!]).toEqual([1, 5, 0, 0]);
  });
});

describe('FDS-Timer från en riktig TBox', () => {
  it('ger tider för rader utan startnummer', async () => {
    const t = new FakeTransport();
    const got: { channel: number; seq: number; manual: boolean }[] = [];
    const logs: string[] = [];
    await new FdsTimerProtocol().attach(t, e => got.push({ channel: e.channel, seq: e.seq, manual: e.manual }), m => logs.push(m));
    const enc = (s: string) => new TextEncoder().encode(s);
    t.feed(enc('TN        10 M2  8:17:39.07500  9834\t06A4\r\nTN        10 M3  8:17:40.5'));
    t.feed(enc('2500  9834\t069D\r\n'));
    expect(got).toEqual([{ channel: 2, seq: 10, manual: true }, { channel: 3, seq: 10, manual: true }]);
    expect(logs).toEqual([]);
  });
});
