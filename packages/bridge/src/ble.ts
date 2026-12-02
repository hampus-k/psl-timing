/**
 * BLE-transport med @stoprocent/noble (valfritt beroende).
 *
 * GISSNING, ej provat mot hårdvara: noble på Windows kräver en BLE-adapter som
 * Windows-stacken stöder. Hittas inte modulen skrivs ett tydligt fel ut.
 */
import { BLE_SERVICE, BLE_TBOX_RX, BLE_TBOX_TX } from '@psl/fds';
import type { Transport } from './types.js';

const short = (u: string) => u.replace(/-/g, '').toLowerCase();

/* Minimal typning av det vi använder ur noble. */
interface Characteristic { uuid: string; subscribe(cb: (e?: Error) => void): void; write(d: Buffer, withoutResponse: boolean, cb: (e?: Error) => void): void; on(ev: 'data', fn: (d: Buffer) => void): void }
interface Peripheral {
  advertisement: { localName?: string };
  id: string;
  connectAsync(): Promise<void>;
  disconnectAsync(): Promise<void>;
  discoverSomeServicesAndCharacteristicsAsync(s: string[], c: string[]): Promise<{ characteristics: Characteristic[] }>;
  once(ev: 'disconnect', fn: () => void): void;
}
interface Noble {
  waitForPoweredOnAsync(): Promise<void>;
  startScanningAsync(s: string[], dup: boolean): Promise<void>;
  stopScanningAsync(): Promise<void>;
  on(ev: 'discover', fn: (p: Peripheral) => void): void;
  removeListener(ev: 'discover', fn: (p: Peripheral) => void): void;
}

async function loadNoble(): Promise<Noble> {
  try {
    const m = await import('@stoprocent/noble' as string) as { default?: Noble } & Noble;
    return m.default ?? m;
  } catch {
    throw new Error('BLE-stöd saknas. Installera med: npm install @stoprocent/noble');
  }
}

export class BleTransport implements Transport {
  private peripheral: Peripheral | null = null;
  private rx: Characteristic | null = null;
  private dataFns: ((c: Uint8Array) => void)[] = [];
  private closeFns: ((r: string) => void)[] = [];
  private name = '';

  /** nameFilter: del av TBoxens namn eller id; tomt = första TBox som hittas. */
  constructor(private nameFilter = '', private scanTimeoutMs = 15_000) {}

  get description(): string { return `BLE ${this.name || this.nameFilter || 'TBox'}`; }

  async open(): Promise<void> {
    const noble = await loadNoble();
    await noble.waitForPoweredOnAsync();
    const p = await new Promise<Peripheral>((res, rej) => {
      const timer = setTimeout(() => { noble.removeListener('discover', on); void noble.stopScanningAsync(); rej(new Error('Hittade ingen TBox via BLE')); }, this.scanTimeoutMs);
      const on = (x: Peripheral) => {
        const label = `${x.advertisement.localName ?? ''} ${x.id}`;
        if (this.nameFilter && !label.toLowerCase().includes(this.nameFilter.toLowerCase())) return;
        clearTimeout(timer); noble.removeListener('discover', on); void noble.stopScanningAsync(); res(x);
      };
      noble.on('discover', on);
      void noble.startScanningAsync([short(BLE_SERVICE)], false);
    });
    this.name = p.advertisement.localName ?? p.id;
    await p.connectAsync();
    const { characteristics } = await p.discoverSomeServicesAndCharacteristicsAsync([short(BLE_SERVICE)], [short(BLE_TBOX_TX), short(BLE_TBOX_RX)]);
    const tx = characteristics.find(c => c.uuid === short(BLE_TBOX_TX));
    const rx = characteristics.find(c => c.uuid === short(BLE_TBOX_RX));
    if (!tx || !rx) throw new Error('TBoxen saknar FDS-tjänsten');
    tx.on('data', d => { for (const f of this.dataFns) f(new Uint8Array(d)); });
    await new Promise<void>((res, rej) => tx.subscribe(e => (e ? rej(e) : res())));
    p.once('disconnect', () => { for (const f of this.closeFns) f('BLE-anslutningen bröts'); });
    this.peripheral = p; this.rx = rx;
  }

  async write(data: Uint8Array): Promise<void> {
    const rx = this.rx;
    if (!rx) throw new Error('Inte ansluten');
    await new Promise<void>((res, rej) => rx.write(Buffer.from(data), false, e => (e ? rej(e) : res())));
  }

  async close(): Promise<void> {
    const p = this.peripheral;
    this.peripheral = null; this.rx = null;
    await p?.disconnectAsync();
  }

  onData(fn: (c: Uint8Array) => void): void { this.dataFns.push(fn); }
  onClose(fn: (r: string) => void): void { this.closeFns.push(fn); }
}
