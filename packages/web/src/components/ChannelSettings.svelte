<script lang="ts">
  import type { Connection } from '../lib/conn.svelte';

  /*
   * Klockans kanaler. Sparas på datorn (gäller nya tävlingar) och i den öppna
   * tävlingen om den har startat. Start 0 eller tomt = ingen startkanal.
   */
  let { conn }: { conn: Connection } = $props();

  let chStart = $state('0');
  let chRed = $state('1');
  let chBlue = $state('4');
  let saved = $state('');
  let busy = $state(false);

  // Den öppna tävlingens kanaler om den har startat, annars datorns.
  const current = $derived(conn.state?.classes.length ? conn.state.channels : conn.clock?.channels ?? { red: 1, blue: 4 });
  let filled = '';
  $effect(() => {
    if (!conn.clock) return;
    const key = JSON.stringify([conn.state?.competitionId ?? null, current]);
    if (filled === key) return;
    filled = key;
    chStart = String(current.start ?? 0); chRed = String(current.red); chBlue = String(current.blue);
  });

  const num = (s: string) => Number(s.trim() || 0);
  async function save() {
    if (!conn.clock) return;
    busy = true; saved = '';
    const start = num(chStart);
    try {
      await conn.setClock({ ...$state.snapshot(conn.clock), channels: { ...(start ? { start } : {}), red: num(chRed), blue: num(chBlue) } });
      saved = conn.state?.classes.length ? 'Sparat för den här datorn och den öppna tävlingen.' : 'Sparat. Gäller nya tävlingar.';
    } catch { /* conn.error */ } finally { busy = false; }
  }
</script>

<section class="card">
  <h2>Kanaler</h2>
  {#if conn.clock === null}
    {#if conn.cloud}<p class="muted">Tidtagarstationen är inte ansluten. Starta den på tidtagardatorn (se ovan).</p>{:else}
      <p class="muted">Servern styr inte bryggan; kanalerna ställs in i tävlingen.</p>
    {/if}
  {:else}
    <div class="row">
      <label>Startkanal<input bind:value={chStart} inputmode="numeric" size="3" /></label>
      <label>Mål röd bana<input bind:value={chRed} inputmode="numeric" size="3" /></label>
      <label>Mål blå bana<input bind:value={chBlue} inputmode="numeric" size="3" /></label>
      <button class="btn" onclick={save} disabled={busy || !!conn.state?.readonly}>Spara kanaler</button>
      {#if saved}<span class="muted" role="status">{saved}</span>{/if}
    </div>
    <p class="muted">Kanalnumren är de som klockan skickar. Startkanal 0 betyder ingen start; den behövs bara för rullande åktid. Standard: start 0, röd 1, blå 4. Kanalerna gäller nya tävlingar och den öppna tävlingen.</p>
  {/if}
</section>

<style>
  h2 { font-size: 20px; margin-bottom: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 8px 0; }
</style>
