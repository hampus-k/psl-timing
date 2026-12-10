/**
 * Flera tävlingar: en händelselogg (SQLite) per tävling i mappen tavlingar/,
 * och en lista i tavlingar.json. Bara en tävling är öppen åt gången.
 *
 * - Skapa: ny tom logg, öppnas direkt.
 * - Stäng: loggen stängs, inget är öppet. Öppna igen när som helst och fortsätt.
 * - Avsluta: tävlingen är klar och öppnas bara för visning och utskrift.
 *   Den kan öppnas för ändring igen.
 * - Den öppna tävlingen kommer ihåg sig själv: efter omstart öppnas den igen.
 *
 * Finns en äldre ensam tävlingsfil (data/tavling.db) läggs den in i listan.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, relative } from 'node:path';
import type { App } from './app.js';
import { newStationKey } from './auth.js';
import { COMPETITION_FORMS, formOf, type CompetitionForm } from '@psl/core';
import { EventStore } from './store.js';

export type CompetitionStatus = 'aktiv' | 'avslutad';

export interface CompetitionInfo {
  id: string;
  name: string;
  /** ms sedan 1970. */
  createdAt: number;
  updatedAt: number;
  status: CompetitionStatus;
  /** Tävlingsform. Saknas i tävlingar skapade före AlpinTiming, och de är PSL (formOf). */
  form?: CompetitionForm;
  /** Tävlingsdag "ÅÅÅÅ-MM-DD", backe och arrangerande klubb. */
  date?: string;
  venue?: string;
  club?: string;
  /** Loggfilen, relativt datamappen. */
  file: string;
  /** Antal åkare och körda heat, för listan. */
  racers?: number;
  heatsDone?: number;
  heatsTotal?: number;
  /** Molnläge: nyckeln som tidtagarstationen ansluter med. Visas bara för inloggade. */
  stationKey?: string;
}

export interface LibraryView {
  open: string | null;
  list: CompetitionInfo[];
}

export type LibraryAction =
  | ({ op: 'create'; name: string; form?: CompetitionForm } & CompetitionDetails)
  | { op: 'open'; id: string }
  | { op: 'close' }
  | { op: 'finish' }
  | { op: 'reopen' }
  | { op: 'rename'; id: string; name: string }
  /**
   * Radera en tävling som inte är öppen (Hampus 2026-12-10). Filerna flyttas till
   * tavlingar/raderade/ så att en tävling som raderats av misstag kan räddas för hand.
   */
  | { op: 'delete'; id: string }
  /** Ändra datum, backe och klubb (namnet följer tävlingens startlista). */
  | ({ op: 'details'; id: string } & CompetitionDetails);

export interface CompetitionDetails { date?: string; venue?: string; club?: string }

/** Kontrollera datum, backe och klubb. */
function details(a: CompetitionDetails): CompetitionDetails {
  const out: CompetitionDetails = {};
  if (a.date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date) || Number.isNaN(Date.parse(a.date))) throw new Error('Datumet ska skrivas ÅÅÅÅ-MM-DD');
    out.date = a.date;
  }
  if (a.venue?.trim()) out.venue = a.venue.trim().slice(0, 80);
  if (a.club?.trim()) out.club = a.club.trim().slice(0, 80);
  return out;
}

const BACKUPS = 20;

interface IndexFile { open: string | null; list: CompetitionInfo[] }

export class Library {
  private index: IndexFile;
  private readonly indexPath: string;
  private store: EventStore | null = null;
  private listeners = new Set<() => void>();
  /** Anropas med kopian efter varje säkerhetskopia (t.ex. uppladdning till Azure Blob). */
  onBackup: ((info: CompetitionInfo, file: string) => void) | null = null;

  constructor(private readonly dataDir: string, private readonly app: App, legacyFile?: string) {
    mkdirSync(join(dataDir, 'tavlingar'), { recursive: true });
    this.indexPath = join(dataDir, 'tavlingar.json');
    this.index = existsSync(this.indexPath)
      ? JSON.parse(readFileSync(this.indexPath, 'utf8')) as IndexFile
      : { open: null, list: [] };
    if (!existsSync(this.indexPath) && legacyFile && existsSync(legacyFile)) this.adoptLegacy(legacyFile);
    const open = this.index.open && this.find(this.index.open);
    if (open) this.load(open);
    else { this.index.open = null; this.app.load(null); }
    this.save();
    app.onChange(() => this.track());
  }

  view(): LibraryView {
    return {
      open: this.index.open,
      list: [...this.index.list].sort((a, b) => b.updatedAt - a.updatedAt).map(({ stationKey: _, ...c }) => c),
    };
  }

  /** Den öppna tävlingens nyckel för tidtagarstationen (skapas vid behov). */
  stationKey(): string | null {
    const info = this.index.open ? this.find(this.index.open) : undefined;
    if (!info) return null;
    if (!info.stationKey) { info.stationKey = newStationKey(); this.save(); }
    return info.stationKey;
  }

  /** Ny nyckel för den öppna tävlingen (den gamla slutar gälla). */
  newStationKey(): string {
    const info = this.current();
    info.stationKey = newStationKey();
    this.save();
    this.emit();
    return info.stationKey;
  }

  /** Den öppna tävlingen, för säkerhetskopior. */
  openInfo(): CompetitionInfo | null {
    return (this.index.open && this.find(this.index.open)) || null;
  }

  /** Ta en säkerhetskopia nu (t.ex. när tävlingen avslutas). */
  backupNow(): void {
    const info = this.openInfo();
    if (info) this.backup(info);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  apply(a: LibraryAction): void {
    switch (a.op) {
      case 'create': {
        const name = a.name.trim();
        if (!name) throw new Error('Ge tävlingen ett namn');
        const form = a.form ?? 'psl';
        if (!COMPETITION_FORMS.includes(form)) throw new Error('Okänd tävlingsform');
        const id = `${new Date().toISOString().slice(0, 10)}-${randomBytes(3).toString('hex')}`;
        const now = Date.now();
        const info: CompetitionInfo = { id, name, createdAt: now, updatedAt: now, status: 'aktiv', form, ...details(a), file: join('tavlingar', `${id}.db`) };
        this.index.list.push(info);
        this.load(info);
        break;
      }
      case 'open': {
        const info = this.find(a.id);
        if (!info) throw new Error('Tävlingen finns inte');
        if (this.index.open !== info.id) this.load(info);
        break;
      }
      case 'close':
        this.unload();
        this.app.load(null);
        break;
      case 'finish': {
        const info = this.current();
        info.status = 'avslutad'; info.updatedAt = Date.now();
        this.app.setReadonly(true);
        this.backup(info);
        break;
      }
      case 'reopen': {
        const info = this.current();
        info.status = 'aktiv'; info.updatedAt = Date.now();
        this.app.setReadonly(false);
        break;
      }
      case 'details': {
        const info = this.find(a.id);
        if (!info) throw new Error('Tävlingen finns inte');
        const d = details(a);
        delete info.date; delete info.venue; delete info.club;
        Object.assign(info, d);
        info.updatedAt = Date.now();
        break;
      }
      case 'delete': {
        const info = this.find(a.id);
        if (!info) throw new Error('Tävlingen finns inte');
        if (this.index.open === info.id) throw new Error('Stäng tävlingen innan den raderas');
        this.trash(info);
        this.index.list = this.index.list.filter(c => c.id !== info.id);
        break;
      }
      case 'rename': {
        const info = this.find(a.id);
        if (!info) throw new Error('Tävlingen finns inte');
        const name = a.name.trim();
        if (!name) throw new Error('Ge tävlingen ett namn');
        info.name = name;
        break;
      }
    }
    this.save();
    this.emit();
  }

  closeAll(): void {
    this.store?.close();
    this.store = null;
  }

  private current(): CompetitionInfo {
    const info = this.index.open ? this.find(this.index.open) : undefined;
    if (!info) throw new Error('Ingen tävling är öppen');
    return info;
  }

  private find(id: string): CompetitionInfo | undefined {
    return this.index.list.find(c => c.id === id);
  }

  private path(info: CompetitionInfo): string {
    return isAbsolute(info.file) ? info.file : join(this.dataDir, info.file);
  }

  private load(info: CompetitionInfo): void {
    this.unload();
    this.store = new EventStore(this.path(info));
    this.index.open = info.id;
    this.app.load(this.store, { id: info.id, readonly: info.status === 'avslutad', form: formOf(info) });
    this.track();
  }

  private unload(): void {
    this.store?.close();
    this.store = null;
    this.index.open = null;
  }

  /** Håll namn och siffror i listan i takt med den öppna tävlingen. */
  private track(): void {
    const info = this.index.open ? this.find(this.index.open) : undefined;
    if (!info) return;
    const s = this.app.comp.snapshot();
    const a = s.alpine;
    let racers = s.classes.reduce((n, c) => n + Object.keys(c.bracket.racers).length, 0);
    let done = 0, total = 0;
    if (a) {
      // Alpint: "heat" i listan = åk (en åkare, ett åk).
      racers = a.setup.racers.length;
      done = a.done.filter(d => !d.racerId.startsWith('föråkare:')).length;
      total = a.rides.filter(r => !r.racerId.startsWith('föråkare:')).length + (a.run < a.setup.runs ? (a.run === 0 ? a.setup.runs : 1) * racers : 0);
    }
    for (const r of a ? [] : s.schedule) {
      const h = s.classes.find(c => c.id === r.classId)?.bracket.heats.find(x => x.id === r.heatId);
      if (!h || h.walkover || (h.solo && r.runIndex === 1)) continue;
      total++;
      if (h.runs[r.runIndex]) done++;
    }
    const changed = (s.name && s.name !== info.name) || info.racers !== racers || info.heatsDone !== done || info.heatsTotal !== total;
    if (!changed) return;
    // Alpint: säkerhetskopia var tionde åk i stället för efter varje.
    if (info.heatsDone !== undefined && info.heatsDone !== done && (!a || done % 10 === 0)) this.backup(info);
    if (s.name) info.name = s.name;
    info.racers = racers; info.heatsDone = done; info.heatsTotal = total;
    info.updatedAt = Date.now();
    this.save();
    this.emit();
  }

  /** Säkerhetskopia efter varje heat; de senaste BACKUPS behålls per tävling. */
  private backup(info: CompetitionInfo): void {
    if (!this.store) return;
    try {
      const dir = join(this.dataDir, 'tavlingar', 'sakerhetskopior', info.id);
      mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = join(dir, `${stamp}.db`);
      this.store.backup(file);
      this.onBackup?.(info, file);
      const files = readdirSync(dir).filter(f => f.endsWith('.db')).sort();
      for (const f of files.slice(0, Math.max(0, files.length - BACKUPS))) rmSync(join(dir, f), { force: true });
    } catch (err) {
      console.error('Säkerhetskopian misslyckades:', (err as Error).message);
    }
  }

  /** Flytta tävlingens logg (med -wal/-shm) och säkerhetskopior till tavlingar/raderade/<id>-<tid>/. */
  private trash(info: CompetitionInfo): void {
    const dest = join(this.dataDir, 'tavlingar', 'raderade', `${info.id}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    mkdirSync(dest, { recursive: true });
    const db = this.path(info);
    for (const f of [db, `${db}-wal`, `${db}-shm`, `${db}-journal`]) if (existsSync(f)) renameSync(f, join(dest, basename(f)));
    const backups = join(this.dataDir, 'tavlingar', 'sakerhetskopior', info.id);
    if (existsSync(backups)) renameSync(backups, join(dest, 'sakerhetskopior'));
    writeFileSync(join(dest, 'tavling.json'), JSON.stringify(info, null, 2));
  }

  private adoptLegacy(file: string): void {
    const probe = new EventStore(file);
    const n = probe.count();
    probe.close();
    if (!n) return;
    const now = Date.now();
    const rel = relative(this.dataDir, file);
    this.index.list.push({
      id: basename(file).replace(/\.db$/, '') || 'tavling', name: 'Tidigare tävling', createdAt: now, updatedAt: now,
      status: 'aktiv', file: rel.startsWith('..') ? file : rel,
    });
    this.index.open = this.index.list[0]!.id;
  }

  /** Listfilen tavlingar.json (följer med i säkerhetskopian i molnet). */
  get indexFile(): string { return this.indexPath; }

  private save(): void {
    const tmp = `${this.indexPath}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.index, null, 2));
    renameSync(tmp, this.indexPath);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
