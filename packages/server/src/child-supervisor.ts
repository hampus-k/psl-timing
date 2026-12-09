/**
 * Kör bryggan (klocka eller skylt) som en egen process och startar om den om
 * den avslutas. Utskrifterna loggas med ett prefix, t.ex. "[brygga]".
 *
 * Väntan före omstart ges av `delayMs`: klockan väntar allt längre (1–30 s),
 * skylten alltid 5 s.
 */
import { spawn, type ChildProcess } from 'node:child_process';

export interface SupervisorOptions {
  script: string;
  /** T.ex. "brygga" eller "skylt". */
  label: string;
  log: (m: string) => void;
  /** Väntan före omstart; får veta hur länge processen körde. */
  delayMs: (ranMs: number) => number;
}

export class ChildSupervisor {
  private child: ChildProcess | null = null;
  private stopping = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private args: string[] | null = null;

  constructor(private opt: SupervisorOptions) {}

  get running(): boolean { return this.child !== null; }

  /** Starta med argumenten (null = inget att starta). */
  start(args: string[] | null): void {
    this.stopping = false;
    this.args = args;
    if (!args) return;
    const child = spawn(process.execPath, ['--no-warnings', this.opt.script, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    const pipe = (d: Buffer) => { for (const l of String(d).split(/\r?\n/)) if (l) this.opt.log(`[${this.opt.label}] ${l}`); };
    child.stdout?.on('data', pipe);
    child.stderr?.on('data', pipe);
    const started = Date.now();
    child.on('exit', code => {
      if (this.child === child) this.child = null;
      if (this.stopping) return;
      const wait = this.opt.delayMs(Date.now() - started);
      this.opt.log(`[${this.opt.label}] avslutades (kod ${code}), startar om om ${wait / 1000} s`);
      this.restartTimer = setTimeout(() => this.start(this.args), wait);
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    const c = this.child;
    if (!c) return;
    await new Promise<void>(res => { c.once('exit', () => res()); c.kill(); setTimeout(res, 3000); });
    this.child = null;
  }
}

/** Klockans regel: dubbla väntan vid varje krasch (1–30 s), börja om efter 30 s körning. */
export function backoffDelay(): { delayMs: (ranMs: number) => number; reset: () => void } {
  let backoff = 1000;
  return {
    delayMs: ran => {
      if (ran > 30_000) backoff = 1000;
      const wait = backoff;
      backoff = Math.min(backoff * 2, 30_000);
      return wait;
    },
    reset: () => { backoff = 1000; },
  };
}
