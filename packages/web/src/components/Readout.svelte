<script lang="ts">
  import type { Connection } from '../lib/conn.svelte';
  import { readout } from '../lib/readout';

  let { conn, size = 112 }: { conn: Connection; size?: number } = $props();

  // Uppdatera bara när något rullar; 25 Hz räcker för hundradelar som läses av människor.
  let now = $state<number | null>(null);
  const r = $derived(readout(conn.state, now, conn.state?.penaltyUs ?? 500_000));
  $effect(() => {
    let raf = 0, last = 0;
    const loop = (t: number) => {
      if (t - last > 40 && (r.rolling || now === null)) { now = conn.clockNowUs(); last = t; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  });
</script>

<div class="readout" aria-live="polite">
  <div class="text">
    <div class="label">{r.label}</div>
    <div class="big num" style:font-size="{size}px" aria-live="off">{r.big}</div>
  </div>
  <div class="sub">{r.sub}</div>
</div>

<style>
  .readout { border-radius: 12px; background: var(--ink); color: #fff; padding: 20px 24px; display: flex; flex-wrap: wrap; gap: 12px 32px; align-items: center; justify-content: space-between; }
  .text { min-width: 0; }
  .label { font-size: 15px; color: #c7cfdb; }
  .big { line-height: 1; letter-spacing: -0.02em; white-space: nowrap; }
  .sub { flex: 1 1 260px; min-width: 0; font-size: 17px; color: #e5e9f0; }
</style>
