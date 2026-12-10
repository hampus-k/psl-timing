<script lang="ts">
  // Spärrar för start och mål (Hampus 2026-12-10: "viktiga funktioner och måste vara tydligare").
  // Egen rad överst i tidtagningen med läget i klartext, stora knappar och Alt+S / Alt+M.
  import type { AlpineAction, AlpineView } from '@psl/alpine';

  let { a, send, disabled = false }: { a: AlpineView; send: (act: AlpineAction) => unknown; disabled?: boolean } = $props();

  type Gate = 'start' | 'finish';
  const NAME: Record<Gate, { title: string; open: string; locked: string; openText: string }> = {
    start: { title: 'Startgrind', open: 'ÖPPEN', locked: 'SPÄRRAD', openText: 'Startimpulser går till första i kön' },
    finish: { title: 'Mål', open: 'ÖPPET', locked: 'SPÄRRAT', openText: 'Målimpulser går till den som åkt längst' },
  };
  const hm = (ms: number) => new Date(ms).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
  function lockText(g: Gate): string {
    const l = a.locks?.[g];
    const what = g === 'start' ? 'startimpuls' : 'målimpuls';
    const n = l?.blocked ?? 0;
    const since = l?.atMs ? `Sedan ${hm(l.atMs)} · ` : '';
    return `${since}${n === 0 ? `Inga ${what}er än` : `${n} ${what}${n === 1 ? '' : 'er'} har blivit oparade`}`;
  }
  function toggle(g: Gate) {
    if (disabled) return;
    const on = !a.locked[g];
    void send(on ? { a: 'lock', gate: g, on, atMs: Date.now() } : { a: 'lock', gate: g, on });
  }
  function onKey(e: KeyboardEvent) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
    const g: Gate | null = e.code === 'KeyS' ? 'start' : e.code === 'KeyM' ? 'finish' : null;
    if (!g) return;
    e.preventDefault();
    toggle(g);
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="gates">
  {#each ['start', 'finish'] as const as g (g)}
    {@const locked = a.locked[g]}
    {@const ch = g === 'start' ? a.channels.start : a.channels.finish}
    <div class="gatebox" class:locked role="status" aria-live="polite">
      <div class="info">
        <div class="lbl">{NAME[g].title.toUpperCase()} · KANAL {ch}</div>
        <div class="state"><span class="dot" aria-hidden="true"></span>{locked ? NAME[g].locked : NAME[g].open}</div>
        <div class="txt">{locked ? lockText(g) : NAME[g].openText}</div>
      </div>
      <button class="tbtn" {disabled} aria-pressed={locked} onclick={() => toggle(g)}>
        {#if locked}✓ Öppna {g === 'start' ? 'start' : 'mål'}{:else}⛔ Spärra {g === 'start' ? 'start' : 'mål'}{/if}
        <span class="key">Alt+{g === 'start' ? 'S' : 'M'}</span>
      </button>
    </div>
  {/each}
</div>

<style>
  .gates { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  @media (max-width: 800px) { .gates { grid-template-columns: 1fr; } }
  .gatebox { display: flex; align-items: center; gap: 16px; border-radius: 12px; padding: 10px 16px; border: 2px solid #9ad8b4; background: #ecfbf2; }
  .info { min-width: 0; }
  .lbl { font-size: 13px; font-weight: 700; letter-spacing: .08em; color: var(--muted); }
  .state { font-size: 24px; font-weight: 800; color: var(--green); display: flex; align-items: center; gap: 10px; line-height: 1.2; }
  .dot { width: 16px; height: 16px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 0 4px #bbf7d0; flex: none; }
  .txt { font-size: 14px; color: var(--muted); }
  .tbtn { margin-left: auto; min-height: 48px; padding: 0 18px; border-radius: 10px; font-weight: 700; font-size: 16px; display: flex; align-items: center; gap: 8px; border: 2px solid var(--red); color: var(--red-ink); background: #fff; white-space: nowrap; cursor: pointer; font-family: inherit; }
  .tbtn:focus-visible { outline: 3px solid var(--ink); outline-offset: 2px; }
  .tbtn:disabled { opacity: .5; cursor: default; }
  .key { font-size: 12px; border: 1px solid currentColor; border-radius: 4px; padding: 0 5px; opacity: .8; font-weight: 600; }
  .gatebox.locked { border-color: var(--red); background: repeating-linear-gradient(-45deg, #fde3e7 0 14px, #fff1f3 14px 28px); }
  .gatebox.locked .state { color: var(--red); }
  .gatebox.locked .dot { background: var(--red); box-shadow: 0 0 0 4px #fecdd3; border-radius: 3px; }
  .gatebox.locked .txt { color: var(--red-ink); font-weight: 600; }
  .gatebox.locked .tbtn { background: var(--green); border-color: var(--green); color: #fff; }
</style>
