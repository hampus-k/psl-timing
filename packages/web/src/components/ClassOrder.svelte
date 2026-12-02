<script lang="ts">
  import type { ScheduledRun } from '@psl/core';

  interface Item { id: string; name: string; size: number; count: number }
  let { items, order, onchange, onreset, schedule, labelOf, disabled = false }: {
    items: Item[];
    order: string[];
    onchange: (order: string[]) => void;
    onreset: () => void;
    schedule: ScheduledRun[];
    labelOf: (s: ScheduledRun) => string;
    disabled?: boolean;
  } = $props();

  const byId = $derived(new Map(items.map(i => [i.id, i])));
  function move(i: number, d: -1 | 1) {
    const o = [...order];
    const j = i + d;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j]!, o[i]!];
    onchange(o);
  }
  let showAll = $state(false);
  const firstRuns = $derived(schedule.filter(s => s.runIndex === 0));
</script>

<div class="wrap">
  <ol class="order">
    {#each order as id, i (id)}
      {@const it = byId.get(id)}
      <li>
        <span class="name">{it?.name}</span>
        <span class="muted">{it?.count} åkare · {it?.size}-stege</span>
        <span class="btns">
          <button class="btn small" disabled={disabled || i === 0} onclick={() => move(i, -1)} aria-label="Flytta upp {it?.name}">▲</button>
          <button class="btn small" disabled={disabled || i === order.length - 1} onclick={() => move(i, 1)} aria-label="Flytta ned {it?.name}">▼</button>
        </span>
      </li>
    {/each}
  </ol>
  <div class="row">
    <button class="btn small" {disabled} onclick={onreset}>Standardordning</button>
    <span class="muted">{firstRuns.length} heat, {schedule.length} åk</span>
  </div>
  <div class="sched">
    <strong>Körschema</strong>
    <ol>
      {#each showAll ? schedule : schedule.slice(0, 24) as s (s.classId + s.heatId + s.runIndex)}
        <li class:run2={s.runIndex === 1}><span class="tabular">Heat {s.heatNo}</span> · {labelOf(s)} · åk {s.runIndex + 1}</li>
      {/each}
    </ol>
    {#if schedule.length > 24}<button class="link" onclick={() => (showAll = !showAll)}>{showAll ? 'Visa färre' : `Visa alla ${schedule.length} åk`}</button>{/if}
  </div>
</div>

<style>
  .wrap { display: grid; grid-template-columns: minmax(260px, 1fr) minmax(260px, 1fr); gap: 16px; }
  .order { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; counter-reset: k; }
  .order li { display: flex; align-items: center; gap: 10px; padding: 6px 8px 6px 12px; border: 1px solid var(--line); border-radius: 8px; counter-increment: k; }
  .order li::before { content: counter(k) '.'; color: var(--muted); font-variant-numeric: tabular-nums; }
  .name { font-weight: 600; }
  .btns { margin-left: auto; display: flex; gap: 4px; }
  .row { display: flex; gap: 12px; align-items: center; grid-column: 1; }
  .sched { grid-column: 2; grid-row: 1 / span 2; font-size: 14px; max-height: 420px; overflow: auto; border: 1px solid var(--line-2); border-radius: 8px; padding: 8px 12px; }
  .sched ol { margin: 6px 0; padding: 0; list-style: none; }
  .sched li { padding: 2px 0; }
  .sched li.run2 { color: var(--muted); }
  .link { background: none; border: 0; color: var(--blue); text-decoration: underline; padding: 0; }
  @media (max-width: 720px) { .wrap { grid-template-columns: 1fr; } .sched { grid-column: 1; grid-row: auto; } }
</style>
