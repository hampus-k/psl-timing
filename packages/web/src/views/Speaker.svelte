<script lang="ts">
  import { getHeat, roundName } from '@psl/core';
  import type { Connection } from '../lib/conn.svelte';
  import { racerName, resultText, laneLabel, secSv } from '../lib/format';
  import Readout from '../components/Readout.svelte';
  import { bracketOf, multiClass, progress } from '../lib/classes';
  import HeatStrip from '../components/HeatStrip.svelte';
  import { carryOver, carryText, emptyLane, outcome, run2Total, winLabel } from '../lib/outcome';

  let { conn }: { conn: Connection } = $props();
  const s = $derived(conn.state);
  const cur = $derived(s?.current ?? null);
  const out = $derived(outcome(s));
  const carry = $derived(carryOver(s));
  const empty = $derived(emptyLane(s));
  const b = $derived(cur ? bracketOf(s, cur.slot.classId) : null);

  const title = $derived.by(() => {
    if (!b || !cur) return '';
    return `Heat ${cur.slot.heatNo} av ${progress(s).total} · ${multiClass(s) ? `${cur.className} · ` : ''}${cur.heatLabel} · ${empty ? 'Ensamåk' : `Åk ${cur.slot.runIndex + 1}`}`;
  });

  /** Vad åkaren gjorde i förra omgången, för speakern att berätta. */
  function history(id: string): string {
    if (!b) return '';
    const h = [...b.heats].reverse().find(x => x.winner === id && !x.walkover && !x.solo);
    if (!h) return b.heats.some(x => (x.walkover || x.solo) && x.winner === id) ? 'Gick vidare utan motståndare' : 'Första matchen';
    const opp = h.top === id ? h.bottom : h.top;
    return `${h.bronze ? 'Lilla finalen' : roundName(b.size, h.round)}: slog ${racerName(b, opp, 'short')}`;
  }
  const status = (lane: 'red' | 'blue') => {
    const v = cur?.view;
    if (!v || v.phase === 'idle') return { text: 'På start', tone: 'none' };
    const r = resultText(v[lane], v[lane === 'red' ? 'blue' : 'red']);
    return r.text === '—' ? { text: 'I banan', tone: 'none' } : r;
  };
  const last = $derived(s?.recent[0] ?? null);
  const next = $derived(s?.upcoming[0] ?? null);
</script>

{#if !b || !cur}
  <p class="pad">{s ? 'Ingen pågående tävling.' : 'Ansluter…'}</p>
{:else}
<main>
  <h1>{title}</h1>
  <section class="top">
    {#each ['red', 'blue'] as const as lane, i}
      {@const id = cur.lanes[lane]}
      {@const r = b.racers[id]}
      {@const tot = cur.view ? run2Total(out, carry, lane, cur.view) : null}
      {@const st = tot ? { text: tot.big, tone: tot.tone } : status(lane)}
      {@const wl = winLabel(out, lane, cur.slot.runIndex)}
      {@const framed = cur.slot.runIndex === 1 && out.heatWinner ? out.heatWinner === lane : out.runWinner === lane}
      {@const done = !!out.runWinner || !!out.heatWinner}
      {#if empty === lane}
      <article class="lane emptylane" style:order={i * 2}>
        <div class="lanehead {lane}">{laneLabel[lane]}<span>{lane === 'red' ? 'vänster' : 'höger'}</span></div>
        <div class="body"><div class="name">Ingen åkare</div>
          <div class="hist">Ensamåk: motståndare saknas. Åkaren åker åk 1 ensam och går vidare, åk 2 utgår.</div></div>
      </article>
      {:else}
      <article class="lane" class:winner={framed} class:loser={done && !framed} style:order={i * 2}>
        <div class="lanehead {lane}">{laneLabel[lane]}{#if framed}<span class="badge">✓ {wl.toUpperCase()}</span>{:else if wl}<span>{wl}</span>{:else}<span>{lane === 'red' ? 'vänster' : 'höger'}</span>{/if}</div>
        <div class="body">
          <div class="who"><span class="num bib {lane}">{r?.bib}</span>
            <div><div class="name">{racerName(b, id)}</div><div class="muted">{r?.club}</div></div></div>
          <div class="hist">{history(id)}</div>
          {#if carry}<div class="carry" class:has={carry[lane] > 0}>{carryText(carry, lane)}</div>{/if}
          <div class="st" class:winst={framed}><span class="muted">{framed ? wl : tot ? 'Efter, sammanlagt' : st.tone === 'lose' ? 'Efter' : 'Status'}</span><span class="num stv {st.tone}">{st.text}</span></div>
          {#if tot}<div class="detail">{tot.detail}</div>{/if}
        </div>
      </article>
      {/if}
    {/each}
    <div class="mid"><Readout {conn} size={84} /></div>
  </section>
  {#if carry}
    {@const nm = (l: 'red' | 'blue') => `${l === 'red' ? 'Röd' : 'Blå'} · ${b.racers[cur.lanes[l]]?.bib ?? ''} ${b.racers[cur.lanes[l]]?.lastName ?? ''}`}
    <HeatStrip {carry} {out} view={cur.view} names={{ red: nm('red'), blue: nm('blue') }} big />
  {/if}
  <section class="bottom">
    {#if last}
      <div class="card"><div class="muted">Förra heatet</div>
        {#if !last.red.racerId || !last.blue.racerId}
        <div class="big">Heat {last.heatNo}: {racerName(bracketOf(s, last.classId), last.red.racerId || last.blue.racerId)} åkte ensam och gick vidare</div>
        {:else}
        <div class="big">Heat {last.heatNo} åk {last.runIndex + 1}: {racerName(bracketOf(s, last.classId), last.first === 'blue' ? last.blue.racerId : last.red.racerId)} före</div>
        {/if}
        {#if last.diffUs !== null}<div>Differens {secSv(last.diffUs, 3)}</div>{/if}</div>
    {/if}
    {#if next}
      {@const nb = bracketOf(s, next.classId)}
      {@const h = nb ? getHeat(nb, next.heatId) : null}
      {#if nb && h}
      <div class="card"><div class="muted">Nästa heat på start</div>
        <div class="big">Heat {next.heatNo}{multiClass(s) ? ` (${s?.classes.find(c => c.id === next.classId)?.name})` : ''} åk {next.runIndex + 1}: {racerName(nb, h.top, 'short')} – {h.solo ? 'ensamåk' : racerName(nb, h.bottom, 'short')}</div></div>
      {/if}
    {/if}
    <div class="card"><div class="muted">Regel att nämna</div>
      Ett fel i åk 1 kostar tidspåslaget {secSv(s!.penaltyUs)}. Ett fel i åk 2 förlorar matchen.</div>
  </section>
</main>
{/if}

<style>
  .pad { padding: 24px; }
  main { padding: 24px 28px; display: flex; flex-direction: column; gap: 20px; max-width: 1400px; margin: 0 auto; }
  h1 { font-size: 22px; color: var(--ink-2); }
  .top { display: grid; grid-template-columns: minmax(0, 1fr) minmax(220px, 320px) minmax(0, 1fr); gap: 20px; align-items: start; }
  .mid { order: 1; display: flex; } .mid :global(.readout) { flex-direction: column; justify-content: center; text-align: center; flex: 1; }
  .lane { border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
  .lane.emptylane { border-style: dashed; opacity: .75; }
  .carry { align-self: flex-start; font-weight: 700; font-size: 18px; padding: 4px 14px; border-radius: 999px; background: var(--line-2); color: var(--ink-2); }
  .carry.has { background: #fff4d6; color: #8a5a00; border: 1px solid #f0c75e; }
  .detail { color: var(--ink-2); font-variant-numeric: tabular-nums; text-align: right; }
  .lane.winner { border: 5px solid var(--green); box-shadow: 0 0 0 4px #c9efd8; }
  .lane.loser .body { opacity: .6; }
  .badge { background: #fff; color: var(--green); border-radius: 999px; padding: 0 14px; font-weight: 800; }
  .winst { background: #e8f8ee; margin: 0 -18px -18px; padding: 12px 18px 18px; }
  .winst .muted { color: var(--green); font-weight: 700; }
  .lanehead { color: #fff; padding: 10px 18px; font-weight: 600; display: flex; justify-content: space-between; }
  .lanehead.red { background: var(--red); } .lanehead.blue { background: var(--blue); }
  .body { padding: 18px; display: flex; flex-direction: column; gap: 14px; }
  .who { display: flex; gap: 16px; align-items: center; }
  .bib { font-size: 72px; line-height: 1; } .bib.red { color: var(--red); } .bib.blue { color: var(--blue); }
  .name { font-size: 30px; font-weight: 700; line-height: 1.1; }
  .hist { font-size: 17px; color: var(--ink-2); }
  .st { display: flex; justify-content: space-between; align-items: baseline; border-top: 1px solid var(--line-2); padding-top: 12px; }
  .stv { font-size: 34px; } .win { color: var(--green); } .status { color: var(--amber); } .none { color: var(--muted); }
  .bottom { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; font-size: 17px; }
  .big { font-size: 22px; font-weight: 700; }
  @media (max-width: 900px) { .top { grid-template-columns: 1fr; } .mid { order: 0; } }
</style>
