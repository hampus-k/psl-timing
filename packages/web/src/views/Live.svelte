<script lang="ts">
  import type { Heat } from '@psl/psl';
  import { formatSeconds } from '@psl/core';
  import { decideHeat, roundCount, roundName, scoreRun, seedOf } from '@psl/psl';
  import type { Connection } from '../lib/conn.svelte';
  import { racerName, secSv } from '../lib/format';
  import { slotLabel, racerById, progress } from '../lib/classes';
  import PrintLogo from '../components/PrintLogo.svelte';
  import { metaLine, openInfo } from '../lib/meta';

  let { conn }: { conn: Connection } = $props();
  const s = $derived(conn.state);
  let classId = $state('');
  const cls = $derived(s?.classes.find(c => c.id === classId) ?? s?.classes[0] ?? null);
  const b = $derived(cls?.bracket ?? null);
  $effect(() => { if (!s?.classes.some(c => c.id === classId) && s?.classes[0]) classId = s.classes[0].id; });
  let tab = $state<'stege' | 'resultat' | 'schema'>('stege');
  /** Heatnummer i körordning för vald klass. */
  const heatNo = $derived.by(() => {
    const m = new Map<string, string>();
    for (const r of s?.schedule ?? []) {
      if (r.classId !== cls?.id) continue;
      m.set(r.heatId, m.has(r.heatId) ? `${m.get(r.heatId)} och ${r.heatNo}` : String(r.heatNo));
    }
    return m;
  });
  const runs = $derived((s?.schedule ?? []).map(r => {
    const bb = s?.classes.find(c => c.id === r.classId)?.bracket;
    const h = bb?.heats.find(x => x.id === r.heatId);
    return { ...r, label: slotLabel(s, r), done: !!h?.runs[r.runIndex], top: racerById(s, h?.top), bottom: racerById(s, h?.bottom), solo: !!h?.solo };
  }));

  const rounds = $derived.by(() => {
    if (!b) return [];
    const n = roundCount(b.size);
    return Array.from({ length: n }, (_, rd) => ({
      name: roundName(b.size, rd),
      heats: b.heats.filter(h => h.round === rd && !h.bronze).sort((x, y) => x.index - y.index),
    }));
  });
  const bronze = $derived(b?.heats.find(h => h.bronze) ?? null);

  /* Animering när ett resultat bekräftas: kortet vars åk eller vinnare ändrats pulserar,
     och en åkare som just gått vidare glider in i nästa omgångs kort. Ca 1,6 s. */
  const FLASH_MS = 1600;
  let flashHeats = $state(new Set<string>());
  let flashSlots = $state(new Set<string>());
  let seen = new Map<string, { result: string; top: string | null; bottom: string | null }>();
  let seenClass = '';
  $effect(() => {
    const heats = b?.heats ?? [];
    const id = cls?.id ?? '';
    const next = new Map(heats.map(h => [h.id, { result: `${h.runs.filter(Boolean).length}|${h.winner ?? ''}`, top: h.top, bottom: h.bottom }]));
    const hs: string[] = [], ss: string[] = [];
    if (id === seenClass) {
      for (const [hid, n] of next) {
        const o = seen.get(hid);
        if (!o) continue;
        if (o.result !== n.result) hs.push(hid);
        if (n.top && n.top !== o.top) ss.push(`${hid}:${n.top}`);
        if (n.bottom && n.bottom !== o.bottom) ss.push(`${hid}:${n.bottom}`);
      }
    }
    seen = next; seenClass = id;
    if (!hs.length && !ss.length) return;
    flashHeats = new Set([...flashHeats, ...hs]);
    flashSlots = new Set([...flashSlots, ...ss]);
    setTimeout(() => {
      flashHeats = new Set([...flashHeats].filter(x => !hs.includes(x)));
      flashSlots = new Set([...flashSlots].filter(x => !ss.includes(x)));
    }, FLASH_MS);
  });

  const s3 = (us: number) => formatSeconds(us, 3).replace('.', ',');
  /** "90 Lundquist före 0,239" – vem som vann åket och med hur mycket (i åk 1 högst tidspåslaget). */
  function runText(h: Heat, i: 0 | 1): string {
    const run = h.runs[i];
    if (!run || !b) return '';
    const sc = scoreRun(run, i, b.penaltyUs);
    const name = (id: string) => racerName(b, id, 'short');
    if (sc.losesHeat) return `${name(sc.losesHeat)} ${sc.losesHeat === run.red ? run.redResult.status : run.blueResult.status}, ut`;
    if (sc.bothOutRun2) return 'båda ur, åk 1 gäller';
    if (!sc.winner) return 'lika';
    const loser = sc.winner === run.red ? run.blue : run.red;
    const lres = loser === run.red ? run.redResult : run.blueResult;
    const d = sc.diffUs[loser] ?? 0;
    if (lres.status !== 'OK') return `${name(loser)} ${lres.status}${i === 0 ? `, påslag ${s3(d)}` : ''}`;
    return `${name(sc.winner)} före ${s3(d)}`;
  }
  /** "Totalt: 90 Lundquist vann med 0,297" efter åk 2. */
  function totalText(h: Heat): string {
    if (!b || !h.runs[1] || !h.top || !h.bottom || !h.winner) return '';
    const d = decideHeat(h.top, h.bottom, h.runs, b.penaltyUs, id => seedOf(b, id));
    if (!d.decided) return '';
    const margin = Math.abs((d.totals[h.top] ?? 0) - (d.totals[h.bottom] ?? 0));
    return /sammanlagd/.test(d.reason) ? `${racerName(b, d.winner, 'short')} vann med ${s3(margin)}` : `${racerName(b, d.winner, 'short')} vann (${d.reason.replace(/ \(618[^)]*\)/, '').toLowerCase()})`;
  }
</script>

{#if !b}
  <p class="pad">{s ? 'Ingen tävling inläst.' : 'Ansluter…'}</p>
{:else}
<main>
  <PrintLogo />
  <div class="head">
    <h1>{s?.name}{#if (s?.classes.length ?? 0) > 1 && tab !== 'schema'} · {cls?.name}{/if}</h1>
    {#if metaLine(openInfo(conn.library))}<p class="compmeta">{metaLine(openInfo(conn.library))}</p>{/if}
    <div class="tabs no-print">
      {#if (s?.classes.length ?? 0) > 1}
        <select bind:value={classId} aria-label="Klass">
          {#each s!.classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
        </select>
      {/if}
      <button class="btn small" aria-pressed={tab === 'stege'} onclick={() => (tab = 'stege')}>Stege</button>
      <button class="btn small" aria-pressed={tab === 'resultat'} onclick={() => (tab = 'resultat')}>Resultatlista</button>
      <button class="btn small" aria-pressed={tab === 'schema'} onclick={() => (tab = 'schema')}>Körschema</button>
      <button class="btn small" onclick={() => print()}>Skriv ut / spara som PDF</button>
    </div>
  </div>

  {#if tab === 'stege'}
    <!-- Rutnät: varje heat i första omgången tar två rader, ett heat i omgång r tar 2^(r+1) rader
         och centreras mellan heaten som matar det. Rubrikerna ligger i egen rad, en per kolumn. -->
    <div class="bracket" style:grid-template-columns="repeat({rounds.length + (bronze ? 1 : 0)}, minmax(190px, 220px))">
      {#each rounds as r, rd}
        <h2 class="rhead" style:grid-column={rd + 1}>{r.name}</h2>
        {#each r.heats as h (h.id)}
          {@const span = 2 ** (rd + 1)}
          <div class="cell" style:grid-column={rd + 1} style:grid-row="{2 + h.index * span} / span {span}">
            {@render heatCard(h)}
          </div>
        {/each}
      {/each}
      {#if bronze}
        <h2 class="rhead" style:grid-column={rounds.length + 1}>Lilla finalen</h2>
        <div class="cell" style:grid-column={rounds.length + 1} style:grid-row="2 / span {2 ** rounds.length}">
          {@render heatCard(bronze)}
        </div>
      {/if}
    </div>
    {#snippet heatCard(h: Heat)}
      <div class="heat" class:done={!!h.winner} class:flash={flashHeats.has(h.id)}>
        {#if heatNo.get(h.id)}<div class="no">{heatNo.get(h.id)?.includes(' och ') ? 'Match: heat' : 'Heat'} {heatNo.get(h.id)}</div>{/if}
        {#each [h.top, h.bottom] as id}
          <div class="slot" class:winner={!!id && h.winner === id} class:loser={!!id && h.loser === id} class:arrive={!!id && flashSlots.has(`${h.id}:${id}`)}>
            <span>{id ? racerName(b, id, 'short') : h.walkover || h.solo ? '—' : '…'}</span>
          </div>
        {/each}
        {#if h.solo}<div class="runs">Ensamåk{h.winner ? ', gick vidare' : ', åk 2 utgår'}</div>
        {:else if h.runs[0]}<div class="runs">Åk 1: {runText(h, 0)}{#if h.runs[1]}<br />Åk 2: {runText(h, 1)}<br /><strong>Totalt: {totalText(h)}</strong>{/if}</div>{/if}
        {#if h.walkover && h.winner}<div class="runs">Utan motståndare</div>{/if}
      </div>
    {/snippet}
  {:else if tab === 'schema'}
    {@const pr = progress(s)}
    <p><strong>{pr.done} av {pr.total} heat klara</strong> ({pr.total - pr.done} kvar, {pr.total ? Math.round(100 * pr.done / pr.total) : 0} %). Ett heat är ett åk. Walk over räknas inte, och ett ensamåk är ett heat.</p>
    <table>
      <thead><tr><th>Heat</th><th>Åk</th><th>Klass och omgång</th><th>Röd/blå</th><th></th></tr></thead>
      <tbody>
        {#each runs as r (r.classId + r.heatId + r.runIndex)}
          <tr class:muted={r.done}><td class="tabular">{r.heatNo}</td><td>{r.runIndex + 1}</td><td>{r.label}</td>
            <td>{r.top ? `${r.top.bib} ${r.top.lastName}` : '…'} – {r.bottom ? `${r.bottom.bib} ${r.bottom.lastName}` : r.solo ? 'ensamåk' : '…'}</td><td>{r.done ? 'Kört' : ''}</td></tr>
        {/each}
      </tbody>
    </table>
  {:else}
    <table>
      <thead><tr><th>Plac</th><th>Startnr</th><th>Namn</th><th>Klubb</th><th>Utslagen i</th><th>Differens</th></tr></thead>
      <tbody>
        {#each cls?.ranking ?? [] as r (r.racerId)}
          <tr><td class="tabular">{r.place}</td><td class="tabular">{r.bib}</td><td>{r.name}</td><td>{r.club}</td><td>{r.stage}</td>
            <td class="tabular">{r.totalUs !== null ? secSv(r.totalUs, 3) : ''}</td></tr>
        {:else}
          <tr><td colspan="6" class="muted">Inga placeringar ännu.</td></tr>
        {/each}
      </tbody>
    </table>
    <p class="muted small">Placeringar enligt 618.29: utslagna i samma omgång rangordnas på lägst sammanlagd differens.</p>
  {/if}
</main>
{/if}

<style>
  .compmeta { margin: 0; flex-basis: 100%; order: 1; color: var(--ink-2); font-weight: 600; }
  .pad { padding: 24px; }
  main { padding: 24px; max-width: 1600px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
  .head { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px; align-items: center; }
  h1 { font-size: 26px; }
  .tabs { display: flex; gap: 8px; flex-wrap: wrap; }
  .tabs .btn[aria-pressed='true'] { background: var(--ink); color: #fff; }
  .bracket { display: grid; column-gap: 16px; overflow-x: auto; padding: 0 16px; margin: 0 -16px; grid-auto-rows: auto; align-items: center; }
  .rhead { grid-row: 1; font-size: 15px; color: var(--muted); margin: 0 0 6px; }
  .cell { padding: 5px 0; align-self: center; }
  .heat { border: 1px solid var(--line); border-radius: 8px; overflow: hidden; font-size: 14px; }
  .slot { padding: 6px 10px; border-bottom: 1px solid var(--line-2); }
  .winner { font-weight: 700; background: #ecfdf3; }
  .loser { color: var(--muted); }
  .heat.flash { animation: confirm 1.6s ease-out; }
  .heat.flash .winner { animation: winner 1.6s ease-out; }
  .slot.arrive { animation: arrive 1.2s ease-out; }
  @keyframes confirm {
    0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); transform: scale(1); border-color: var(--line); }
    15% { box-shadow: 0 0 0 6px rgba(16, 185, 129, 0.55); transform: scale(1.03); border-color: #10b981; }
    60% { box-shadow: 0 0 0 10px rgba(16, 185, 129, 0.15); transform: scale(1); border-color: #10b981; }
    100% { box-shadow: 0 0 0 14px rgba(16, 185, 129, 0); transform: scale(1); border-color: var(--line); }
  }
  @keyframes winner { 0%, 50% { background: #a7f3d0; } 100% { background: #ecfdf3; } }
  @keyframes arrive {
    0% { opacity: 0; transform: translateX(-24px); background: #d1fae5; }
    40% { opacity: 1; transform: translateX(0); background: #d1fae5; }
    100% { background: transparent; }
  }
  @media (prefers-reduced-motion: reduce) {
    .heat.flash { animation: winner 1.6s ease-out; }
    .slot.arrive { animation: none; }
  }
  .no { padding: 2px 10px; font-size: 12px; color: var(--muted); background: var(--line-2); }
  .runs { padding: 4px 10px; font-size: 12px; color: var(--muted); }
  .small { font-size: 14px; }
  @media print {
    :global(header), .no-print { display: none !important; }
    main { padding: 0; }
    .bracket { overflow: visible; padding: 0; margin: 0; }
  }
</style>
