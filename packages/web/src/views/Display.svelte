<script lang="ts">
  import DisplayControl from '../components/DisplayControl.svelte';
  import DisplayLayoutSettings from '../components/DisplayLayoutSettings.svelte';
  import DisplaySettings from '../components/DisplaySettings.svelte';
  import type { Connection } from '../lib/conn.svelte';

  /* Skylt (Hampus 2026-12-10): vad skylten visar nu, hur det visas, motionering och anslutning. */
  let { conn }: { conn: Connection } = $props();
</script>

<main>
  <h1>Skylt</h1>
  {#if conn.displayConfig === null}
    <p class="muted">{conn.cloud ? 'Tidtagarstationen är inte ansluten. Skylten styrs när den är ansluten.' : 'Servern styr inte skylten.'}</p>
  {:else}
    {#if !conn.displayConfig.enabled}<p class="note">Skylten är inte påslagen. Kopian nedan visar vad den skulle visa. Slå på den under Anslutning och test.</p>{/if}
    <section class="card">
      <h2>Visa nu</h2>
      <p class="muted">Tävling följer tävlingen (PSL: heatet och resultatet; alpint: raderna som valts nedan). Resultat bläddrar resultaten. Valet går också att göra i tidtagningen.</p>
      <DisplayControl {conn} />
    </section>
    <DisplayLayoutSettings {conn} />
  {/if}
  <DisplaySettings {conn} />
</main>

<style>
  main { max-width: 1100px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; gap: 20px; }
  h1 { font-size: 28px; }
  h2 { font-size: 20px; margin-bottom: 6px; }
</style>
