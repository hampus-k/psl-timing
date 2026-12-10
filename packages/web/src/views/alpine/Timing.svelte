<script lang="ts">
  import { classResults, forerunnerName, isForerunner, runTimeUs, splitUs, type AlpineAction, type Position, type RunNo, type Unpaired } from '@psl/alpine';
  import type { Connection } from '../../lib/conn.svelte';
  import { timeOfDay } from '../../lib/format';
  import { parseTypedRunTime, timeSv } from '@psl/core';
  import { fullName, rideOf, statusText } from '../../lib/alpine';
  import { crossfade, fly } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import logo from '../../assets/sslk-rund.png';
  import SimBar from '../../components/SimBar.svelte';
  import DisplayControl from '../../components/DisplayControl.svelte';
  import MiniDisplay from '../../components/MiniDisplay.svelte';
  import { prefs } from '../../lib/prefs.svelte';

  // Åkaren glider mellan kolumnerna (startkö → i banan → mål). Utan motpart tonar den in/ut.
  const [slideOut, slideIn] = crossfade({
    duration: d => Math.min(600, Math.sqrt(d * 300)),
    easing: cubicOut,
    fallback: (node) => fly(node, { y: -12, duration: 250 }),
  });

  let { conn }: { conn: Connection } = $props();
  const a = $derived(conn.state?.alpine ?? null);
  const run = $derived((a?.run ?? 0) as 0 | RunNo);
  const racers = $derived(new Map((a?.setup.racers ?? []).map(r => [r.id, r])));
  const classes = $derived(new Map((a?.setup.classes ?? []).map(c => [c.id, c])));
  const label = (id: string) => { if (isForerunner(id)) return forerunnerName(id); const r = racers.get(id); return r ? `${r.bib} ${fullName(r)}` : id; };
  const className = (id: string) => (isForerunner(id) ? 'Föråkare' : classes.get(racers.get(id)?.classId ?? '')?.name ?? '');
  const inter = $derived((a?.channels.inter ?? []).map((c, k) => ({ c, k })).filter(x => x.c > 0));

  // Rullande tid för de som är i banan (25 Hz räcker).
  let now = $state<number | null>(null);
  $effect(() => {
    if (!a?.course.length) return;
    let raf = 0, last = 0;
    const loop = (t: number) => { if (t - last > 40) { now = conn.clockNowUs(); last = t; } raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  });

  /** Placering i klassen i aktuellt åk, för målkön. */
  const placeInRun = $derived.by(() => {
    const m = new Map<string, number>();
    if (!a || !run) return m;
    for (const c of classResults(a.setup, a.rides, run)) for (const r of c.rows) if (r.rank) m.set(r.racer.id, r.rank);
    return m;
  });
  const doneList = $derived([...(a?.done ?? [])].reverse().filter(d => d.run === run).slice(0, 30));
  const total = $derived(a ? a.rides.filter(r => r.run === run && !isForerunner(r.racerId)).length : 0);
  const finished = $derived(a ? a.done.filter(d => d.run === run && !isForerunner(d.racerId)).length : 0);
  const canRun2 = $derived(!!a && a.setup.runs === 2 && run === 1 && !a.queue.length && !a.course.length);

  /** Visa hela startkön i stället för de 12 första. */
  let showAll = $state(false);
  async function send(act: AlpineAction) { try { await conn.send({ t: 'alpineAct', act }); return true; } catch { return false; } }
  const startRun2 = async () => { try { await conn.send({ t: 'alpineRun', run: 2 }); } catch { /* conn.error */ } };

  // Markerad åkare för handgrepp (DSQ, handtid, omåk m.m.).
  let sel = $state<{ id: string; run: RunNo } | null>(null);
  let dsqText = $state('');
  let manualText = $state('');
  let swapWith = $state('');
  $effect(() => { void sel; dsqText = ''; manualText = ''; swapWith = ''; });
  const selRide = $derived(sel && a ? rideOf(a, sel.run, sel.id) : undefined);

  /** Åkare i mål tillbaka till banan eller till start (Hampus 2026-12-10). Tiderna blir oparade. */
  async function backFromFinish(id: string, a: 'toCourse' | 'back') { if (await send({ a, racerId: id })) sel = null; }
  async function dsq() { if (sel && await send({ a: 'dsq', racerId: sel.id, run: sel.run, reason: dsqText })) sel = null; }
  async function manual() {
    const us = parseTypedRunTime(manualText);
    if (us === null) { conn.error = 'Skriv åktiden som 45,12 eller 1.02,34'; return; }
    if (sel && await send({ a: 'manual', racerId: sel.id, runUs: us })) sel = null;
  }

  // Oparade tider (Hampus 2026-12-10): markera först en åkare i startkön eller i banan,
  // välj sedan en oparad start (åkaren på start) eller en oparad mål-/mellantid (åkaren i banan).
  let pick = $state<{ id: string; where: 'start' | 'course' } | null>(null);
  const chName = (u: Unpaired) => {
    if (!a) return `Kanal ${u.channel}`;
    if (u.channel === a.channels.start) return 'Start';
    if (u.channel === a.channels.finish) return 'Mål';
    const k = a.channels.inter.indexOf(u.channel);
    return k >= 0 ? `Mellantid ${k + 1}` : `Kanal ${u.channel}`;
  };
  /** Vad tiden blir för åkaren: start, mellantid k eller mål. */
  const posOf = (u: Unpaired): Position => {
    if (!a) return 'finish';
    if (u.channel === a.channels.start) return 'start';
    const k = a.channels.inter.indexOf(u.channel);
    return k >= 0 && u.channel !== a.channels.finish ? k : 'finish';
  };
  function togglePick(id: string, where: 'start' | 'course') { pick = pick?.id === id && pick.where === where ? null : { id, where }; }
  // Åkaren lämnade startkön eller banan (t.ex. startade av en impuls): markeringen gäller inte längre.
  $effect(() => {
    if (!pick || !a) return;
    if (!(pick.where === 'start' ? a.queue : a.course).includes(pick.id)) pick = null;
  });
  async function pairWith(u: Unpaired) {
    if (!pick) return;
    if (await send({ a: 'assign', impulseId: u.id, racerId: pick.id, pos: posOf(u) })) pick = null;
  }
  /** Kanalernas namn för klocksimuleringen. */
  const simLabels = $derived.by(() => {
    const l: Record<number, string> = {};
    if (!a) return l;
    a.channels.inter.forEach((c, k) => { if (c > 0) l[c] = `Mellantid ${k + 1}`; });
    l[a.channels.start] = 'Start'; l[a.channels.finish] = 'Mål';
    return l;
  });
  const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape' && pick) pick = null; };
  /** Högst 20 oparade tider per kolumn visas (Hampus 2026-12-10). Alla finns i klockloggen. */
  const MAX_UNPAIRED = 20;

  // Senaste tiden överst (Hampus 2026-12-09).
  const newestFirst = <T extends { stampUs: number }>(l: T[]) => l.slice().sort((x, y) => y.stampUs - x.stampUs);
  const unpStart = $derived(newestFirst((a?.unpaired ?? []).filter(u => u.channel === a?.channels.start)));
  const unpFinish = $derived(newestFirst((a?.unpaired ?? []).filter(u => u.channel !== a?.channels.start)));
  const nextForerunner = $derived.by(() => {
    const used = new Set((a?.rides ?? []).filter(r => r.run === run && isForerunner(r.racerId)).map(r => r.racerId));
    let n = 0;
    while (used.has(`föråkare:${String.fromCharCode(65 + (n % 26))}${n >= 26 ? Math.floor(n / 26) + 1 : ''}`)) n++;
    return forerunnerName(`föråkare:${String.fromCharCode(65 + (n % 26))}${n >= 26 ? Math.floor(n / 26) + 1 : ''}`);
  });
  // Dra och släpp i startkön.
  let dragId = $state<string | null>(null);
  let dragFrom = $state(-1);
  let overIdx = $state<number | null>(null);
  const rolling = (start: number | undefined) => (start !== undefined && now !== null ? timeSv(Math.max(0, now - start)) : '—');
</script>

<svelte:window onkeydown={onEsc} />

<main>
  {#if !a}
    <p class="muted">Ansluter…</p>
  {:else if run === 0}
    <section class="card">
      <h1>Tidtagning</h1>
      <SimBar {conn} labels={simLabels} />
      <p>Åk 1 har inte startat. Läs in anmälningar, lotta och starta åk 1 under Förbered (<a href="#/oversikt">Översikt</a>).</p>
      {#if a.unpaired.length}<p class="muted">{a.unpaired.length} klocktider har kommit in före start och ligger bland de oparade.</p>{/if}
    </section>
  {:else}
    <div class="top">
      <h1>Åk {run}</h1>
      <span class="muted">{finished} av {total} klara · {a.queue.length} i startkön · {a.course.length} i banan</span>
      {#if !a.forerunnerMode}<button class="btn foreon" onclick={() => send({ a: 'forerunnerMode', on: true })}>Slå på föråk</button>{/if}
      {#if canRun2}<button class="btn go" onclick={startRun2}>Starta åk 2</button>{/if}
      {#if a.setup.runs === 2 && run === 1 && !canRun2}<span class="muted small">Åk 2 kan startas när startkön och banan är tomma.</span>{/if}
      {#if conn.displayConfig?.enabled || prefs.displayInTiming}<span class="skylt"><DisplayControl {conn} compact preview={false} /><MiniDisplay {conn} /></span>{/if}
    </div>
    <SimBar {conn} labels={simLabels} />
    {#if conn.error}<p class="note" role="alert">{conn.error}</p>{/if}
    {#if a.forerunnerMode}
      <div class="foreband" role="status">
        <strong>FÖRÅK PÅ</strong>
        <span>Varje startimpuls blir en föråkare. Nästa start: <strong>{nextForerunner}</strong>. Startkön väntar.</span>
        <span class="forelocks">{@render lockBtn('start')}{@render lockBtn('finish')}</span>
        <button class="btn" onclick={() => send({ a: 'forerunnerMode', on: false })}>Slå av föråk</button>
      </div>
    {/if}

    {#snippet lockBtn(gate: 'start' | 'finish')}
      {@const on = a!.locked[gate]}
      <button class="btn small lock" class:on aria-pressed={on} onclick={() => send({ a: 'lock', gate, on: !on })}>
        {on ? (gate === 'start' ? 'Öppna start' : 'Öppna mål') : (gate === 'start' ? 'Spärra start' : 'Spärra mål')}</button>
    {/snippet}
    {#snippet unpairedCol(side: 'start' | 'finish')}
      {@const all = side === 'start' ? unpStart : unpFinish}
      {@const list = all.slice(0, MAX_UNPAIRED)}
      {@const target = !!pick && (pick.where === 'start') === (side === 'start')}
      <section class="col unp" class:has={all.length > 0} class:target>
        <div class="chead"><h2>{side === 'start' ? 'Oparade starter' : 'Oparade mål'} ({all.length})</h2>
          {#if all.length}<button class="btn small" onclick={() => send({ a: 'discardAll', side })}>Radera alla</button>{/if}</div>
        {#if target}
          <p class="pickhint">Välj {side === 'start' ? 'starttiden' : 'tiden'} för <strong>{label(pick!.id)}</strong>. <button class="btn small" onclick={() => (pick = null)}>Avbryt</button></p>
        {:else}
          <p class="muted small">{side === 'start' ? 'Startimpulser som ingen fick. Koppla: markera åkaren i startkön.' : 'Mål och andra kanaler som ingen fick. Koppla: markera åkaren i banan.'}</p>
        {/if}
        {#if all.length > MAX_UNPAIRED}<p class="muted small">Visar de {MAX_UNPAIRED} senaste. Alla tider finns i klockloggen.</p>{/if}
        <ol class="list unpl">
          {#each list as u (u.id)}
            <li class="ut" in:fly={{ y: -12, duration: 250 }} out:fly={{ x: side === 'start' ? -24 : 24, duration: 200 }} animate:flip={{ duration: 250 }}>
              <button class="utime" disabled={!target} title={target ? `Koppla till ${label(pick!.id)}` : 'Markera först en åkare'} onclick={() => pairWith(u)}>
                <span class="tag">{chName(u)}</span> <span class="tabular">{timeOfDay(u.stampUs, 2)}</span>{#if u.manual} <span class="muted small">manuell</span>{/if}
                {#if target}<span class="go">Koppla</span>{/if}</button>
              <button class="del" title="Radera tiden" aria-label="Radera tiden {timeOfDay(u.stampUs, 2)}" onclick={() => send({ a: 'discard', impulseId: u.id })}>✕</button>
            </li>
          {/each}
        </ol>
      </section>
    {/snippet}

    <div class="cols">
      {@render unpairedCol('start')}
      <section class="col">
        <div class="chead"><h2>Startkö</h2><span class="hbtns">{@render lockBtn('start')}</span></div>
        {#if a.locked.start}<div class="lockednote">Startgrinden är spärrad. Startimpulser blir oparade och åkaren står kvar.</div>{/if}
        <p class="muted small">Nästa startimpuls går till den översta.</p>
        <!-- Bara kön tonas ner i föråksläget; spärrknappen ska gå att nå (Hampus 2026-12-09). -->
        <ol class="list" class:waiting={a.forerunnerMode}>
          {#each showAll ? a.queue : a.queue.slice(0, 12) as id, i (id)}
            <li class="q" class:first={i === 0} class:picked={pick?.id === id && pick.where === 'start'} in:slideIn={{ key: id }} out:slideOut={{ key: id }} animate:flip={{ duration: 250 }} class:dragging={dragId === id} class:over={overIdx === i && dragId !== id}
              class:below={overIdx === i && dragFrom < i}
              draggable="true" title="Dra för att flytta i kön"
              ondragstart={e => { dragId = id; dragFrom = i; e.dataTransfer?.setData('text/plain', id); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'; }}
              ondragover={e => { if (dragId) { e.preventDefault(); overIdx = i; } }}
              ondragleave={() => { if (overIdx === i) overIdx = null; }}
              ondrop={e => { e.preventDefault(); const d = dragId; dragId = null; overIdx = null; if (d && d !== id) send({ a: 'move', racerId: d, to: i }); }}
              ondragend={() => { dragId = null; overIdx = null; }}>
              <span class="grip" aria-hidden="true">⋮⋮</span>
              <button class="who pickr" aria-pressed={pick?.id === id && pick.where === 'start'} title="Markera för att koppla en oparad starttid" onclick={() => togglePick(id, 'start')}><strong>{label(id)}</strong><span class="muted small">{className(id)}{racers.get(id) ? ` · ${racers.get(id)?.club}` : ''}</span></button>
              <div class="btns">
                {#if i > 0}<button class="btn small" title="Flytta först i kön" onclick={() => send({ a: 'move', racerId: id, to: 0 })}>⤒ Först</button>{/if}
                {#if i < a.queue.length - 1}<button class="btn small" title="Flytta sist i kön" onclick={() => send({ a: 'move', racerId: id, to: a!.queue.length })}>⤓ Sist</button>{/if}
                <button class="btn small" onclick={() => send({ a: 'dns', racerId: id })}>{isForerunner(id) ? 'Ta bort' : 'DNS'}</button>
                <button class="btn small" onclick={() => (sel = { id, run })}>Mer</button>
              </div>
            </li>
          {:else}
            <li class="muted">Startkön är tom.</li>
          {/each}
          {#if a.queue.length > 12}<li class="more"><button class="btn small" onclick={() => (showAll = !showAll)}>{showAll ? 'Visa bara de 12 första' : `Visa alla (${a.queue.length - 12} till)`}</button></li>{/if}
        </ol>
      </section>

      <section class="col course" style="--logo: url({logo})">
        <h2>I banan</h2>
        <p class="muted small">Nästa målimpuls går till den som varit längst i banan (överst).</p>
        <ol class="list">
          {#each a.course as id (id)}
            {@const r = rideOf(a, run, id)}
            <li class:picked={pick?.id === id && pick.where === 'course'} in:slideIn={{ key: id }} out:slideOut={{ key: id }} animate:flip={{ duration: 250 }}>
              <button class="who pickr" aria-pressed={pick?.id === id && pick.where === 'course'} title="Markera för att koppla en oparad mål- eller mellantid" onclick={() => togglePick(id, 'course')}><strong>{label(id)}</strong><span class="muted small">{className(id)}</span></button>
              <div class="big num">{rolling(r?.startUs)}</div>
              {#if inter.length}<div class="small tabular">{#each inter as x}<span class="split">M{x.k + 1} {splitUs(r, x.k) !== null ? timeSv(splitUs(r, x.k)!) : '—'}</span>{/each}</div>{/if}
              <div class="btns">
                <button class="btn small" onclick={() => send({ a: 'dnf', racerId: id })}>DNF</button>
                <button class="btn small" onclick={() => send({ a: 'back', racerId: id })}>Tillbaka till start</button>
                <button class="btn small" onclick={() => (sel = { id, run })}>Mer</button>
              </div>
            </li>
          {:else}
            <li class="muted">Ingen i banan.</li>
          {/each}
        </ol>
      </section>

      <section class="col">
        <div class="chead"><h2>Mål</h2>{@render lockBtn('finish')}</div>
        {#if a.locked.finish}<div class="lockednote">Målet är spärrat. Målimpulser blir oparade och ingen går i mål.</div>{/if}
        <p class="muted small">Senast klar överst. Klicka på en åkare för att flytta tillbaka till banan eller start.</p>
        <ol class="list">
          {#each doneList as d, i (d.run + d.racerId)}
            {@const r = rideOf(a, d.run, d.racerId)}
            {@const st = statusText(r)}
            <li class:fresh={i === 0} in:slideIn={{ key: d.racerId }} out:slideOut={{ key: d.racerId }} animate:flip={{ duration: 250 }}>
              <button class="pick" onclick={() => (sel = { id: d.racerId, run: d.run })} aria-pressed={sel?.id === d.racerId && sel?.run === d.run}>
                <span class="who"><strong>{label(d.racerId)}</strong><span class="muted small">{className(d.racerId)}{d.run !== run ? ` · åk ${d.run}` : ''}</span></span>
                <span class="res">
                  {#if st}<strong class="st">{st}</strong>{:else if runTimeUs(r) !== null}<strong class="num">{timeSv(runTimeUs(r)!)}</strong>{#if d.run === run && placeInRun.get(d.racerId)}<span class="muted small"> ({placeInRun.get(d.racerId)})</span>{/if}{/if}
                  {#if r?.manualUs !== undefined}<span class="muted small"> hand</span>{/if}
                </span>
              </button>
              {#if sel?.id === d.racerId && sel.run === d.run && d.run === run}
                <div class="btns">
                  {#if r?.startUs !== undefined && r.status !== 'DNS'}<button class="btn small" onclick={() => backFromFinish(d.racerId, 'toCourse')}>Tillbaka till banan</button>{/if}
                  <button class="btn small" onclick={() => backFromFinish(d.racerId, 'back')}>Tillbaka till start</button>
                </div>
              {/if}
            </li>
          {:else}
            <li class="muted">Ingen i mål ännu.</li>
          {/each}
        </ol>
      </section>
      {@render unpairedCol('finish')}
    </div>

    {#if sel && selRide}
      <section class="card sel" aria-label="Handgrepp">
        <div class="row between"><h2>{label(sel.id)} · åk {sel.run}</h2><button class="btn small" onclick={() => (sel = null)}>Stäng</button></div>
        <p class="muted small">{className(sel.id)} · {racers.get(sel.id)?.club} ·
          {selRide.place === 'start' ? 'i startkön' : selRide.place === 'course' ? 'i banan' : statusText(selRide) || (runTimeUs(selRide) !== null ? `åktid ${timeSv(runTimeUs(selRide)!)}` : 'klar')}
          {#if selRide.startUs !== undefined} · start {timeOfDay(selRide.startUs, 2)}{/if}{#if selRide.finishUs !== undefined} · mål {timeOfDay(selRide.finishUs, 2)}{/if}</p>
        <div class="row">
          {#if selRide.place !== 'start'}
            <label>DSQ, port eller orsak<input bind:value={dsqText} placeholder="t.ex. Port 12" /></label>
            <button class="btn small" disabled={!dsqText.trim()} onclick={dsq}>Sätt DSQ</button>
          {/if}
          {#if selRide.place === 'done' && (selRide.dsqReason !== undefined || selRide.status === 'DNF' || selRide.status === 'DNS')}
            <button class="btn small" onclick={async () => { if (await send({ a: 'clear', racerId: sel!.id, run: sel!.run })) sel = null; }}>Ångra {selRide.dsqReason !== undefined ? 'DSQ' : selRide.status}</button>
          {/if}
        </div>
        {#if sel.run === run}
          <div class="row">
            <label>Handtid (åktid)<input bind:value={manualText} placeholder="45,12" /></label>
            <button class="btn small" disabled={!manualText.trim()} onclick={manual}>Spara handtid</button>
            {#if selRide.place !== 'start'}
              <button class="btn small" onclick={async () => { if (await send({ a: 'rerun', racerId: sel!.id })) sel = null; }}>Omåk (sist i startkön)</button>
            {/if}
          </div>
          {#if selRide.place === 'done' && selRide.finishUs !== undefined}
            <div class="row">
              <label>Byt måltid med<select bind:value={swapWith}><option value="">Välj</option>
                {#each [...a.done].reverse().filter(d => d.run === run && d.racerId !== sel!.id).slice(0, 10) as d}<option value={d.racerId}>{label(d.racerId)}</option>{/each}</select></label>
              <button class="btn small" disabled={!swapWith} onclick={async () => { if (await send({ a: 'swap', racerA: sel!.id, racerB: swapWith })) sel = null; }}>Byt</button>
            </div>
          {/if}
        {/if}
        <p class="muted small">Appen sätter aldrig DNF själv. Omåk stryker tiderna och lägger åkaren sist i startkön.</p>
      </section>
    {/if}
  {/if}
</main>

<style>
  main { padding: 20px 24px; max-width: 1900px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
  h1 { font-size: 26px; }
  h2 { font-size: 18px; }
  .skylt { margin-left: auto; display: flex; align-items: center; gap: 8px; }
  .skylt :global(.modes) { margin: 0; }
  .top { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
  .cols { display: grid; grid-template-columns: minmax(0, .75fr) repeat(3, minmax(0, 1fr)) minmax(0, .75fr); gap: 12px; }
  .foreband { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; background: #5b21b6; color: #fff; border-radius: 12px; padding: 14px 18px; font-size: 18px; animation: pulse 2s ease-in-out infinite; }
  .foreband > strong:first-child { font-size: 24px; letter-spacing: .04em; }
  .foreband .btn { margin-left: auto; }
  @keyframes pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(91, 33, 182, .5); } 50% { box-shadow: 0 0 0 8px rgba(91, 33, 182, 0); } }
  @media (prefers-reduced-motion: reduce) { .foreband { animation: none; } }
  .foreon { border: 2px solid #5b21b6; color: #5b21b6; }
  .list.waiting { opacity: .45; }
  .forelocks { display: flex; gap: 6px; margin-left: auto; }
  .forelocks + .btn { margin-left: 0; }
  .hbtns { display: flex; gap: 6px; }
  .chead { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .lock.on { background: var(--red); color: #fff; border-color: var(--red); }
  .lockednote { background: #fdecef; color: var(--red-ink); border: 1px solid var(--red); border-radius: 8px; padding: 6px 10px; font-size: 14px; font-weight: 600; }
  .unp { background: var(--bg-2); }
  .unp.has { border-color: var(--warn); background: var(--warn-bg); }
  .unp.target { border: 2px solid var(--blue); background: #eef4ff; }
  .pickhint { margin: 0; font-size: 14px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .list > li.picked { outline: 3px solid var(--blue); outline-offset: -1px; background: #eef4ff; }
  .pickr { all: unset; cursor: pointer; box-sizing: border-box; border-radius: 6px; flex: 1 1 auto; padding: 2px 4px; margin: -2px -4px; }
  .unp .chead .btn { white-space: nowrap; }
  .pickr:hover { background: rgb(0 0 0 / .04); }
  .pickr:focus-visible { outline: 2px solid var(--ink); }
  .del { all: unset; cursor: pointer; padding: 3px 8px; border-radius: 8px; color: var(--muted); font-size: 14px; }
  .del:hover { background: #fdecef; color: var(--red-ink); }
  .del:focus-visible { outline: 2px solid var(--ink); }
  .go { margin-left: auto; font-size: 13px; font-weight: 700; color: var(--blue); }
  @media (max-width: 1200px) { .cols { grid-template-columns: 1fr; } }
  .col { border: 1px solid var(--line); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  /* Banan: ljusgrå med klubbens logga svagt i bakgrunden. */
  .col.course { background: #eceff3; position: relative; isolation: isolate; }
  .col.course::before { content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none;
    background: var(--logo) no-repeat center 260px / min(75%, 240px); opacity: .13; filter: grayscale(1); }
  .col.course .list > li { background: rgb(255 255 255 / .6); backdrop-filter: blur(1px); }
  /* Senaste målgången blinkar till. */
  .list > li.fresh { animation: arrive 1.6s ease-out; }
  @keyframes arrive { 0% { background: #fde68a; box-shadow: 0 0 0 3px #fbbf24; } 100% { background: transparent; box-shadow: 0 0 0 0 transparent; } }
  @media (prefers-reduced-motion: reduce) { .list > li.fresh { animation: none; } }
  .list { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  .list > li { border: 1px solid var(--line-2); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 4px; }
  .list > li.ut { padding: 0; gap: 0; flex-direction: row; align-items: center; }
  .utime { all: unset; box-sizing: border-box; cursor: pointer; display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; padding: 3px 8px; border-radius: 8px; }
  .utime:disabled { cursor: default; }
  .utime:not(:disabled):hover { background: #dbe7ff; }
  .utime:focus-visible { outline: 2px solid var(--ink); outline-offset: -2px; }
  .list.unpl { gap: 3px; }
  .list > li.first { border: 2px solid var(--ink); }
  .list > li.more { border: none; padding: 2px 0; align-items: center; }
  .list > li.q { flex-direction: row; justify-content: space-between; align-items: center; gap: 8px; padding: 6px 10px; }
  .list > li.q .btns { flex-wrap: nowrap; margin-left: auto; }
  .list > li.q { cursor: grab; }
  .list > li.q.dragging { opacity: .4; }
  .list > li.q.over { box-shadow: 0 -3px 0 0 var(--blue); }
  .list > li.q.over.below { box-shadow: 0 3px 0 0 var(--blue); }
  .grip { color: var(--muted); font-size: 18px; line-height: 1; user-select: none; }
  .who { display: flex; flex-direction: column; min-width: 0; }
  .btns { display: flex; gap: 6px; flex-wrap: wrap; }
  .big { font-size: 34px; line-height: 1.1; }
  .split { margin-right: 12px; }
  .pick { all: unset; cursor: pointer; display: flex; justify-content: space-between; gap: 8px; align-items: center; width: 100%; }
  .pick[aria-pressed='true'] { outline: 2px solid var(--blue); outline-offset: 6px; border-radius: 4px; }
  .res { white-space: nowrap; }
  .res .num { font-size: 20px; }
  .st { color: var(--red-ink); }
  .tag { font-size: 13px; font-weight: 700; padding: 2px 10px; border-radius: 999px; background: #fff; border: 1px solid var(--line); }
  .row { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; margin: 6px 0; }
  .row.between { justify-content: space-between; align-items: center; }
  .sel { border: 2px solid var(--blue); position: sticky; bottom: 0; background: #fff; }
  .small { font-size: 14px; }
</style>
