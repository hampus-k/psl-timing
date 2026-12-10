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
 *   { type: 'sim-impulse', id, channel, stampUs } manuell klocksimulering (klockan "Ingen – manuell simulering")
 *   { type: 'library', id, action }      operatören skapar, öppnar, stänger eller avslutar en tävling
 *
 * Server → klient
 *   { type: 'state', state }             hela läget efter varje ändring
 *   { type: 'ack', id, ok, error? }      svar på cmd/time, skickas EFTER att händelsen skrivits till disk
 *   { type: 'pong', t0, serverMs }       tidssynk
 *   { type: 'bridge', status }
 *   { type: 'library', view }            tävlingslistan och vilken som är öppen
 *
 * Molnläge, tidtagarstationen (se station-hub.ts och station.ts)
 *   → { type: 'hello', role: 'station', key }    nyckeln för den öppna tävlingen
 *   → { type: 'time' | 'bridge-status' }         som bryggan
 *   → { type: 'station-config', clock, display } utrustningens inställningar
 *   ← { type: 'station-rpc', id, op, config? }   ändra inställning eller lista portar
 *   → { type: 'station-reply', id, ok, ports? }
 *   ← { type: 'display', bytes }                 skyltens bytes
 */
import type { ClockTime, CompetitionEvent } from './events.js';
import type { Snapshot } from './competition.js';
import type { ClockConfig, PortInfo } from './bridge-manager.js';
import type { LibraryAction, LibraryView } from './library.js';
import type { DisplayConfig, DisplayMode } from './display-manager.js';
import type { DisplayRows } from './display.js';
import type { Session } from './auth.js';
import type { StationMessage, StationRequest, StationStatus } from './station-hub.js';

export type Role = 'operator' | 'viewer' | 'bridge' | 'station';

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
  | { type: 'hello'; role: Exclude<Role, 'station'> }
  /** Molnläge: tidtagarstationen ansluter med den öppna tävlingens nyckel. */
  | { type: 'hello'; role: 'station'; key: string; version?: string }
  | StationMessage
  | { type: 'cmd'; id: number; event: Exclude<CompetitionEvent, { t: 'impulse' }> }
  | { type: 'time'; id: number; time: ClockTime }
  | { type: 'bridge-status'; status: BridgeStatus }
  | { type: 'ping'; t0: number }
  | { type: 'clock-config'; id: number; config: ClockConfig }
  | { type: 'list-ports'; id: number }
  /** Manuell klocksimulering: en impuls på kanalen, stämpel i klockans tid (µs sedan 2001, lokal tid). */
  | { type: 'sim-impulse'; id: number; channel: number; stampUs: number }
  | { type: 'library'; id: number; action: LibraryAction }
  | { type: 'display-config'; id: number; config: DisplayConfig }
  /** Visa en testtext på skylten i 15 s (tom = sluta). */
  | { type: 'display-test'; id: number; lines: [string, string] | null; pattern?: 'alla' }
  /** Motionera skylten (vänd alla punkter fram och tillbaka) i så många minuter; null stoppar. */
  | { type: 'display-motion'; id: number; minutes: number | null }
  /** Tidtagarens val: tävling, klocka, egen text eller släckt. */
  | { type: 'display-mode'; id: number; mode: DisplayMode };

export type ServerMessage =
  /**
   * Läget. Med sameSetup saknas alpine.setup: den är oförändrad sedan förra
   * 'state' och klienten använder sin (se server.ts).
   */
  | { type: 'state'; state: Snapshot; sameSetup?: true }
  | { type: 'ack'; id: number; ok: boolean; error?: string }
  | { type: 'pong'; t0: number; serverMs: number }
  | { type: 'bridge'; status: BridgeStatus | null }
  | { type: 'clock-config'; config: ClockConfig | null }
  | { type: 'ports'; id: number; ports: PortInfo[]; error?: string }
  | { type: 'library'; view: LibraryView | null }
  /** Skyltens två rader, skickas vid varje ändring. */
  | { type: 'display'; lines: [string, string]; rows: DisplayRows; bytes: number[]; protocol: 'emit' | 'mall'; test: boolean; pattern?: 'alla'; motionUntilMs?: number }
  | { type: 'display-config'; config: DisplayConfig | null }
  | { type: 'display-mode'; mode: DisplayMode }
  /**
   * Svar på hello: vilken roll servern gav, om klienten är på samma dator som
   * servern, om servern kör i molnläge och vem som är inloggad.
   */
  | { type: 'access'; role: Role; local: boolean; cloud?: boolean; user?: Session | null; error?: string }
  /** Molnläge, till inloggade: tidtagarstationens läge (null = servern har ingen station). */
  | { type: 'station'; status: StationStatus | null }
  | StationRequest;
