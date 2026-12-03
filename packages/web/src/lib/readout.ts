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
import { outcome } from './outcome';

export interface Readout { label: string; big: string; sub: string; rolling: boolean }

export function readout(s: Snapshot | null, clockNowUs: number | null, penaltyUs: number): Readout {
  const c = s?.current;
  if (!c) return { label: 'Inget åk', big: '—', sub: 'Läs in en startlista för att börja.', rolling: false };
  const v = c.view;
  const runNo = c.slot.runIndex + 1;
  if (v.phase === 'idle') return { label: 'Inte redo', big: '—', sub: 'Kontrollera att rätt par står i rätt bana och tryck Tidtagning redo.', rolling: false };
  if (v.phase === 'armed') {
    if (c.startUs !== null && clockNowUs !== null) {
      return { label: 'Åktid sedan start', big: formatSeconds(Math.max(0, clockNowUs - c.startUs), 2), sub: 'Väntar på första målgång.', rolling: true };
    }
    return { label: 'Redo, väntar på målgång', big: '0.00', sub: 'Rullande tid startar vid första målgången och visar hur långt efter tvåan ligger.', rolling: false };
  }
  const rOk = v.red.status === 'OK', bOk = v.blue.status === 'OK';
  if (v.phase === 'one-finished') {
    if (v.referenceUs !== null) {
      const first = v.red.finishUs !== undefined ? 'Röd' : 'Blå';
      const wait = first === 'Röd' ? 'blå' : 'röd';
      const big = clockNowUs === null ? '+—' : `+${formatSeconds(Math.max(0, clockNowUs - v.referenceUs), 2)}`;
      return { label: 'Rullande tid sedan första målgång', big, sub: `${first} bana i mål. Väntar på ${wait} bana.`, rolling: clockNowUs !== null };
    }
    return { label: 'Status satt', big: '—', sub: 'Väntar på andra banan.', rolling: false };
  }
  const o = outcome(s);
  const laneSv = (l: 'red' | 'blue') => (l === 'red' ? 'Röd' : 'Blå');
  const heat = runNo === 2 && o.heatWinner ? ` ${laneSv(o.heatWinner)} bana vinner heatet (${o.heatReason.replace(/ \(618[^)]*\)/, '').toLowerCase()}).` : '';
  if (v.diffUs !== null) {
    const capped = runNo === 1 && v.diffUs > penaltyUs ? ` Begränsas till tidspåslaget ${formatSeconds(penaltyUs, 2).replace('.', ',')} s i åk 1.` : '';
    const reord = v.reordered ? ' Målgångarna kom i omvänd ordning från klockan; ordningen följer stämplarna.' : '';
    return { label: 'Differens, exakt från klockan', big: `+${formatSeconds(v.diffUs, 3)}`, sub: `${v.first === 'red' ? 'Röd' : 'Blå'} bana vann åket.${heat}${capped}${reord} Kontrollera och bekräfta.`, rolling: false };
  }
  const big = !rOk && !bOk ? 'Båda' : !rOk ? `Röd ${v.red.status}` : `Blå ${v.blue.status}`;
  const sub = runNo === 1 ? `I åk 1 ger fel eller fall tidspåslaget ${formatSeconds(penaltyUs, 2).replace('.', ',')} s (618.24, 618.28).` : 'I åk 2 förlorar den som gör fel heatet (618.24).';
  return { label: 'Åket avgjort på status', big, sub: sub + heat, rolling: false };
}
