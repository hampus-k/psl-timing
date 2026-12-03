<script lang="ts">
  import type { Connection } from '../lib/conn.svelte';
  let { conn }: { conn: Connection } = $props();
</script>

<!-- Det som visas på skylten (2 × 24 tecken) just nu. -->
{#if conn.display}
  <div class="emit" aria-label="Skylten visar">
    <div>{conn.display.lines[0]}</div>
    <div>{conn.display.lines[1]}</div>
  </div>
  {#if conn.display.test}<div class="muted small">Testtext i 15 s</div>{/if}
{/if}

<style>
  .emit { background: #111; color: #ffb000; font-family: ui-monospace, 'Consolas', monospace; font-size: 15px; letter-spacing: 1px;
    padding: 8px 10px; border-radius: 6px; white-space: pre; width: max-content; max-width: 100%; overflow: hidden; }
  .emit div { margin: 0; line-height: 1.35; min-height: 0; }
  .small { font-size: 12px; }
</style>
