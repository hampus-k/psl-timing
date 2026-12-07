<script lang="ts">
  import ChannelSettings from '../components/ChannelSettings.svelte';
  import ClockSettings from '../components/ClockSettings.svelte';
  import DisplaySettings from '../components/DisplaySettings.svelte';
  import StationSettings from '../components/StationSettings.svelte';
  import type { Connection } from '../lib/conn.svelte';

  /* Klocka och skylt: datorns utrustning, gäller alla tävlingar. */
  let { conn }: { conn: Connection } = $props();
</script>

<main>
  <h1>Klocka och skylt</h1>
  {#if conn.cloud}
    <p class="muted">Klocka och skylt sitter på tidtagardatorn. Inställningarna sparas där och gäller alla tävlingar.</p>
    <StationSettings {conn} />
  {:else}
    <p class="muted">Inställningarna hör till den här datorn och gäller alla tävlingar.</p>
  {/if}
  <ClockSettings {conn} />
  <ChannelSettings {conn} />
  <DisplaySettings {conn} />
</main>

<style>
  main { max-width: 1100px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; gap: 20px; }
  h1 { font-size: 28px; }
</style>
