<script lang="ts">
  import type { Connection } from '../lib/conn.svelte';

  /* Molnläge: tidtagarstationen på tidtagardatorn och tävlingens stationsnyckel. */
  let { conn }: { conn: Connection } = $props();
  let key = $state<string | null>(null);
  let msg = $state('');
  let shown = $state(false);

  async function load() {
    try { key = (await conn.api<{ key: string | null }>('/api/station-key')).key; msg = ''; }
    catch (e) { msg = (e as Error).message; }
  }
  $effect(() => { void conn.library?.open; if (conn.role === 'operator') void load(); });

  async function renew() {
    if (!confirm('Skapa en ny nyckel? Stationen kopplas bort och måste startas med den nya nyckeln.')) return;
    try { key = (await conn.api<{ key: string }>('/api/station-key', {})).key; msg = 'Ny nyckel skapad. Den gamla gäller inte längre.'; }
    catch (e) { msg = (e as Error).message; }
  }
  const st = $derived(conn.station);
  const skew = $derived(st?.skewMs !== undefined && Math.abs(st.skewMs) >= 1000 ? `Tidtagardatorns klocka går ${(Math.abs(st.skewMs) / 1000).toFixed(0)} s ${st.skewMs > 0 ? 'före' : 'efter'} (tiderna påverkas inte; de kommer från TBoxen).` : '');
</script>

<section class="card">
  <h2>Tidtagarstation</h2>
  <p class="status">
    <span class="dot" class:ok={st?.connected}></span>
    {#if st?.connected}
      Ansluten{st.host ? `: ${st.host}` : ''}{st.version ? ` (version ${st.version})` : ''}{st.sinceMs ? ` sedan ${new Date(st.sinceMs).toLocaleTimeString('sv-SE')}` : ''}.
      {#if st.pending}<strong>{st.pending} tider väntar på att skickas.</strong>{/if}
    {:else}
      Ingen tidtagarstation är ansluten.
    {/if}
  </p>
  {#if skew}<p class="muted">{skew}</p>{/if}
  {#if !conn.library?.open}
    <p class="note">Öppna eller skapa en tävling först. Nyckeln hör till tävlingen.</p>
  {:else}
    <p class="muted">
      På tidtagardatorn (med klocka och skylt): packa upp AlpinTiming och dubbelklicka på
      <strong>Starta tidtagarstation.cmd</strong>. Ange adressen <code>{location.origin}</code> och nyckeln nedan.
    </p>
    <div class="row">
      <span class="key num">{key ? (shown ? key : key.replace(/[A-Z0-9]/g, '•')) : '…'}</span>
      <button class="btn small" onclick={() => (shown = !shown)}>{shown ? 'Dölj' : 'Visa'}</button>
      <button class="btn small" disabled={!key} onclick={() => key && navigator.clipboard?.writeText(key).then(() => (msg = 'Nyckeln är kopierad.'))}>Kopiera</button>
      <button class="btn small" onclick={renew}>Ny nyckel</button>
    </div>
  {/if}
  {#if msg}<p class="muted" role="status">{msg}</p>{/if}
</section>

<style>
  section { display: flex; flex-direction: column; gap: 10px; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .key { font-size: 22px; letter-spacing: 1px; padding: 4px 10px; background: var(--bg-2); border-radius: 8px; }
  .status { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 0; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #ef4444; display: inline-block; }
  .dot.ok { background: #34d399; }
</style>
