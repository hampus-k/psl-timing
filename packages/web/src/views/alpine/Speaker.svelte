<script lang="ts">
  import { classResults, forerunnerName, isForerunner, runTimeUs, splitUs, type RunNo } from '@psl/alpine';
  import type { Connection } from '../../lib/conn.svelte';
  import { timeSv } from '@psl/core';
  import { fullName, rideOf, statusText } from '../../lib/alpine';
  import { openInfo } from '../../lib/meta';
  import { crossfade, fade, fly } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import logo from '../../assets/sslk-rund.png';

  // Åkaren glider mellan avsnitten (nästa i start → i banan → senast i mål), som i tidtagningen.
  const [slideOut, slideIn] = crossfade({
    duration: d => Math.min(700, Math.sqrt(d * 300)),
    easing: cubicOut,
    fallback: (node) => fly(node, { y: -12, duration: 250 }),
  });

  let { conn }: { conn: Connection } = $props();
  const a = $derived(conn.state?.alpine ?? null);
  const run = $derived((a?.run ?? 0) as 0 | RunNo);
  const racers = $derived(new Map((a?.setup.racers ?? []).map(r => [r.id, r])));
  const classes = $derived(new Map((a?.setup.classes ?? []).map(c => [c.id, c])));
  const clsOf = (id: string) => classes.get(racers.get(id)?.classId ?? '');
  const who = (id: string) => { if (isForerunner(id)) return forerunnerName(id); const x = racers.get(id); return x ? `${x.bib} ${fullName(x)}` : id; };
  const sub = (id: string) => (isForerunner(id) ? 'Utanför tävlingen' : `${clsOf(id)?.name ?? ''} · ${racers.get(id)?.club ?? ''}`);
  const inter = $derived((a?.channels.inter ?? []).map((c, k) => ({ c, k })).filter(x => x.c > 0));

  let now = $state<number | null>(null);
  $effect(() => {
    if (!a?.course.length) return;
    let raf = 0, last = 0;
    const loop = (t: number) => { if (t - last > 40) { now = conn.clockNowUs(); last = t; } raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  });

  /** Placering och efter-tid i aktuell lista (åk 1: åket; åk 2: totalt). */
  const standing = $derived.by(() => {
    const m = new Map<string, { rank?: number; behindUs?: number; timeUs: number | null; leader: string }>();
    if (!a || !run) return m;
    const list = run === 2 ? 'total' : 1;
    for (const c of classResults(a.setup, a.rides, list)) {
      const lead = c.rows[0]?.rank === 1 ? fullName(c.rows[0].racer) : '';
      for (const r of c.rows) m.set(r.racer.id, { ...(r.rank ? { rank: r.rank } : {}), ...(r.behindUs !== undefined ? { behindUs: r.behindUs } : {}), timeUs: r.timeUs, leader: lead });
    }
    return m;
  });
  const recent = $derived([...(a?.done ?? [])].reverse().filter(d => d.run === run).slice(0, 8));
  /** Topp 3 i klassen för den som senast kom i mål (åk 1: åket, åk 2: totalt). Inte för klasser utan placering. */
  const podium = $derived.by(() => {
    const last = recent[0];
    if (!a || !run || !last) return null;
    const cls = clsOf(last.racerId);
    if (!cls || cls.resultMode === 'unranked') return null;
    const c = classResults(a.setup, a.rides, run === 2 ? 'total' : 1).find(x => x.cls.id === cls.id);
    const rows = (c?.rows ?? []).filter(r => r.rank !== undefined && r.rank <= 3);
    // Den som senast kom i mål läggs under topp 3 om den inte själv är där.
    const me = c?.rows.find(r => r.racer.id === last.racerId && r.rank !== undefined && r.rank > 3);
    return rows.length ? { name: cls.name, rows, me: me ?? null } : null;
  });
  const MEDAL = ['', 'gold', 'silver', 'bronze'] as const;
</script>

<main>
  {#if !a || run === 0}
    <p class="muted">{a ? 'Tävlingen har inte startat.' : 'Ansluter…'}</p>
  {:else}
    <h1>{a.setup.name || openInfo(conn.library)?.name || 'Tävlingen'} · åk {run}</h1>
    {#if a.forerunnerMode}<div class="foreband">Föråk pågår</div>{/if}
    <section>
      <h2>Nästa i start</h2>
      <!-- Som backen: den som står i start närmast banan (nederst). -->
      {#each a.queue.slice(0, 2).reverse() as id (id)}
        {@const first = id === a.queue[0]}
        <div class="row next" class:first in:slideIn={{ key: id }} out:slideOut={{ key: id }} animate:flip={{ duration: 300 }}>
          <div><strong class="name">{who(id)}</strong><div class="muted">{sub(id)}</div></div>
          {#if first}<div class="muted">På start</div>{/if}
        </div>
      {:else}
        <p class="muted">Startkön är tom.</p>
      {/each}
    </section>
    <section class="course" style="--logo: url({logo})">
      <h2>I banan</h2>
      <p class="muted small hint">Senast startad överst, närmast mål nederst.</p>
      {#each [...a.course].reverse() as id (id)}
        {@const r = rideOf(a, run, id)}
        {@const x = racers.get(id)}
        <div class="row live" in:slideIn={{ key: id }} out:slideOut={{ key: id }} animate:flip={{ duration: 300 }}>
          <div><strong class="name">{who(id)}</strong><div class="muted">{sub(id)}</div></div>
          {#if r?.hidden || r?.startUs === undefined}
            <div class="big ltime">I banan</div>
          {:else}
            <div class="big num ltime">{now !== null ? timeSv(Math.max(0, now - r.startUs)) : '—'}</div>
          {/if}
          {#if inter.length && !r?.hidden}<div class="muted lsplits">{#each inter as s}<span class="split">M{s.k + 1} {splitUs(r, s.k) !== null ? timeSv(splitUs(r, s.k)!) : '—'}</span>{/each}</div>{/if}
        </div>
      {:else}
        <p class="muted">Ingen i banan.</p>
      {/each}
    </section>
    <section>
      <h2>Senast i mål</h2>
      {#each recent as d, i (d.racerId)}
        {@const r = rideOf(a, d.run, d.racerId)}
        {@const x = racers.get(d.racerId)}
        {@const st = standing.get(d.racerId)}
        {@const unranked = clsOf(d.racerId)?.resultMode === 'unranked'}
        <div in:slideIn={{ key: d.racerId }} out:slideOut={{ key: d.racerId }} animate:flip={{ duration: 300 }}>
        <!-- Fasta kolumner så att tid, placering och efter-tid står i linje. -->
        <div class="row fin" class:fresh={i === 0}>
          <div><strong class="name">{who(d.racerId)}</strong><div class="muted">{sub(d.racerId)}</div></div>
          {#if statusText(r)}<strong class="ftime st">{statusText(r)}</strong><span></span><span></span>
          {:else if unranked}<strong class="ftime">I mål</strong><span></span><span></span>
          {:else}
            <strong class="ftime num">{runTimeUs(r) !== null ? timeSv(runTimeUs(r)!) : ''}</strong>
            <span class="place {MEDAL[st?.rank ?? 0] ?? ''}">{st?.rank ? (st.rank === 1 ? 'Leder' : `${st.rank}:a`) + (run === 2 ? ' totalt' : '') : ''}</span>
            <span class="muted fbehind">{st?.behindUs ? `+${timeSv(st.behindUs)}${st.leader ? ` efter ${st.leader}` : ''}` : ''}</span>
          {/if}
        </div>
        {#if i === 0 && podium}
          {#key d.racerId}
          <div class="podium" in:fade={{ duration: 400, delay: 200 }} aria-label="Topp 3 i {podium.name}">
            <div class="ptitle">Topp 3 i {podium.name}{run === 2 ? ' totalt' : ''}</div>
            {#each podium.rows as p (p.racer.id)}
              <div class="prow {MEDAL[p.rank!]}" class:me={p.racer.id === d.racerId}>
                <span class="medal">{p.rank}</span>
                <span class="pname"><strong>{p.racer.bib} {fullName(p.racer)}</strong> <span class="pclub">{p.racer.club}</span></span>
                <strong class="num">{p.timeUs !== null ? timeSv(p.timeUs) : ''}</strong>
                <span class="pbehind">{p.behindUs ? `+${timeSv(p.behindUs)}` : ''}</span>
              </div>
            {/each}
            {#if podium.me}
              <div class="prow me last">
                <span class="medal plain">{podium.me.rank}</span>
                <span class="pname"><strong>{podium.me.racer.bib} {fullName(podium.me.racer)}</strong> <span class="pclub">{podium.me.racer.club}</span></span>
                <strong class="num">{podium.me.timeUs !== null ? timeSv(podium.me.timeUs) : ''}</strong>
                <span class="pbehind">{podium.me.behindUs ? `+${timeSv(podium.me.behindUs)}` : ''}</span>
              </div>
            {/if}
          </div>
          {/key}
        {/if}
        </div>
      {:else}
        <p class="muted">Ingen i mål ännu.</p>
      {/each}
    </section>
  {/if}
</main>

<style>
  main { padding: 24px; max-width: 1200px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
  h1 { font-size: 26px; }
  h2 { font-size: 18px; color: var(--muted); margin-bottom: 6px; }
  .row { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; border-bottom: 1px solid var(--line-2); padding: 8px 0; }
  /* Banan: ljusgrå med klubbens logga svagt i bakgrunden, som i tidtagningen. */
  section.course { background: #eceff3; border-radius: 14px; padding: 12px 14px; position: relative; isolation: isolate; min-height: 180px; }
  section.course::before { content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none;
    background: var(--logo) no-repeat right 24px center / auto min(80%, 220px); opacity: .13; filter: grayscale(1); }
  /* Rullande tid i en mittkolumn med fast bredd, högerställd, så att tiderna linjerar (Hampus 2026-12-09). */
  .row.live { display: grid; grid-template-columns: minmax(0, 1fr) 240px minmax(0, 1fr); }
  .ltime { text-align: right; font-variant-numeric: tabular-nums; }
  .lsplits { justify-self: end; text-align: right; }
  @media (max-width: 700px) { .row.live { grid-template-columns: minmax(0, 1fr) auto; } .lsplits { grid-column: 1 / -1; justify-self: start; } }
  .row.live { background: rgb(255 255 255 / .7); border: 1px solid var(--line-2); border-radius: 12px; padding: 12px 18px; margin-bottom: 8px; }
  /* Senaste målgången blinkar till. */
  .row.fresh { animation: arrive 1.8s ease-out; border-radius: 10px; }
  @keyframes arrive { 0% { background: #fde68a; box-shadow: 0 0 0 3px #fbbf24; } 100% { background: transparent; box-shadow: 0 0 0 0 transparent; } }
  @media (prefers-reduced-motion: reduce) { .row.fresh { animation: none; } }
  .name { font-size: 22px; }
  .big { font-size: 56px; line-height: 1; }
  .row.fin { display: grid; grid-template-columns: minmax(0, 1fr) 110px 110px minmax(0, 300px); align-items: center; gap: 14px; font-size: 20px; }
  .ftime { text-align: right; font-size: 26px; }
  .ftime.st { font-size: 22px; }
  .fbehind { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .place { font-weight: 700; color: var(--green); }
  .st { color: var(--red-ink); }
  .place.gold { color: #8a6d00; } .place.silver { color: #5f6b78; } .place.bronze { color: #8a4b1c; }
  .podium { border: 1px solid var(--line); border-radius: 12px; overflow: hidden; margin: 6px 0 12px; }
  .ptitle { font-size: 14px; font-weight: 600; color: var(--muted); padding: 6px 14px; background: var(--bg-2); }
  .prow { display: grid; grid-template-columns: 40px minmax(0, 1fr) 110px 110px; gap: 12px; align-items: center; padding: 8px 14px; font-size: 18px; }
  .prow .num { font-size: 22px; text-align: right; }
  @media (max-width: 700px) { .row.fin { grid-template-columns: minmax(0, 1fr) auto; } .row.fin .fbehind { grid-column: 1 / -1; } }
  .pbehind { text-align: right; color: var(--ink-2); }
  .pclub { color: var(--ink-2); font-size: 15px; }
  .medal { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; color: #fff; }
  .prow.gold { background: #fdf3c4; } .prow.gold .medal { background: #c9a100; }
  .prow.silver { background: #eef1f4; } .prow.silver .medal { background: #8a96a3; }
  .prow.bronze { background: #f7e3d2; } .prow.bronze .medal { background: #b06a33; }
  .prow.me { box-shadow: inset 4px 0 0 var(--ink); }
  .prow.last { border-top: 2px dashed var(--line); }
  .medal.plain { background: var(--ink-2); }
  .split { margin-right: 14px; }
  .foreband { background: #5b21b6; color: #fff; border-radius: 12px; padding: 12px 18px; font-size: 22px; font-weight: 700; }
  .row.next { border: 1px solid var(--line); border-radius: 12px; padding: 10px 18px; margin-bottom: 8px; }
  .row.next.first { border: 2px solid var(--ink); }
</style>
