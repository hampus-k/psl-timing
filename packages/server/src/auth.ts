/**
 * Inloggning i molnläge (enkla konton i appen).
 *
 * - Konton i anvandare.json i datamappen: namn, roll och lösenord som scrypt-hash.
 * - Det första kontot (admin) skapas från miljövariabeln PSL_ADMIN_PASSWORD.
 *   Admin lägger till fler tidtagare i webben under Tävlingar → Konton.
 * - Sessionen är en signerad kaka (HMAC-SHA256) och överlever omstart av
 *   servern. Hemligheten ligger i sessionsnyckel.txt, eller PSL_SESSION_SECRET.
 * - Felaktiga inloggningar bromsas per adress.
 *
 * I lokalt läge används inget av detta: där är den egna datorn operatör.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';

export type UserRole = 'admin' | 'tidtagare';

export interface User { name: string; role: UserRole; hash: string; createdAt: number }
export interface UserView { name: string; role: UserRole; createdAt: number }
export interface Session { name: string; role: UserRole }

export const COOKIE = 'psl_session';
const SESSION_DAYS = 14;

const hashPassword = (pw: string, salt = randomBytes(16)): string =>
  `scrypt$${salt.toString('base64')}$${scryptSync(pw, salt, 32).toString('base64')}`;

function checkPassword(pw: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = scryptSync(pw, Buffer.from(salt, 'base64'), want.length);
  return timingSafeEqual(want, got);
}

const validName = (n: string) => /^[a-zA-Z0-9._@-]{2,40}$/.test(n);
const validPassword = (p: string) => typeof p === 'string' && p.length >= 8 && p.length <= 200;

export class Auth {
  private users: User[] = [];
  private readonly path: string;
  private readonly secret: Buffer;
  /** Misslyckade inloggningar per adress: tidpunkter (ms). */
  private failures = new Map<string, number[]>();

  constructor(dataDir: string, env: { adminPassword?: string; sessionSecret?: string } = {}) {
    this.path = join(dataDir, 'anvandare.json');
    if (existsSync(this.path)) this.users = (JSON.parse(readFileSync(this.path, 'utf8')) as { users: User[] }).users ?? [];
    if (env.sessionSecret) this.secret = Buffer.from(env.sessionSecret, 'utf8');
    else {
      const p = join(dataDir, 'sessionsnyckel.txt');
      if (!existsSync(p)) writeFileSync(p, randomBytes(32).toString('base64'), { mode: 0o600 });
      this.secret = Buffer.from(readFileSync(p, 'utf8').trim(), 'base64');
    }
    if (env.adminPassword) {
      // Lösenordet i miljövariabeln gäller alltid för admin (så kan det återställas).
      const admin = this.users.find(u => u.name === 'admin');
      if (!admin) this.users.push({ name: 'admin', role: 'admin', hash: hashPassword(env.adminPassword), createdAt: Date.now() });
      else if (!checkPassword(env.adminPassword, admin.hash)) { admin.hash = hashPassword(env.adminPassword); admin.role = 'admin'; }
      this.save();
    }
  }

  get hasUsers(): boolean { return this.users.length > 0; }

  list(): UserView[] {
    return this.users.map(({ name, role, createdAt }) => ({ name, role, createdAt }));
  }

  add(name: string, password: string, role: UserRole = 'tidtagare'): void {
    name = String(name ?? '').trim();
    if (!validName(name)) throw new Error('Användarnamnet ska vara 2–40 tecken: bokstäver a–z, siffror, punkt, bindestreck eller @');
    if (!validPassword(password)) throw new Error('Lösenordet ska vara minst 8 tecken');
    if (this.users.some(u => u.name.toLowerCase() === name.toLowerCase())) throw new Error('Det finns redan ett konto med det namnet');
    this.users.push({ name, role: role === 'admin' ? 'admin' : 'tidtagare', hash: hashPassword(password), createdAt: Date.now() });
    this.save();
  }

  remove(name: string, by: string): void {
    if (name === by) throw new Error('Du kan inte ta bort ditt eget konto');
    const u = this.users.find(x => x.name === name);
    if (!u) throw new Error('Kontot finns inte');
    if (u.role === 'admin' && this.users.filter(x => x.role === 'admin').length === 1) throw new Error('Det måste finnas minst en admin');
    this.users = this.users.filter(x => x !== u);
    this.save();
  }

  setPassword(name: string, password: string): void {
    const u = this.users.find(x => x.name === name);
    if (!u) throw new Error('Kontot finns inte');
    if (!validPassword(password)) throw new Error('Lösenordet ska vara minst 8 tecken');
    u.hash = hashPassword(password);
    this.save();
  }

  /** Kontrollera namn och lösenord. Kastar med ett begripligt fel vid misslyckande. */
  login(name: string, password: string, from: string): { token: string; session: Session } {
    const now = Date.now();
    const recent = (this.failures.get(from) ?? []).filter(t => now - t < 10 * 60_000);
    if (recent.length >= 10) throw new Error('För många misslyckade försök. Vänta tio minuter.');
    const u = this.users.find(x => x.name.toLowerCase() === String(name ?? '').trim().toLowerCase());
    if (!u || !checkPassword(String(password ?? ''), u.hash)) {
      recent.push(now);
      this.failures.set(from, recent);
      throw new Error('Fel användarnamn eller lösenord');
    }
    this.failures.delete(from);
    const exp = now + SESSION_DAYS * 86_400_000;
    const body = Buffer.from(JSON.stringify({ n: u.name, e: exp })).toString('base64url');
    return { token: `${body}.${this.sign(body)}`, session: { name: u.name, role: u.role } };
  }

  /** Sessionen i en kaka, eller null. Kontot måste finnas kvar. */
  verify(token: string | undefined): Session | null {
    if (!token) return null;
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const want = Buffer.from(this.sign(body));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
      const { n, e } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { n: string; e: number };
      if (!(e > Date.now())) return null;
      const u = this.users.find(x => x.name === n);
      return u ? { name: u.name, role: u.role } : null;
    } catch { return null; }
  }

  fromRequest(req: Pick<IncomingMessage, 'headers'>): Session | null {
    return this.verify(parseCookies(req.headers.cookie)[COOKIE]);
  }

  private sign(body: string): string {
    return createHmac('sha256', this.secret).update(body).digest('base64url');
  }

  private save(): void {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify({ users: this.users }, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k) { try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* trasig kaka */ } }
  }
  return out;
}

/** Kakan för en session. Secure när sidan nås med https (Azure sätter x-forwarded-proto). */
export function sessionCookie(token: string | null, secure: boolean): string {
  const attrs = ['Path=/', 'HttpOnly', 'SameSite=Lax', ...(secure ? ['Secure'] : [])];
  return token === null
    ? `${COOKIE}=; ${attrs.join('; ')}; Max-Age=0`
    : `${COOKIE}=${token}; ${attrs.join('; ')}; Max-Age=${SESSION_DAYS * 86_400}`;
}

/** Läsbar nyckel för tidtagarstationen, t.ex. "K7QF-2MXD-9PLA-H3VE" (80 bitar). */
export function newStationKey(): string {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = randomBytes(16);
  let s = '';
  for (let i = 0; i < 16; i++) s += A[b[i]! % 32];
  return s.match(/.{4}/g)!.join('-');
}

/** Jämför nycklar oberoende av skiftläge, mellanslag och bindestreck. */
export function sameKey(a: string | undefined, b: string | undefined): boolean {
  const n = (x: string | undefined) => Buffer.from(String(x ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
  const x = n(a), y = n(b);
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}
