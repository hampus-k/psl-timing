/**
 * Texten i den stora tidsdisplayen (tidtagning och speaker).
 *
 * - Ej redo: streck.
 * - Redo, start registrerad: rullande åktid från startimpulsen.
 * - En i mål: rullande tid sedan första målgången ("dödräkning") i hundradelar.
 * - Båda i mål: exakt differens från klockan i tusendelar.
 * Den rullande tiden räknas lokalt från klockans stämpel, så den hoppar inte
 * när ett paket kommer sent. Sista ordet har alltid klockans stämplar.
 */
import type { Snapshot } from '@psl/server';
import { formatSeconds } from '@psl/core';
import { carryOver, emptyLane, outcome } from './outcome';

export interface Readout { label: string; big: string; sub: string; rolling: boolean }

export function readout(s: Snapshot | null, clockNowUs: number | null, penaltyUs: number): Readout {
  const c = s?.current;
  if (!c) return { label: 'Inget åk', big: '—', sub: 'Läs in en startlista för att börja.', rolling: false };
  const v = c.view;
  const runNo = c.slot.runIndex + 1;
  const cv = carryOver(s);
  const carryNote = cv && (cv.red > 0 || cv.blue > 0)
    ? ` ${cv.red > 0 ? 'Röd' : 'Blå'} bana har påslag +${formatSeconds(Math.max(cv.red, cv.blue), 3).replace('.', ',')} s från åk 1 och måste vinna åket med mer än det.`
    : '';
  const empty = emptyLane(s);
  if (empty) {
    const lane = empty === 'red' ? 'blue' : 'red';
    const sv = lane === 'red' ? 'Röd' : 'Blå';
    if (v.phase === 'idle') return { label: 'Ensamåk, inte redo', big: '—', sub: `${sv} bana åker ensam i åk 1. Åk 2 utgår. Tryck Tidtagning redo.`, rolling: false };
    if (v.phase === 'armed') {
      if (c.startUs !== null && clockNowUs !== null) return { label: 'Åktid sedan start', big: formatSeconds(Math.max(0, clockNowUs - c.startUs), 2), sub: 'Ensamåk. Väntar på målgång.', rolling: true };
      return { label: 'Ensamåk, redo', big: '0.00', sub: `${sv} bana åker ensam. Väntar på målgång.`, rolling: false };
    }
    const r = v[lane];
    return { label: 'Ensamåk klart', big: r.status === 'OK' ? 'I mål' : r.status, sub: 'Åkaren går vidare utan åk 2 (618.10). Kontrollera och bekräfta.', rolling: false };
  }
  if (v.phase === 'idle') return { label: 'Inte redo', big: '—', sub: `Kontrollera att rätt par står i rätt bana och tryck Tidtagning redo.${carryNote}`, rolling: false };
  if (v.phase === 'armed') {
    if (c.startUs !== null && clockNowUs !== null) {
      return { label: 'Åktid sedan start', big: formatSeconds(Math.max(0, clockNowUs - c.startUs), 2), sub: `Väntar på första målgång.${carryNote}`, rolling: true };
    }
    return { label: 'Redo, väntar på målgång', big: '0.00', sub: `Rullande tid startar vid första målgången och visar hur långt efter tvåan ligger.${carryNote}`, rolling: false };
  }
  const rOk = v.red.status === 'OK', bOk = v.blue.status === 'OK';
  if (v.phase === 'one-finished') {
    if (v.referenceUs !== null) {
      const first = v.red.finishUs !== undefined ? 'Röd' : 'Blå';
      const wait = first === 'Röd' ? 'blå' : 'röd';
      const big = clockNowUs === null ? '+—' : `+${formatSeconds(Math.max(0, clockNowUs - v.referenceUs), 2)}`;
      return { label: 'Rullande tid sedan första målgång', big, sub: `${first} bana i mål. Väntar på ${wait} bana.${carryNote}`, rolling: clockNowUs !== null };
    }
    return { label: 'Status satt', big: '—', sub: 'Väntar på andra banan.', rolling: false };
  }
  const o = outcome(s);
  const laneSv = (l: 'red' | 'blue') => (l === 'red' ? 'Röd' : 'Blå');
  const tot = runNo === 2 && o.totals ? ` Sammanlagt med påslag: röd +${formatSeconds(o.totals.red, 3)}, blå +${formatSeconds(o.totals.blue, 3)}.` : '';
  const heat = runNo === 2 && o.heatWinner ? ` ${laneSv(o.heatWinner)} bana vinner heatet (${o.heatReason.replace(/ \(618[^)]*\)/, '').toLowerCase()}).${tot}` : '';
  if (v.diffUs !== null) {
    const capped = runNo === 1 && v.diffUs > penaltyUs ? ` Begränsas till tidspåslaget ${formatSeconds(penaltyUs, 2).replace('.', ',')} s i åk 1.` : '';
    const reord = v.reordered ? ' Målgångarna kom i omvänd ordning från klockan; ordningen följer stämplarna.' : '';
    return { label: 'Differens, exakt från klockan', big: `+${formatSeconds(v.diffUs, 3)}`, sub: `${v.first === 'red' ? 'Röd' : 'Blå'} bana vann åket.${heat}${capped}${reord} Kontrollera och bekräfta.`, rolling: false };
  }
  const big = !rOk && !bOk ? 'Båda' : !rOk ? `Röd ${v.red.status}` : `Blå ${v.blue.status}`;
  const sub = runNo === 1 ? `I åk 1 ger fel eller fall tidspåslaget ${formatSeconds(penaltyUs, 2).replace('.', ',')} s (618.24, 618.28).` : 'I åk 2 förlorar den som gör fel heatet (618.24).';
  return { label: 'Åket avgjort på status', big, sub: sub + heat, rolling: false };
}
