/**
 * Minimal läsare för gamla Excel-filer (.xls, BIFF8 i en OLE2/CFB-behållare).
 *
 * SSF TA levererar anmälningsfilen som .xls i en zip (SSFEntry_<id>_<datum>.zip).
 * Läser bara cellvärden: text (SST/LABEL), tal (NUMBER/RK/MULRK) och
 * cachade formelvärden. Format, datumtolkning och stilar ignoreras.
 */

export interface XlsSheet { sheet: string; data: unknown[][] }

const ENDOFCHAIN = 0xfffffffe;

/** Plocka ut en ström (t.ex. "Workbook") ur en CFB-fil. */
function cfbStream(buf: Uint8Array, names: string[]): Uint8Array {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== 0xe011cfd0 || dv.getUint32(4, true) !== 0xe11ab1a1) throw new Error('Filen är inte en Excel-fil (.xls).');
  const secSize = 1 << dv.getUint16(0x1e, true);
  const miniSize = 1 << dv.getUint16(0x20, true);
  const dirStart = dv.getUint32(0x30, true);
  const cutoff = dv.getUint32(0x38, true);
  const miniFatStart = dv.getUint32(0x3c, true);
  let difatSec = dv.getUint32(0x44, true);
  const off = (s: number) => 512 + s * secSize;

  const fatSecs: number[] = [];
  for (let i = 0; i < 109; i++) { const s = dv.getUint32(0x4c + i * 4, true); if (s < 0xfffffffa) fatSecs.push(s); }
  for (let guard = 0; difatSec < 0xfffffffa && guard < 1e5; guard++) {
    const n = secSize / 4 - 1;
    for (let i = 0; i < n; i++) { const s = dv.getUint32(off(difatSec) + i * 4, true); if (s < 0xfffffffa) fatSecs.push(s); }
    difatSec = dv.getUint32(off(difatSec) + n * 4, true);
  }
  const fat: number[] = [];
  for (const s of fatSecs) for (let i = 0; i < secSize / 4; i++) fat.push(dv.getUint32(off(s) + i * 4, true));

  const chain = (start: number, next: readonly number[]) => {
    const out: number[] = [];
    for (let s = start; s !== ENDOFCHAIN && s < next.length && out.length <= next.length; s = next[s]!) out.push(s);
    return out;
  };
  const read = (start: number) => {
    const secs = chain(start, fat);
    const out = new Uint8Array(secs.length * secSize);
    secs.forEach((s, i) => out.set(buf.subarray(off(s), off(s) + secSize), i * secSize));
    return out;
  };

  const dir = read(dirStart);
  const ddv = new DataView(dir.buffer);
  type Entry = { name: string; type: number; start: number; size: number };
  const entries: Entry[] = [];
  for (let p = 0; p + 128 <= dir.length; p += 128) {
    const len = ddv.getUint16(p + 0x40, true);
    let name = '';
    for (let i = 0; i + 2 < len; i += 2) name += String.fromCharCode(ddv.getUint16(p + i, true));
    entries.push({ name, type: dir[p + 0x42]!, start: ddv.getUint32(p + 0x74, true), size: ddv.getUint32(p + 0x78, true) });
  }
  const e = entries.find(x => x.type === 2 && names.includes(x.name));
  if (!e) throw new Error('Hittar inget kalkylblad i .xls-filen.');
  if (e.size >= cutoff) return read(e.start).subarray(0, e.size);

  // Liten ström: ligger i ministrömmen (rotens ström) med egen FAT.
  const root = entries.find(x => x.type === 5)!;
  const ministream = read(root.start);
  const mfBytes = read(miniFatStart);
  const mdv = new DataView(mfBytes.buffer);
  const minifat: number[] = [];
  for (let i = 0; i + 4 <= mfBytes.length; i += 4) minifat.push(mdv.getUint32(i, true));
  const secs = chain(e.start, minifat);
  const out = new Uint8Array(secs.length * miniSize);
  secs.forEach((s, i) => out.set(ministream.subarray(s * miniSize, (s + 1) * miniSize), i * miniSize));
  return out.subarray(0, e.size);
}

/** Läser en sträng som kan fortsätta i CONTINUE-poster (varje ny post börjar med en flaggbyte). */
class Segs {
  i = 0; p = 0;
  constructor(private segs: Uint8Array[]) {}
  private get cur() { return this.segs[this.i]!; }
  private roll() { while (this.i < this.segs.length && this.p >= this.cur.length) { this.i++; this.p = 0; } }
  get done() { this.roll(); return this.i >= this.segs.length; }
  u8() { this.roll(); return this.cur[this.p++]!; }
  u16() { return this.u8() | (this.u8() << 8); }
  u32() { return (this.u16() | (this.u16() << 16)) >>> 0; }
  skip(n: number) { for (let k = 0; k < n; k++) this.u8(); }
  str(): string {
    const cch = this.u16();
    let flags = this.u8();
    const rich = flags & 8 ? this.u16() : 0;
    const ext = flags & 4 ? this.u32() : 0;
    let s = '';
    for (let k = 0; k < cch; k++) {
      if (this.p >= this.cur.length) { this.i++; this.p = 0; flags = this.cur[this.p++]!; }
      s += String.fromCharCode(flags & 1 ? this.u16() : this.u8());
    }
    this.skip(rich * 4 + ext);
    return s;
  }
}

const rk = (v: number): number => {
  let n: number;
  if (v & 2) n = v >> 2;
  else { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, v & 0xfffffffc, true); n = b.getFloat64(0, true); }
  return v & 1 ? n / 100 : n;
};

/** Byte-strängen i BOUNDSHEET och LABEL (inte uppdelad). */
function shortStr(d: Uint8Array, p: number, cch: number): string {
  const high = d[p]! & 1;
  let s = '';
  for (let k = 0; k < cch; k++) s += String.fromCharCode(high ? d[p + 1 + 2 * k]! | (d[p + 2 + 2 * k]! << 8) : d[p + 1 + k]!);
  return s;
}

export function readXls(input: ArrayBuffer | Uint8Array): XlsSheet[] {
  const wb = cfbStream(input instanceof Uint8Array ? input : new Uint8Array(input), ['Workbook', 'Book']);
  const dv = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);
  const recs: { type: number; pos: number; data: Uint8Array }[] = [];
  for (let p = 0; p + 4 <= wb.length;) {
    const type = dv.getUint16(p, true), len = dv.getUint16(p + 2, true);
    recs.push({ type, pos: p, data: wb.subarray(p + 4, p + 4 + len) });
    p += 4 + len;
  }
  const sheetsAt = new Map<number, string>();
  let sst: string[] = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i]!;
    if (r.type === 0x85) {
      const d = r.data, rdv = new DataView(d.buffer, d.byteOffset, d.byteLength);
      if (d[5] === 0) sheetsAt.set(rdv.getUint32(0, true), shortStr(d, 7, d[6]!));
    } else if (r.type === 0xfc) {
      const segs = [r.data];
      for (let j = i + 1; recs[j]?.type === 0x3c; j++) segs.push(recs[j]!.data);
      const s = new Segs(segs);
      s.skip(4);
      const n = s.u32();
      sst = [];
      for (let k = 0; k < n && !s.done; k++) sst.push(s.str());
    }
  }

  const out: XlsSheet[] = [];
  let sheet: { name: string; cells: Map<number, unknown[]> } | null = null;
  const put = (row: number, col: number, v: unknown) => {
    const r = sheet!.cells.get(row) ?? [];
    r[col] = v;
    sheet!.cells.set(row, r);
  };
  const finish = () => {
    if (!sheet) return;
    const max = Math.max(-1, ...sheet.cells.keys());
    const data: unknown[][] = [];
    for (let i = 0; i <= max; i++) data.push(Array.from(sheet.cells.get(i) ?? [], v => v ?? null));
    out.push({ sheet: sheet.name, data });
    sheet = null;
  };
  for (const r of recs) {
    const d = r.data, rdv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    if (r.type === 0x809) { finish(); const name = sheetsAt.get(r.pos); if (name !== undefined) sheet = { name, cells: new Map() }; continue; }
    if (!sheet) continue;
    const row = d.length >= 4 ? rdv.getUint16(0, true) : 0, col = d.length >= 4 ? rdv.getUint16(2, true) : 0;
    switch (r.type) {
      case 0xfd: put(row, col, sst[rdv.getUint32(6, true)] ?? ''); break;
      case 0x204: put(row, col, shortStr(d, 8, rdv.getUint16(6, true))); break;
      case 0x203: put(row, col, rdv.getFloat64(6, true)); break;
      case 0x27e: put(row, col, rk(rdv.getUint32(6, true))); break;
      case 0xbd: {
        const last = rdv.getUint16(d.length - 2, true);
        for (let c = col, p = 4; c <= last; c++, p += 6) put(row, c, rk(rdv.getUint32(p + 2, true)));
        break;
      }
      case 0x06: if (rdv.getUint16(12, true) !== 0xffff) put(row, col, rdv.getFloat64(6, true)); break;
      case 0x0a: finish(); break;
    }
  }
  finish();
  return out;
}
