<script lang="ts">
  import type { TaClass, TaPerson } from '@psl/core';

  /**
   * Alla uppgifter om en åkare, även de från SSF TA som inte syns i listorna
   * (Hampus 2026-12-09). Visas när man klickar på en åkare i tävlingsadministrationen.
   */
  let { racer, className = '', cls, extra = [] }: {
    racer: { firstName: string; lastName: string; club: string; bib?: number; personId?: string; born?: string; ta?: TaPerson | undefined };
    className?: string;
    cls?: TaClass | undefined;
    /** Övriga rader från vyn, t.ex. resultat i SL-filen. */
    extra?: [string, string][];
  } = $props();

  const SEX: Record<string, string> = { L: 'Dam (L)', M: 'Herr (M)', D: 'Dam', H: 'Herr' };
  const sex = (s?: string) => (s ? SEX[s] ?? s : '');
  const withId = (name?: string, id?: string) => [name, id ? `id ${id}` : ''].filter(Boolean).join(', ');
  const ages = (c?: TaClass) => (c?.fromAge || c?.toAge ? `${c?.fromAge ?? ''}–${c?.toAge ?? ''} år` : '');

  const rows = $derived(([
    ['Namn', `${racer.firstName} ${racer.lastName}`.trim()],
    ['Startnummer', racer.bib ? String(racer.bib) : ''],
    ['Klubb', withId(racer.club, racer.ta?.organizationId)],
    ['Klass', className],
    ['IdrottsID', racer.personId ?? ''],
    ['Födelsedatum', racer.born ?? ''],
    ['Kön', sex(racer.ta?.sex)],
    ['Nation', racer.ta?.nation ?? ''],
    ['Distrikt', withId(racer.ta?.district, racer.ta?.districtId)],
    ['FIS-kod', racer.ta?.fisCode ?? ''],
    ['Namn hos FIS', [racer.ta?.fisFirstname, racer.ta?.fisLastname].filter(Boolean).join(' ')],
    ['Anmäld i TA', racer.ta?.createDate ?? ''],
    ['Ändrad i TA', racer.ta?.modifyDate && racer.ta.modifyDate !== racer.ta.createDate ? racer.ta.modifyDate : ''],
    ...extra,
    ['Klass i TA', withId(cls?.discipline ? `${className}, ${cls.discipline}` : '', cls?.classId)],
    ['Klassens ålder och kön', [ages(cls), sex(cls?.sex)].filter(Boolean).join(', ')],
    ['Kategori', cls?.raceCategory ?? ''],
    ['Anmälan i TA (Entry)', cls?.entryId ? `id ${cls.entryId}` : ''],
  ] as [string, string][]).filter(([, v]) => v));
  const fromTa = $derived(!!(racer.personId || racer.ta || cls));
</script>

<div class="info">
  <dl>
    {#each rows as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}
  </dl>
  {#if !fromTa}<p class="muted small">Inga uppgifter från SSF TA. Åkaren kom inte från en anmälningsfil i XML eller lades in för hand.</p>{/if}
</div>

<style>
  .info { padding: 10px 14px; background: var(--bg-2); border-radius: 10px; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; }
  dt { color: var(--muted); }
  dd { margin: 0; }
</style>
