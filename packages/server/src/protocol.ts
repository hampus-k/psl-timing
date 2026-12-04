/**
 * Meddelanden över WebSocket (JSON).
 *
 * Klient → server
 *   { type: 'hello', role: 'operator' | 'viewer' | 'bridge' }
 *   { type: 'cmd', id, event }           operatören (event = CompetitionEvent utom 'impulse')
 *   { type: 'time', id, time }           bryggan skickar en klocktid
 *   { type: 'bridge-status', status }    bryggan rapporterar anslutningsläge
 *   { type: 'ping', t0 }                 tidssynk (t0 = klientens ms)
 *   { type: 'clock-config', id, config } operatören väljer klockans anslutning
 *   { type: 'list-ports', id }           operatören vill se serieportarna
 *   { type: 'library', id, action }      operatören skapar, öppnar, stänger eller avslutar en tävling
 *
 * Server → klient
 *   { type: 'state', state }             hela läget efter varje ändring
 *   { type: 'ack', id, ok, error? }      svar på cmd/time, skickas EFTER att händelsen skrivits till disk
 *   { type: 'pong', t0, serverMs }       tidssynk
 *   { type: 'bridge', status }
 *   { type: 'library', view }            tävlingslistan och vilken som är öppen
 */
import type { ClockTime, CompetitionEvent } from './events.js';
import type { Snapshot } from './competition.js';
import type { ClockConfig, PortInfo } from './bridge-manager.js';
import type { LibraryAction, LibraryView } from './library.js';
import type { DisplayConfig, DisplayMode } from './display-manager.js';
import type { DisplayRows } from './display.js';

export type Role = 'operator' | 'viewer' | 'bridge';

export interface BridgeStatus {
  connected: boolean;
  /** T.ex. "FDS-Binary via COM3" eller "FDS-Timer via COM5". */
  description: string;
  /** Senaste fel eller varning. */
  message?: string;
  /** Upptäckta luckor i löpnumren som inte gått att hämta. */
  missing?: number[];
  updatedAtMs: number;
}

export type ClientMessage =
  | { type: 'hello'; role: Role }
  | { type: 'cmd'; id: number; event: Exclude<CompetitionEvent, { t: 'impulse' }> }
  | { type: 'time'; id: number; time: ClockTime }
  | { type: 'bridge-status'; status: BridgeStatus }
  | { type: 'ping'; t0: number }
  | { type: 'clock-config'; id: number; config: ClockConfig }
  | { type: 'list-ports'; id: number }
  | { type: 'library'; id: number; action: LibraryAction }
  | { type: 'display-config'; id: number; config: DisplayConfig }
  /** Visa en testtext på skylten i 15 s (tom = sluta). */
  | { type: 'display-test'; id: number; lines: [string, string] | null; pattern?: 'alla' }
  /** Tidtagarens val: tävling, klocka, egen text eller släckt. */
  | { type: 'display-mode'; id: number; mode: DisplayMode };

export type ServerMessage =
  | { type: 'state'; state: Snapshot }
  | { type: 'ack'; id: number; ok: boolean; error?: string }
  | { type: 'pong'; t0: number; serverMs: number }
  | { type: 'bridge'; status: BridgeStatus | null }
  | { type: 'clock-config'; config: ClockConfig | null }
  | { type: 'ports'; id: number; ports: PortInfo[]; error?: string }
  | { type: 'library'; view: LibraryView | null }
  /** Skyltens två rader, skickas vid varje ändring. */
  | { type: 'display'; lines: [string, string]; rows: DisplayRows; bytes: number[]; protocol: 'emit' | 'mall'; test: boolean; pattern?: 'alla' }
  | { type: 'display-config'; config: DisplayConfig | null }
  | { type: 'display-mode'; mode: DisplayMode }
  /** Svar på hello: vilken roll servern gav, och om klienten är på samma dator som servern. */
  | { type: 'access'; role: Role; local: boolean };
