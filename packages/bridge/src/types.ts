/** Samma form som ClockTime i @psl/server (bryggan beror inte på servern). */
export interface ClockTime {
  stampUs: number;
  channel: number;
  seq: number;
  manual: boolean;
  recalled: boolean;
  receivedAtMs: number;
  source: string;
  /** Allt annat klockan skickade, för klockloggen. */
  info?: Record<string, string | number | boolean>;
  /** Meddelandet som det kom (hex eller textrad). */
  raw?: string;
}

/** En byte-ström till klockan: USB eller serieport. */
export interface Transport {
  readonly description: string;
  open(): Promise<void>;
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  onData(fn: (chunk: Uint8Array) => void): void;
  onClose(fn: (reason: string) => void): void;
}

/**
 * Tolkar protokollet ovanpå en transport och levererar tider.
 * `requestDownload` ber klockan skicka om åkets tider (för att fylla luckor).
 */
export interface Protocol {
  readonly name: string;
  attach(t: Transport, emit: (time: Omit<ClockTime, 'source'>) => void, log: (msg: string) => void): Promise<void>;
  requestDownload(): Promise<void>;
}
