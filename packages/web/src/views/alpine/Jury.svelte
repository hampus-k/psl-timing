<script lang="ts">
  import { effectiveStatus, runTimeUs, type RunNo } from '@psl/alpine';
  import type { Connection } from '../../lib/conn.svelte';
  import { timeSv } from '@psl/core';
  import { fullName, rideOf } from '../../lib/alpine';

  let { conn }: { conn: Connection } = $props();
  const a = $derived(conn.state?.alpine ?? null);
  let run = $state<RunNo>(1);
  $effect(() => { if (a && a.run === 2 && run === 1 && !picked) run = 2; });
  let picked = false;
  let classId = $state('');
  let filter = $state('');
  let onlyDsq = $state(false);
  /** Port eller orsak per åkare, innan DSQ sätts. */
  let reasons = $state<Record<string, string>>({});

  const classIdx = $derived(new Map((a?.setup.classes ?? []).map((c, i) => [c.id, i])));
  const rows = $derived.by(() => {
    if (!a) return [];
    return a.setup.racers
      .filter(r => !r.struck && (!classId || r.classId === classId))
      .filter(r => !filter || `${r.bib} ${fullName(r)} ${r.club}`.toLowerCase().includes(filter.toLowerCase()))
      .map(r => ({ r, ride: rideOf(a, run, r.id) }))
      .filter(x => x.ride && (!onlyDsq || x.ride.dsqReason !== undefined))
      .sort((x, y) => (classIdx.get(x.r.classId) ?? 99) - (classIdx.get(y.r.classId) ?? 99) || x.r.bib - y.r.bib);
  });
  const dsqCount = $derived((a?.rides ?? []).filter(r => r.run === run && r.dsqReason !== undefined).length);

  async function dsq(id: string) {
    const reason = (reasons[id] ?? '').trim();
    if (!reason) { conn.error = 'Ange port eller orsak först'; return; }
    try { await conn.send({ t: 'alpineAct', act: { a: 'dsq', racerId: id, run, reason } }); reasons[id] = ''; } catch { /* conn.error */ }
  }
  async function undo(id: string) {
    try { await conn.send({ t: 'alpineAct', act: { a: 'clear', racerId: id, run } }); } catch { /* conn.error */ }
  }
  function rideText(ride: NonNullable<ReturnType<typeof rideOf>>): string {
    if (ride.place === 'start') return 'Inte startat';
    if (ride.place === 'course') return 'I banan';
    const st = effectiveStatus(ride);
    if (st === 'OK' || st === 'DSQ') return runTimeUs(ride) !== null ? timeSv(runTimeUs(ride)!) : 'I mål';
    return st ?? '';
  }
</script>

<main>
  <h1>Diskning</h1>
  {#if !a || a.run === 0}
    <p class="muted">Diskningar bokförs när åk 1 har startat.</p>
  {:else}
    <p class="muted">Bokför juryns diskvalificeringar efter varje åk. Ange port eller orsak och tryck DSQ. Det syns direkt i resultatlistan.</p>
    <div class="bar">
      <button class="btn small" aria-pressed={run === 1} onclick={() => { run = 1; picked = true; }}>Åk 1</button>
      {#if a.setup.runs === 2}<button class="btn small" aria-pressed={run === 2} disabled={a.run < 2} onclick={() => { run = 2; picked = true; }}>Åk 2</button>{/if}
      {#if a.setup.classes.length > 1}
        <select bind:value={classId} aria-label="Klass"><option value="">Alla klasser</option>{#each a.setup.classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select>
      {/if}
      <input placeholder="Sök nummer, namn, klubb" bind:value={filter} />
      <label class="check"><input type="checkbox" bind:checked={onlyDsq} /> Bara diskade ({dsqCount})</label>
    </div>
    {#if conn.error}<p class="note" role="alert">{conn.error}</p>{/if}
    <table>
      <thead><tr><th>Startnr</th><th>Namn</th><th>Klubb</th><th>Klass</th><th>Åk {run}</th><th>Diskning</th></tr></thead>
      <tbody>
        {#each rows as x (x.r.id)}
          {@const d = x.ride!.dsqReason !== undefined}
          <tr class:dsq={d}>
            <td class="tabular strong">{x.r.bib}</td><td>{fullName(x.r)}</td><td>{x.r.club}</td>
            <td>{a.setup.classes.find(c => c.id === x.r.classId)?.name}</td>
            <td class="tabular">{rideText(x.ride!)}</td>
            <td class="acts">
              {#if d}
                <strong class="red">DSQ {x.ride!.dsqReason}</strong> <button class="btn small" onclick={() => undo(x.r.id)}>Ångra</button>
              {:else if x.ride!.place !== 'start'}
                <input class="reason" placeholder="Port / orsak" bind:value={reasons[x.r.id]} onkeydown={e => { if (e.key === 'Enter') dsq(x.r.id); }} />
                <button class="btn small red" onclick={() => dsq(x.r.id)}>DSQ</button>
              {/if}
            </td>
          </tr>
        {:else}
          <tr><td colspan="6" class="muted">Inga åkare.</td></tr>
        {/each}
      </tbody>
    </table>
  {/if}
</main>

<style>
  main { padding: 24px; max-width: 1200px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
  h1 { font-size: 26px; }
  .bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .bar .btn[aria-pressed='true'] { background: var(--ink); color: #fff; }
  .bar select, .bar input:not([type]) { min-height: 36px; }
  .check { flex-direction: row; align-items: center; gap: 6px; font-weight: 400; }
  .check input { min-height: 0; }
  .strong { font-weight: 700; }
  .acts { white-space: nowrap; }
  .reason { width: 140px; min-height: 36px; }
  .red { color: var(--red-ink); }
  tr.dsq td { background: #fdecef; }
</style>
