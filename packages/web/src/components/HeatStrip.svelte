<script lang="ts">
  /**
   * Åk 2: heatets ställning i tre steg – differensen från åk 1 (påslaget),
   * åk 2 och totalt inklusive påslag (618.1). Samma i tidtagning och speaker.
   */
  import type { Lane, RunView } from '@psl/core';
  import { formatSeconds } from '@psl/core';
  import type { Outcome } from '../lib/outcome';

  let { carry, out, view, names, big = false }: {
    carry: Record<Lane, number>;
    out: Outcome;
    view: RunView;
    /** "Röd · 8 Lind" per bana. */
    names: Record<Lane, string>;
    big?: boolean;
  } = $props();

  const s3 = (us: number) => formatSeconds(us, 3).replace('.', ',');
  const color = (l: Lane) => (l === 'red' ? 'var(--red)' : 'var(--blue)');

  const run1 = $derived.by(() => {
    const l: Lane | null = carry.red > 0 ? 'red' : carry.blue > 0 ? 'blue' : null;
    return l ? { lane: l, text: `${names[l]} har +${s3(carry[l])} s` } : { lane: null, text: 'Lika, inget påslag' };
  });
  const run2 = $derived.by(() => {
    if (view.phase !== 'both-finished') return { lane: null as Lane | null, text: view.phase === 'idle' ? 'Inte startat' : 'Pågår' };
    const r = view.red.status, b = view.blue.status;
    if (r !== 'OK' && b !== 'OK') return { lane: null, text: 'Båda ur' };
    if (r !== 'OK' || b !== 'OK') { const l: Lane = r !== 'OK' ? 'red' : 'blue'; return { lane: null, text: `${names[l]} ${view[l].status}, förlorar matchen` }; }
    if (view.first && view.diffUs !== null) return { lane: view.first, text: `${names[view.first]} före med ${s3(view.diffUs)} s` };
    return { lane: null, text: 'Lika' };
  });
  const total = $derived.by(() => {
    if (!out.heatWinner) return { lane: null as Lane | null, text: '—' };
    const w = out.heatWinner;
    if (out.totals && /sammanlagd/.test(out.heatReason)) {
      const margin = Math.abs(out.totals.red - out.totals.blue);
      return { lane: w, text: `${names[w]} vinner med ${s3(margin)} s` };
    }
    return { lane: w, text: `${names[w]} vinner matchen`, note: out.heatReason };
  });
</script>

<div class="strip" class:big>
  <div class="cell"><div class="lbl">Åk 1, påslag</div><div class="val" style:color={run1.lane ? color(run1.lane) : ''}>{run1.text}</div></div>
  <div class="op">›</div>
  <div class="cell"><div class="lbl">Åk 2, differens</div><div class="val" style:color={run2.lane ? color(run2.lane) : ''}>{run2.text}</div></div>
  <div class="op">›</div>
  <div class="cell tot" class:won={!!total.lane}><div class="lbl">Totalt med påslag</div><div class="val">{total.text}</div>
    {#if 'note' in total && total.note}<div class="note">{total.note}</div>{/if}</div>
</div>

<style>
  .strip { display: grid; grid-template-columns: 1fr auto 1fr auto 1.2fr; align-items: stretch; gap: 8px; }
  .cell { border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px; background: #fff; }
  .lbl { font-size: 13px; color: var(--muted); }
  .val { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .op { align-self: center; font-size: 22px; font-weight: 700; color: var(--muted); }
  .tot.won { border: 3px solid var(--green); background: #e8f8ee; }
  .tot.won .val { color: var(--green); }
  .note { font-size: 13px; color: var(--ink-2); }
  .big .val { font-size: 22px; }
  @media (max-width: 760px) { .strip { grid-template-columns: 1fr; } .op { display: none; } }
</style>
