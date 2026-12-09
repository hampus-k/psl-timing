/**
 * Kontroller av en alpin tävlings uppsättning och kanaler. Kastar Error med
 * en text till tidtagaren. AlpineRace anropar dem själv.
 */
import { parseBibSeries } from '@psl/core';
import type { AlpineChannels, AlpineSetup } from './types.js';

/** Tom alpin tävling innan anmälningarna lästs in. */
export function emptyAlpineSetup(name = ''): AlpineSetup {
  return { name, discipline: 'SL', runs: 2, run2: 'reverse', dnfRun2: true, classes: [], racers: [], firstBib: 1, gap: 0 };
}

export function checkAlpineChannels(ch: AlpineChannels): AlpineChannels {
  const ok = (n: number) => Number.isInteger(n) && n >= 0 && n <= 99;
  if (!ok(ch.start) || !ok(ch.finish) || ch.start === 0 || ch.finish === 0) throw new Error('Start och mål måste ha en kanal');
  if (ch.inter.length !== 2 || !ch.inter.every(ok)) throw new Error('Två mellantidskanaler (0 = används inte)');
  const used = [ch.start, ch.finish, ...ch.inter.filter(n => n > 0)];
  if (new Set(used).size !== used.length) throw new Error('Två mätpunkter kan inte ha samma kanal');
  const sec = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 3600;
  const out: AlpineChannels = { start: ch.start, inter: [...ch.inter], finish: ch.finish };
  if (ch.minInterS !== undefined) {
    if (!Array.isArray(ch.minInterS) || ch.minInterS.length !== 2 || !ch.minInterS.every(sec)) throw new Error('Minsta tid till mellantid måste vara 0–3600 s');
    out.minInterS = [...ch.minInterS];
  }
  if (ch.minFinishS !== undefined) {
    if (!sec(ch.minFinishS)) throw new Error('Minsta åktid måste vara 0–3600 s');
    out.minFinishS = ch.minFinishS;
  }
  return out;
}

export function checkAlpineSetup(s: AlpineSetup): AlpineSetup {
  if (!['SL', 'GS', 'SG', 'DH'].includes(s.discipline)) throw new Error('Okänd disciplin');
  if (s.runs !== 1 && s.runs !== 2) throw new Error('Ett eller två åk');
  const classIds = new Set<string>();
  for (const c of s.classes) {
    if (classIds.has(c.id)) throw new Error(`Klassen ${c.name} finns två gånger`);
    if (c.firstBib !== undefined && (!Number.isInteger(c.firstBib) || c.firstBib < 1)) throw new Error(`${c.name}: första startnummer måste vara 1 eller mer`);
    classIds.add(c.id);
  }
  const ids = new Set<string>(), bibs = new Set<number>();
  for (const r of s.racers) {
    if (ids.has(r.id)) throw new Error(`${r.firstName} ${r.lastName} finns två gånger`);
    ids.add(r.id);
    if (!classIds.has(r.classId)) throw new Error(`${r.firstName} ${r.lastName}: okänd klass`);
    if (r.bib) {
      if (bibs.has(r.bib)) throw new Error(`Startnummer ${r.bib} finns två gånger`);
      bibs.add(r.bib);
    }
  }
  if (!Number.isInteger(s.firstBib) || s.firstBib < 1) throw new Error('Första startnummer måste vara 1 eller mer');
  if (!Number.isInteger(s.gap) || s.gap < 0) throw new Error('Luckan mellan klasserna kan inte vara negativ');
  if (s.bibSeries !== undefined) {
    if (typeof s.bibSeries !== 'string') throw new Error('Nummerlappsserierna ska vara text');
    const e = parseBibSeries(s.bibSeries).error;
    if (e) throw new Error(e);
  }
  return s;
}
