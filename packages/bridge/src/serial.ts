/**
 * USB (CDC) eller RS232 via serialport.
 * USB kräver att DTR sätts när porten öppnas (FDS Wired-spec kap. 2).
 */
import type { SerialPort as SerialPortType } from 'serialport';
import type { Transport } from './types.js';

/** Laddas först när en serieport används, så att sim och BLE fungerar utan serialport. */
async function serialport(): Promise<typeof import('serialport')> {
  return import('serialport');
}

export class SerialTransport implements Transport {
  private port: SerialPortType | null = null;
  private dataFns: ((c: Uint8Array) => void)[] = [];
  private closeFns: ((r: string) => void)[] = [];

  /** @param requireDtr false för skylt och avlyssning: DTR sätts om det går. */
  constructor(private path: string, private baudRate = 9600, private requireDtr = true) {}

  get description(): string { return `${this.path}`; }

  async open(): Promise<void> {
    const { SerialPort } = await serialport();
    const p = new SerialPort({ path: this.path, baudRate: this.baudRate, dataBits: 8, parity: 'none', stopBits: 1, autoOpen: false });
    await new Promise<void>((res, rej) => p.open(err => (err ? rej(err) : res())));
    await new Promise<void>((res, rej) => p.set({ dtr: true }, err => (err && this.requireDtr ? rej(err) : res())));
    p.on('data', (b: Buffer) => { for (const f of this.dataFns) f(new Uint8Array(b)); });
    p.on('close', (err?: Error | null) => { for (const f of this.closeFns) f(err ? err.message : 'Porten stängdes'); });
    p.on('error', err => { for (const f of this.closeFns) f(err.message); });
    this.port = p;
  }

  async write(data: Uint8Array): Promise<void> {
    const p = this.port;
    if (!p) throw new Error('Porten är inte öppen');
    await new Promise<void>((res, rej) => p.write(Buffer.from(data), err => (err ? rej(err) : p.drain(e2 => (e2 ? rej(e2) : res())))));
  }

  async close(): Promise<void> {
    const p = this.port;
    this.port = null;
    if (p?.isOpen) await new Promise<void>(res => p.close(() => res()));
  }

  onData(fn: (c: Uint8Array) => void): void { this.dataFns.push(fn); }
  onClose(fn: (r: string) => void): void { this.closeFns.push(fn); }

  /** Lista portar; FDS-enheter brukar synas med tillverkare eller VID. */
  static async list(): Promise<{ path: string; label: string }[]> {
    const { SerialPort } = await serialport();
    const ports = await SerialPort.list();
    return ports.map(p => ({ path: p.path, label: [p.manufacturer, (p as { friendlyName?: string }).friendlyName, p.vendorId && `VID ${p.vendorId}`].filter(Boolean).join(', ') }));
  }
}
