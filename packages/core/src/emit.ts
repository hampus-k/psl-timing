/**
 * Skyltens bytes: EMIT-protokollet (avläst från SSF Timing) och en egen mall.
 * Används av servern (bygger bytes), bryggan (skriver dem) och webben
 * (ritar en kopia av skylten ur samma bytes).
 *
 * EMIT-ramen, avlyssnad 2026-12-03 (kontrollsumman stämmer på alla ramar):
 *   FF <adress> A2 { D2 <x> D3 <y> D4 <teckensnitt> <text> }... <summa> FF
 * - D2 x, D3 y: position i bildpunkter. Rad 1 har y = 00, rad 2 y = 12 (hex).
 *   SSF Timing skriver namnet på x = 00 och tiden på x = 4A.
 * - D4: teckensnitt. Resultat skickas med 70, klockan med 6B, och
 *   displaymotionering med 63 och tecknet 94 (hela skylten tänd).
 * - summa: låga 8 bitar av summan av alla bytes från adressen till sista tecknet.
 * - Texten är 7-bitars svensk ISO 646: Ä = [, Ö = \, Å = ], ä = {, ö = |, å = }.
 */

export const EMIT_ROW_Y = [0x00, 0x12] as const;
/** Där SSF Timing skriver tiden. */
export const EMIT_RIGHT_X = 0x4a;
export const EMIT_FONT = 0x70;
/** Platstecken + 9 tecken namn, som SSF Timing. */
/** Plats, mellanslag och 9 tecken namn, som SSF Timing ("1 EFTERNAMN"). */
export const EMIT_LEFT_WIDTH = 11;
export const EMIT_RIGHT_WIDTH = 7;

export interface EmitSegment { x: number; y: number; font: number; text: string; raw?: number[] }
export interface EmitFrame { address: number; segments: EmitSegment[]; checksumOk: boolean }

/** En rad på skylten: vänster text på x = 0 och höger text (tiden) på x = 4A. */
export interface DisplayRow { left: string; right: string }

const TO646: Record<string, string> = { Ä: '[', Ö: '\\', Å: ']', ä: '{', ö: '|', å: '}', É: '@', é: '`', Ü: '^', ü: '~', '–': '-', '—': '-' };
const FROM646: Record<string, string> = Object.fromEntries(Object.entries(TO646).filter(([k]) => !'–—'.includes(k)).map(([k, v]) => [v, k]));
const FOLD: Record<string, string> = { Æ: 'A', æ: 'a', Ø: 'O', ø: 'o', À: 'A', Á: 'A', È: 'E', Ê: 'E', Ë: 'E', à: 'a', á: 'a', è: 'e', ê: 'e', ë: 'e', Í: 'I', í: 'i', Ó: 'O', ó: 'o', Ú: 'U', ú: 'u', Ñ: 'N', ñ: 'n', Ç: 'C', ç: 'c', Ý: 'Y', ý: 'y' };

/** Text till skyltens 7-bitars teckenuppsättning. */
export function emitText(s: string): number[] {
  return [...s].map(ch => {
    const a = TO646[ch] ?? FOLD[ch] ?? ch;
    const c = a.charCodeAt(0);
    return c >= 0x20 && c < 0x7f ? c : 0x3f;
  });
}

function checksum(body: number[]): number { return body.reduce((a, b) => (a + b) & 0xff, 0); }

/** En EMIT-ram. */
export function emitFrame(address: number, segments: EmitSegment[]): number[] {
  const body: number[] = [address & 0xff, 0xa2];
  for (const g of segments) body.push(0xd2, g.x & 0xff, 0xd3, g.y & 0xff, 0xd4, g.font & 0xff, ...(g.raw ?? emitText(g.text)));
  let sum = checksum(body);
  // FF är ramtecknet. Blir summan FF tas ett avslutande mellanslag bort
  // (gissning: vi vet inte hur skylten hanterar det, så vi undviker det).
  if (sum === 0xff) {
    const i = body.lastIndexOf(0x20);
    if (i > 1 && body[i - 1] !== 0xd4) { body.splice(i, 1); sum = checksum(body); }
  }
  return [0xff, ...body, sum, 0xff];
}

/** Två rader med namn och tid, som SSF Timings resultat. En tom rad blir ett mellanslag. */
export function emitRows(address: number, rows: [DisplayRow, DisplayRow], font = EMIT_FONT): number[] {
  const seg: EmitSegment[] = [];
  rows.forEach((r, i) => {
    const y = EMIT_ROW_Y[i]!;
    seg.push({ x: 0, y, font, text: r.left || ' ' });
    if (r.right) seg.push({ x: EMIT_RIGHT_X, y, font, text: r.right });
  });
  return emitFrame(address, seg);
}

/** "Display På" i SSF Timing: tömmer skylten. */
export function emitOn(address: number): number[] {
  return emitFrame(address, [{ x: 0, y: 0, font: 0x70, text: ' ' }, { x: 0, y: EMIT_ROW_Y[1], font: 0x70, text: ' ' }]);
}

/** "Display Av" i SSF Timing. */
export function emitOff(address: number): number[] {
  return emitFrame(address, [{ x: 0, y: 0, font: 0x70, text: ' ' }, { x: EMIT_RIGHT_X, y: 0, font: 0x70, text: '     ' }, { x: 0, y: EMIT_ROW_Y[1], font: 0x70, text: ' ' }]);
}

/** Displaymotionering i SSF Timing: alla lysdioder tända. */
export function emitAllLit(address: number): number[] {
  return emitFrame(address, [{ x: 0, y: 0, font: 0x63, text: '', raw: [0x94] }]);
}

/** "06,07" -> [6, 7] (hex). */
export function parseAddresses(s: string): number[] {
  const out = s.split(/[\s,;]+/).filter(Boolean).map(a => parseInt(a, 16)).filter(n => Number.isInteger(n) && n >= 0 && n < 0x80);
  return out.length ? out : [6];
}

/** Läs tillbaka EMIT-ramar ur bytes (för kopian av skylten och för test). */
export function parseEmit(bytes: ArrayLike<number>): EmitFrame[] {
  const out: EmitFrame[] = [];
  // Dela på FF: allt mellan två FF är en möjlig ram (ett avbrutet stycke hoppas över).
  const chunks: number[][] = [[]];
  for (const x of Array.from(bytes)) { if (x === 0xff) chunks.push([]); else chunks[chunks.length - 1]!.push(x); }
  for (const p of chunks) {
    if (p.length < 3 || p[1] !== 0xa2) continue;
    const body = p.slice(0, -1);
    const segments: EmitSegment[] = [];
    let k = 2;
    let cur: EmitSegment | null = null;
    while (k < body.length) {
      const c = body[k]!;
      if (c === 0xd2 && k + 5 < body.length && body[k + 2] === 0xd3 && body[k + 4] === 0xd4) {
        cur = { x: body[k + 1]!, y: body[k + 3]!, font: body[k + 5]!, text: '', raw: [] };
        segments.push(cur);
        k += 6;
        continue;
      }
      if (cur) { cur.raw!.push(c); cur.text += c >= 0x80 ? '█' : (FROM646[String.fromCharCode(c)] ?? String.fromCharCode(c)); }
      k++;
    }
    out.push({ address: p[0]!, segments, checksumOk: checksum(body) === p[p.length - 1] });
  }
  return out;
}

/**
 * Egen mall: {1} och {2} ersätts med raderna, \r \n \t och \xNN blir
 * styrtecken. Texten kodas som Latin-1 (Å = 0xC5), eller som ren ASCII.
 */
const ASCII: Record<string, string> = { Å: 'A', Ä: 'A', Ö: 'O', å: 'a', ä: 'a', ö: 'o', É: 'E', é: 'e', Ü: 'U', ü: 'u', '–': '-' };
export function templateFrame(template: string, lines: [string, string], ascii = false): number[] {
  const enc = (s: string) => (ascii ? [...s].map(ch => ASCII[ch] ?? (ch.charCodeAt(0) < 128 ? ch : '?')).join('') : s.replace(/–/g, '-'));
  const out: number[] = [];
  const pushText = (s: string) => { for (const ch of enc(s)) { const c = ch.charCodeAt(0); out.push(c < 256 ? c : 0x3f); } };
  const re = /\{([12])\}|\\x([0-9a-fA-F]{2})|\\r|\\n|\\t|\\\\/g;
  let last = 0;
  for (const m of template.matchAll(re)) {
    pushText(template.slice(last, m.index));
    const t = m[0];
    if (m[1]) pushText(lines[Number(m[1]) - 1] ?? '');
    else if (m[2]) out.push(parseInt(m[2], 16));
    else out.push(t === '\\r' ? 13 : t === '\\n' ? 10 : t === '\\t' ? 9 : 92);
    last = m.index! + t.length;
  }
  pushText(template.slice(last));
  return out;
}
