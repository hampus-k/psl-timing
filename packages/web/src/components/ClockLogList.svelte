<script lang="ts">
  // Klockloggen (Hampus 2026-12-10): varje tid från klockan med allt klockan skickade, en fil per dag.
  import type { ClockLogDay } from '@psl/server';

  let days = $state<ClockLogDay[]>([]);
  let error = $state('');
  let loading = $state(false);

  async function load() {
    loading = true;
    try {
      const r = await fetch('/api/klocklogg', { cache: 'no-store' });
      const b = await r.json() as { days?: ClockLogDay[]; error?: string };
      if (!r.ok) throw new Error(b.error ?? `Fel ${r.status}`);
      days = b.days ?? []; error = '';
    } catch (err) { error = (err as Error).message; } finally { loading = false; }
  }
  $effect(() => { void load(); });

  const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
</script>

<section class="card">
  <div class="head"><h2>Klocklogg</h2><button class="btn small" onclick={load} disabled={loading}>Uppdatera</button></div>
  <p class="muted">Alla tider som kommit från klockan, med allt klockan skickade (kanal, löpnummer, nummerlapp, radiokvalitet, rådata m.m.) och vad appen gjorde med tiden. En fil per dag (CSV för Excel).</p>
  {#if error}<p class="note">{error}</p>
  {:else if !days.length}<p class="muted">Inga tider loggade ännu.</p>
  {:else}
    <ul>
      {#each days as d (d.day)}
        <li><a href="/api/klocklogg/{d.day}.csv" download="klocklogg-{d.day}.csv">Klocklogg {d.day}</a> <span class="muted small">{d.rows} tider · {size(d.bytes)}</span></li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  h2 { font-size: 20px; }
  .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
  ul { list-style: none; padding: 0; margin: 8px 0 0; display: flex; flex-direction: column; gap: 4px; }
  .small { font-size: 14px; }
</style>
