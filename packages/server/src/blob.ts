/**
 * Säkerhetskopior till Azure Blob Storage (molnläge).
 *
 * PSL_BACKUP_URL är en SAS-adress till en container, t.ex.
 *   https://sslkpsl.blob.core.windows.net/psl-backup?sv=...&sig=...
 * (behörighet: läsa, skriva, skapa, lista). Inga Azure-paket behövs: en
 * blob laddas upp med en enda PUT (Put Blob, upp till 5 000 MB).
 *
 * Efter varje heat laddas tävlingens kopia upp två gånger:
 *   <tävlings-id>/<tidsstämpel>.db  historik
 *   <tävlings-id>/senaste.db        den som läses tillbaka
 * och listan tavlingar.json. Uppladdningar köas och görs en i taget; ett fel
 * loggas och försöks igen vid nästa heat (tävlingen stannar aldrig för det).
 *
 * Vid start: är datamappen tom men containern har en tavlingar.json hämtas
 * tävlingarna tillbaka (t.ex. ny app eller tappad disk).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export class BlobBackup {
  private base: URL;
  private queue: Promise<void> = Promise.resolve();
  /** Senaste fel, för loggen och statusen. */
  lastError: string | null = null;
  lastOkAt: number | null = null;

  constructor(containerSasUrl: string, private log: (m: string) => void = console.log, private fetchFn: typeof fetch = fetch) {
    this.base = new URL(containerSasUrl);
    if (!this.base.search) throw new Error('PSL_BACKUP_URL saknar SAS-token (?sv=...&sig=...)');
  }

  private url(name: string): string {
    const u = new URL(this.base.toString());
    u.pathname = `${u.pathname.replace(/\/$/, '')}/${name.split('/').map(encodeURIComponent).join('/')}`;
    return u.toString();
  }

  /** Lägg en uppladdning i kön. Filen läses när det är dess tur. */
  upload(name: string, file: string, contentType = 'application/octet-stream'): Promise<void> {
    const job = this.queue.then(async () => {
      try {
        const body = readFileSync(file);
        const res = await this.fetchFn(this.url(name), {
          method: 'PUT',
          headers: { 'x-ms-blob-type': 'BlockBlob', 'content-type': contentType, 'x-ms-version': '2021-12-02' },
          body,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
        this.lastError = null; this.lastOkAt = Date.now();
      } catch (err) {
        this.lastError = `${name}: ${(err as Error).message}`;
        this.log(`Säkerhetskopian till Azure Blob misslyckades: ${this.lastError}`);
      }
    });
    this.queue = job;
    return job;
  }

  /** Kopian efter ett heat: historik + senaste, och tävlingslistan. */
  backupCompetition(id: string, file: string, indexFile: string): Promise<void> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    void this.upload(`${id}/${stamp}.db`, file);
    void this.upload(`${id}/senaste.db`, file);
    return this.upload('tavlingar.json', indexFile, 'application/json');
  }

  private async get(name: string): Promise<Buffer | null> {
    const res = await this.fetchFn(this.url(name), { headers: { 'x-ms-version': '2021-12-02' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status} vid hämtning av ${name}`);
    return Buffer.from(await res.arrayBuffer());
  }

  /**
   * Hämta tillbaka tävlingarna om datamappen saknar tavlingar.json.
   * Returnerar antalet återställda tävlingar.
   */
  async restoreIfEmpty(dataDir: string): Promise<number> {
    const indexPath = join(dataDir, 'tavlingar.json');
    if (existsSync(indexPath)) return 0;
    const index = await this.get('tavlingar.json');
    if (!index) return 0;
    const parsed = JSON.parse(index.toString('utf8')) as { open: string | null; list: { id: string; file: string }[] };
    let n = 0;
    for (const c of parsed.list) {
      const db = await this.get(`${c.id}/senaste.db`);
      if (!db) { this.log(`Ingen kopia av ${c.id} i Azure Blob; den hoppas över.`); continue; }
      const target = join(dataDir, c.file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, db);
      n++;
    }
    parsed.list = parsed.list.filter(c => existsSync(join(dataDir, c.file)));
    if (parsed.open && !parsed.list.some(c => c.id === parsed.open)) parsed.open = null;
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(indexPath, JSON.stringify(parsed, null, 2));
    return n;
  }
}
