import type { AlpineSetup } from '@psl/alpine';

/** Sidan som visas (App sätter den), så att en vy med flera flikar vet vilken flik som gäller. */
export const nav = $state({ route: '' });

/**
 * Utkastet i alpint Förbered ligger utanför vyn, så att det finns kvar när man
 * byter flik eller går till en annan sida innan man sparat.
 */
export const alpinePrep = $state<{ draft: AlpineSetup | null; dirty: boolean; compId: string }>({ draft: null, dirty: false, compId: '' });
