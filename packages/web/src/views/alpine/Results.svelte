<script lang="ts">
  import { DISCIPLINE_NAME, classResults, ssfResultXml, effectiveStatus, run1Order, run2Order, type Ride, forerunnerName, isForerunner, runTimeUs, type ListId, type ResultRow } from '@psl/alpine';
  import type { Connection } from '../../lib/conn.svelte';
  import PrintLogo from '../../components/PrintLogo.svelte';
  import { metaLine, openInfo } from '../../lib/meta';
  import { timeSv } from '@psl/core';
  import { fullName, rideOf } from '../../lib/alpine';

  let { conn }: { conn: Connection } = $props();
  const a = $derived(conn.state?.alpine ?? null);
  let list = $state<ListId>(1);
  /** Föråkarnas lista i stället för resultatet. */
  let fore = $state(false);
  const forerunners = $derived((a?.rides ?? []).filter(r => isForerunner(r.racerId)).sort((x, y) => x.run - y.run || x.racerId.localeCompare(y.racerId, 'sv', { numeric: true })));
  let classId = $state('');
  /** Startlista för åk 1 eller 2 i stället för resultatet (0 = resultat). Före start visas startlistan. */
  let start = $state<0 | 1 | 2>(0);
  let startPicked = false;
  $effect(() => { if (!startPicked && a) { startPicked = true; if (a.run === 0) start = 1; } });
  const canStart2 = $derived(!!a && a.setup.runs === 2 && (a.run >= 2 || (a.run === 1 && !a.queue.some(id => !isForerunner(id)) && !a.course.some(id => !isForerunner(id)))));
  const startGroups = $derived.by(() => {
    if (!a || !start) return [];
    const r1 = new Map<string, Ride>();
    for (const r of a.rides) if (r.run === 1) r1.set(r.racerId, r);
    const order = start === 1 ? run1Order(a.setup) : run2Order(a.setup, r1);
    const byId = new Map(a.setup.racers.map(r => [r.id, r]));
    return a.setup.classes.filter(c => !classId || c.id === classId).map(c => ({
      cls: c, rows: order.map((id, i) => ({ no: i + 1, racer: byId.get(id)! })).filter(x => x.racer?.classId === c.id),
    })).filter(g => g.rows.length);
  });
  const lists = $derived<{ id: ListId; label: string }[]>(!a ? [] : a.setup.runs === 2
    ? [{ id: 1, label: 'Åk 1' }, ...(a.run >= 2 ? [{ id: 2 as const, label: 'Åk 2' }] : []), { id: 'total', label: 'Totalt' }]
    : [{ id: 1, label: 'Resultat' }]);
  const results = $derived(a ? classResults(a.setup, a.rides, list).filter(c => c.rows.length && (!classId || c.cls.id === classId)) : []);
  const title = $derived(a ? a.setup.name || openInfo(conn.library)?.name || '' : '');
  const listName = $derived(a?.setup.runs === 1 ? 'Resultatlista' : list === 'total' ? 'Resultatlista totalt' : `Resultatlista åk ${list}`);
  const showRuns = $derived(list === 'total' && a?.setup.runs === 2);

  /** Officiell när tidtagaren gjort resultatet officiellt efter sista åket. */
  const official = $derived(a?.publications.find(p => p.list === 'total' && p.kind === 'official') ?? null);
  const finished = $derived(!!a && a.run === a.setup.runs && !a.queue.some(id => !isForerunner(id)) && !a.course.some(id => !isForerunner(id)));
  const clock = (ms: number) => new Date(ms).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
  async function makeOfficial() {
    if (!confirm('Göra resultaten officiella? Gör det när juryn är klar. Ändras något efteråt blir resultaten inofficiella igen.')) return;
    try { await conn.send({ t: 'alpinePublish', list: 'total', kind: 'official' }); } catch { /* conn.error */ }
  }

  /** Resultatfil för uppladdning till SSF TA. */
  let ssfNote = $state('');
  function downloadSsf() {
    if (!a) return;
    const f = ssfResultXml(a.setup, a.rides);
    const url = URL.createObjectURL(new Blob([f.xml], { type: 'application/xml' }));
    const el = document.createElement('a');
    el.href = url; el.download = f.fileName; el.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    ssfNote = [`Sparade ${f.fileName}${official ? '' : ' (resultatet är inte officiellt ännu)'}.`, ...f.skipped.map(x => `${x.cls}: ${x.reason}.`)].join(' ');
  }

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
      <button class="btn small" aria-pressed={start === 1} onclick={() => { start = 1; fore = false; }}>Startlista{a.setup.runs === 2 ? ' åk 1' : ''}</button>
      {#if canStart2}<button class="btn small" aria-pressed={start === 2} onclick={() => { start = 2; fore = false; }}>Startlista åk 2</button>{/if}
      {#each lists as l}<button class="btn small" aria-pressed={!fore && !start && list === l.id} onclick={() => { list = l.id; fore = false; start = 0; }}>{l.label}</button>{/each}
      {#if forerunners.length}<button class="btn small" aria-pressed={fore} onclick={() => { fore = true; start = 0; }}>Föråkare</button>{/if}
      {#if a.setup.classes.length > 1}
        <select bind:value={classId} aria-label="Klass"><option value="">Alla klasser</option>{#each a.setup.classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select>
      {/if}
      <button class="btn small" onclick={() => print()}>Skriv ut / spara som PDF</button>
      {#if conn.role === 'operator' && a.run > 0}<button class="btn small" onclick={downloadSsf} title="Resultatfil i SSF TA:s format (som SSF Timing exporterar)">Resultatfil för SSF TA</button>{/if}
    </div>
  </div>
  {#if ssfNote}<p class="note no-print" role="status">{ssfNote}</p>{/if}
  {#if start}
  <h2 class="listname">Startlista{a.setup.runs === 2 ? ` åk ${start}` : ''}</h2>
  {#if !a.setup.racers.some(r => r.bib)}<p class="muted">Startnumren är inte lottade ännu.</p>{/if}
  {#each startGroups as g (g.cls.id)}
    <section class="cls">
      <h3>{g.cls.name}</h3>
      <table>
        <thead><tr><th>Startnr</th><th>Namn</th><th>Klubb</th></tr></thead>
        <tbody>
          {#each g.rows as r (r.racer.id)}<tr><td class="tabular strong">{r.racer.bib || ''}</td><td>{fullName(r.racer)}</td><td>{r.racer.club}</td></tr>{/each}
        </tbody>
      </table>
    </section>
  {/each}
  {#if start === 2}<p class="muted small">Åk 2: {a.setup.run2 === 'reverse' ? 'omvänd startordning inom klassen' : 'samma ordning som åk 1'}{a.setup.dnfRun2 ? ', DNF och DSQ från åk 1 startar sist i klassen' : ''}. DNS i åk 1 startar inte.</p>{/if}
  {:else if fore}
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
  <h2 class="listname">{listName}{official ? ` · officiell ${clock(official.at)}` : a.run === 0 ? '' : ' · inofficiell'}</h2>
  {#if conn.role === 'operator' && finished && !official}
    <p class="no-print"><button class="btn" onclick={makeOfficial}>Gör resultaten officiella</button> <span class="muted small">när juryn är klar</span></p>
  {/if}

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
          <thead><tr><th>Plac</th><th>Startnr</th><th>Namn</th><th>Klubb</th>{#if showRuns}<th class="r">Åk 1</th><th class="r">Åk 2</th>{/if}<th class="r">{showRuns ? 'Totalt' : 'Tid'}</th><th class="r">Diff</th></tr></thead>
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
  {#if !start}<p class="muted small">Åktider trunkeras till hundradelar; totaltiden är summan av de trunkerade åktiderna. Lika tid ger samma placering, högst startnummer först. Klasser utan placering visar inga tider.</p>{/if}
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
