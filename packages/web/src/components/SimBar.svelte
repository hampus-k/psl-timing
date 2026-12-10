<script lang="ts">
  // Manuell klocksimulering (Hampus 2026-12-10): med klockan "Ingen – manuell simulering"
  // ger tangenterna 1–4 en impuls på kanal 1–4, precis som om klockan skickat den.
  import type { Connection } from '../lib/conn.svelte';

  let { conn, labels }: { conn: Connection; labels: Record<number, string> } = $props();
  let last = $state('');

  async function fire(ch: number) {
    try {
      await conn.simImpulse(ch);
      last = `Kanal ${ch}${labels[ch] ? ` (${labels[ch]})` : ''} ${new Date().toLocaleTimeString('sv-SE')}`;
    } catch { /* conn.error */ }
  }

  function onKey(e: KeyboardEvent) {
    if (!conn.simulating || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
    const ch = /^Digit([1-4])$|^Numpad([1-4])$/.exec(e.code);
    if (!ch) return;
    e.preventDefault();
    void fire(Number(ch[1] ?? ch[2]));
  }
</script>

<svelte:window onkeydown={onKey} />

{#if conn.simulating}
  <div class="sim" role="status">
    <strong>KLOCKSIMULERING</strong>
    <span>Ingen klocka. Tangent 1–4 ger en impuls på kanal 1–4.</span>
    <span class="keys">
      {#each [1, 2, 3, 4] as ch}
        <button class="btn small" onclick={() => fire(ch)} title="Tangent {ch}"><kbd>{ch}</kbd> {labels[ch] ?? `Kanal ${ch}`}</button>
      {/each}
    </span>
    {#if last}<span class="last">Senast: {last}</span>{/if}
  </div>
{/if}

<style>
  .sim { display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: center; background: #0f766e; color: #fff; border-radius: 12px; padding: 10px 16px; }
  .sim strong { letter-spacing: .04em; font-size: 18px; }
  .keys { display: flex; gap: 6px; flex-wrap: wrap; }
  .keys .btn { background: #fff; color: #0f766e; border-color: #fff; }
  kbd { font-family: inherit; font-weight: 700; border: 1px solid currentColor; border-radius: 4px; padding: 0 5px; margin-right: 2px; }
  .last { font-size: 14px; opacity: .9; margin-left: auto; }
</style>
