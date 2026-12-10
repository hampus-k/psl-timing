<script lang="ts">
  // Liten kopia av skylten i tidtagningen, så att tidtagaren ser vad som visas (Hampus 2026-12-10).
  import type { Connection } from '../lib/conn.svelte';
  import { prefs } from '../lib/prefs.svelte';
  import DisplayPreview from './DisplayPreview.svelte';

  let { conn }: { conn: Connection } = $props();
  const modeName: Record<string, string> = { tavling: 'Tävling', resultat: 'Resultat', klocka: 'Klocka', text: 'Egen text', slackt: 'Släckt' };
</script>

{#if prefs.displayInTiming}
  <div class="mini">
    <div class="head">
      <a href="#/skylt" title="Skylt">Skylten · {conn.display?.motionUntilMs ? 'Motionering' : modeName[conn.displayMode?.mode ?? ''] ?? ''}{conn.displayConfig?.enabled ? '' : ' · ingen skylt ansluten'}</a>
      <button class="x" title="Dölj skylten i tidtagningen (slå på igen under Skylt)" aria-label="Dölj skylten i tidtagningen" onclick={() => prefs.setDisplayInTiming(false)}>✕</button>
    </div>
    <DisplayPreview {conn} small />
  </div>
{/if}

<style>
  .mini { display: flex; flex-direction: column; gap: 2px; width: 240px; }
  .head { display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
  .head a { color: var(--muted); text-decoration: none; }
  .head a:hover { text-decoration: underline; }
  .x { all: unset; cursor: pointer; color: var(--muted); padding: 0 6px; border-radius: 6px; }
  .x:hover { background: rgb(0 0 0 / .06); }
  .x:focus-visible { outline: 2px solid var(--ink); }
</style>
