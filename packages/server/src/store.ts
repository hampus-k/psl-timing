/**
 * Append-only händelselogg i SQLite (node:sqlite, inga inbyggda tillägg att kompilera).
 *
 * synchronous=FULL + WAL: när append() returnerar ligger händelsen på disk,
 * även om strömmen går direkt efter. Först då kvitteras kommandot till klienten.
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { CompetitionEvent, StoredEvent } from './events.js';

export class EventStore {
  /**
   * Molnläge: filen ligger på en nätverksdisk (Azure App Service /home är
   * SMB/CIFS). Med locking_mode=EXCLUSIVE före WAL använder SQLite inget delat
   * minne och låser filen en gång; bara den här processen skriver ändå.
   */
  static exclusive = false;
  private db: DatabaseSync;
  private insert: StatementSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    if (EventStore.exclusive) this.db.exec('PRAGMA locking_mode = EXCLUSIVE;');
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS events (
        id   INTEGER PRIMARY KEY AUTOINCREMENT,
        at   INTEGER NOT NULL,
        type TEXT    NOT NULL,
        body TEXT    NOT NULL
      );
    `);
    this.insert = this.db.prepare('INSERT INTO events (at, type, body) VALUES (?, ?, ?)');
  }

  append(event: CompetitionEvent, at = Date.now()): StoredEvent {
    const r = this.insert.run(at, event.t, JSON.stringify(event));
    return { id: Number(r.lastInsertRowid), at, event };
  }

  *all(): Generator<StoredEvent> {
    const rows = this.db.prepare('SELECT id, at, body FROM events ORDER BY id').iterate() as Iterable<{ id: number; at: number; body: string }>;
    for (const row of rows) yield { id: row.id, at: row.at, event: JSON.parse(row.body) as CompetitionEvent };
  }

  count(): number {
    const r = this.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number };
    return r.n;
  }

  /** Konsekvent kopia av hela loggen till en ny fil (SQLite VACUUM INTO). */
  backup(path: string): void {
    this.db.prepare('VACUUM INTO ?').run(path);
  }

  close(): void { this.db.close(); }
}
