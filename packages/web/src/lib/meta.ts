import type { CompetitionInfo, LibraryView } from '@psl/server';

const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];

/** "2026-12-04" → "4 december 2026". */
export function longDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${+m[3]!} ${MONTHS[+m[2]! - 1] ?? ''} ${m[1]}`;
}

/** Den öppna tävlingen i tävlingslistan. */
export function openInfo(lib: LibraryView | null | undefined): CompetitionInfo | null {
  return lib?.list.find(c => c.id === lib.open) ?? null;
}

/** "4 december 2026 · Södra Berget · Sundsvalls Slalomklubb" (tomt om inget är angivet). */
export function metaLine(info: CompetitionInfo | null): string {
  if (!info) return '';
  return [info.date ? longDate(info.date) : '', info.venue ?? '', info.club ?? ''].filter(Boolean).join(' · ');
}
