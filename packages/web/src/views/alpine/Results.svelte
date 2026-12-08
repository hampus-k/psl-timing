<script lang="ts">
  import { DISCIPLINE_NAME, classResults, effectiveStatus, forerunnerName, isForerunner, runTimeUs, type ListId, type ResultRow } from '@psl/alpine';
  import type { Connection } from '../../lib/conn.svelte';
  import PrintLogo from '../../components/PrintLogo.svelte';
  import { metaLine, openInfo } from '../../lib/meta';
  import { fullName, rideOf, timeSv } from '../../lib/alpine';

  let { conn }: { conn: Connection } = $props();
  const a = $derived(conn.state?.alpine ?? null);
  let list = $state<ListId>(1);
  /** Föråkarnas lista i stället för resultatet. */
  let fore = $state(false);
  const forerunners = $derived((a?.rides ?? []).filter(r => isForerunner(r.racerId)).sort((x, y) => x.run - y.run || x.racerId.localeCompare(y.racerId, 'sv', { numeric: true })));
  let classId = $state('');
  const lists = $derived<{ id: ListId; label: string }[]>(!a ? [] : a.setup.runs === 2
    ? [{ id: 1, label: 'Åk 1' }, ...(a.run >= 2 ? [{ id: 2 as const, label: 'Åk 2' }] : []), { id: 'total', label: 'Totalt' }]
    : [{ id: 1, label: 'Resultat' }]);
  const results = $derived(a ? classResults(a.setup, a.rides, list).filter(c => c.rows.length && (!classId || c.cls.id === classId)) : []);
  const title = $derived(a ? a.setup.name || openInfo(conn.library)?.name || '' : '');
  const listName = $derived(a?.setup.runs === 1 ? 'Resultatlista' : list === 'total' ? 'Resultatlista totalt' : `Resultatlista åk ${list}`);
  const showRuns = $derived(list === 'total' && a?.setup.runs === 2);

  const t = (us: number | null) => (us === null ? '' : timeSv(us));
  function statusCell(r: ResultRow): string {
    if (r.status === null) return '';
    if (r.status === 'OK') return t(r.timeUs);
    const run = showRuns && r.statusRun ? ` åk ${r.statusRun}` : '';
    return r.status === 'DSQ' && r.dsqReason ? `DSQ${run} (${r.dsqReason})` : `${r.status}${run}`;
  }
  /** Klasser utan placering: bara om åket är klart, inga tider. */
  function unrankedCell(id: string, run: 1 | 2): string {
    const ride = rideOf(a, run, id);
    const st = effectiveStatus(ride);
    if (!ride || st === null) return '';
    return st === 'OK' ? 'Klar' : st;
  }
</script>

{#if !a}
  <p class="pad">{conn.state ? 'Ingen tävling inläst.' : 'Ansluter…'}</p>
{:else}
<main>
  <PrintLogo />
  <div class="head">
    <h1>{title}</h1>
    <p class="compmeta">{[DISCIPLINE_NAME[a.setup.discipline], metaLine(openInfo(conn.library))].filter(Boolean).join(' · ')}</p>
    <div class="tabs no-print">
      {#each lists as l}<button class="btn small" aria-pressed={!fore && list === l.id} onclick={() => { list = l.id; fore = false; }}>{l.label}</button>{/each}
      {#if forerunners.length}<button class="btn small" aria-pressed={fore} onclick={() => (fore = true)}>Föråkare</button>{/if}
      {#if a.setup.classes.length > 1}
        <select bind:value={classId} aria-label="Klass"><option value="">Alla klasser</option>{#each a.setup.classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select>
      {/if}
      <button class="btn small" onclick={() => print()}>Skriv ut / spara som PDF</button>
    </div>
  </div>
  {#if fore}
  <h2 class="listname">Föråkare</h2>
  <table>
    <thead><tr><th>Åk</th><th>Föråkare</th><th>Status</th><th class="r">Tid</th></tr></thead>
    <tbody>
      {#each forerunners as f (f.run + f.racerId)}
        {@const st = effectiveStatus(f)}
        <tr><td>{f.run}</td><td>{forerunnerName(f.racerId)}</td>
          <td>{f.place === 'start' ? 'I startkön' : f.place === 'course' ? 'I banan' : st === 'OK' ? 'I mål' : st}</td>
          <td class="r tabular strong">{st === 'OK' && runTimeUs(f) !== null ? timeSv(runTimeUs(f)!) : ''}</td></tr>
      {/each}
    </tbody>
  </table>
  {:else}
  <h2 class="listname">{listName}{a.run === 0 ? '' : ' · inofficiell'}</h2>

  {#if a.run === 0}
    <p class="muted">Tävlingen har inte startat.</p>
  {/if}
  {#each results as c (c.cls.id)}
    <section class="cls">
      <h3>{c.cls.name}{#if c.cls.resultMode === 'unranked'} <span class="muted small tag">utan placering</span>{/if}</h3>
      <table>
        {#if c.cls.resultMode === 'unranked'}
          <thead><tr><th>Startnr</th><th>Namn</th><th>Klubb</th>{#if a.setup.runs === 2}<th>Åk 1</th><th>Åk 2</th>{:else}<th></th>{/if}</tr></thead>
          <tbody>
            {#each c.rows as r (r.racer.id)}
              <tr><td class="tabular">{r.racer.bib}</td><td>{fullName(r.racer)}</td><td>{r.racer.club}</td>
                <td>{unrankedCell(r.racer.id, 1)}</td>{#if a.setup.runs === 2}<td>{unrankedCell(r.racer.id, 2)}</td>{/if}</tr>
            {/each}
          </tbody>
        {:else}
          <thead><tr><th>Plac</th><th>Startnr</th><th>Namn</th><th>Klubb</th>{#if showRuns}<th class="r">Åk 1</th><th class="r">Åk 2</th>{/if}<th class="r">{showRuns ? 'Totalt' : 'Tid'}</th><th class="r">Efter</th></tr></thead>
          <tbody>
            {#each c.rows as r (r.racer.id)}
              <tr class:out={r.status !== null && r.status !== 'OK'}>
                <td class="tabular">{r.rank ?? ''}</td><td class="tabular">{r.racer.bib}</td><td>{fullName(r.racer)}</td><td>{r.racer.club}</td>
                {#if showRuns}<td class="r tabular">{t(r.run1Us)}</td><td class="r tabular">{t(r.run2Us)}</td>{/if}
                <td class="r tabular strong">{statusCell(r)}</td>
                <td class="r tabular">{r.behindUs ? `+${timeSv(r.behindUs)}` : ''}</td>
              </tr>
            {/each}
          </tbody>
        {/if}
      </table>
    </section>
  {/each}
  {/if}
  <p class="muted small">Åktider trunkeras till hundradelar; totaltiden är summan av de trunkerade åktiderna. Lika tid ger samma placering, högst startnummer först. Klasser utan placering visar inga tider.</p>
</main>
{/if}

<style>
  .pad { padding: 24px; }
  main { padding: 24px; max-width: 1200px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
  .head { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px; align-items: center; }
  .compmeta { margin: 0; flex-basis: 100%; order: 1; color: var(--ink-2); font-weight: 600; }
  h1 { font-size: 26px; }
  .listname { font-size: 20px; }
  h3 { font-size: 18px; margin: 4px 0; }
  .tabs { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .tabs .btn[aria-pressed='true'] { background: var(--ink); color: #fff; }
  .tabs select { min-height: 36px; }
  .r { text-align: right; }
  .strong { font-weight: 700; }
  .out td { color: var(--muted); }
  .small { font-size: 14px; }
  .tag { margin-left: 8px; font-weight: 400; }
  .cls { break-inside: avoid-page; }
  @media print {
    :global(header), .no-print { display: none !important; }
    main { padding: 0; }
    th, td { padding: 3px 6px; font-size: 12px; }
  }
</style>
