<script lang="ts">
  import ChannelSettings from '../components/ChannelSettings.svelte';
  import ClockSettings from '../components/ClockSettings.svelte';
  import StationSettings from '../components/StationSettings.svelte';
  import type { Connection } from '../lib/conn.svelte';

  /* Klocka: datorns utrustning, gäller alla tävlingar. Skylten har en egen sida (Skylt). */
  let { conn }: { conn: Connection } = $props();
</script>

<main>
  <h1>Klocka</h1>
  {#if conn.cloud}
    <p class="muted">Klocka och skylt sitter på tidtagardatorn. Inställningarna sparas där och gäller alla tävlingar.</p>
    <StationSettings {conn} />
  {:else}
    <p class="muted">Inställningarna hör till den här datorn och gäller alla tävlingar.</p>
  {/if}
  <ClockSettings {conn} />
  <ChannelSettings {conn} />
  <p class="muted">Skylten ställs in under <a href="#/skylt">Skylt</a>.</p>
</main>

<style>
  main { max-width: 1100px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; gap: 20px; }
  h1 { font-size: 28px; }
</style>
