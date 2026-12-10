<script lang="ts">
  import type { Status } from '@psl/core';
  import type { Lane, ScheduledRun as Slot } from '@psl/psl';
  import { getHeat, heatId, roundCount } from '@psl/psl';
  import type { Finished } from '@psl/server';
  import type { Connection } from '../lib/conn.svelte';
  import { laneLabel, racerName, resultText, timeOfDay, secSv } from '../lib/format';
  import { bracketOf, classNameOf, multiClass, progress, racerById } from '../lib/classes';
  import HeatStrip from '../components/HeatStrip.svelte';
  import { carryOver, carryText, emptyLane, outcome, run2Total, winLabel } from '../lib/outcome';
  import Readout from '../components/Readout.svelte';
  import DisplayControl from '../components/DisplayControl.svelte';
  import MiniDisplay from '../components/MiniDisplay.svelte';
  import { prefs } from '../lib/prefs.svelte';
  import SimBar from '../components/SimBar.svelte';

  let { conn }: { conn: Connection } = $props();

  const s = $derived(conn.state);
  const cur = $derived(s?.current ?? null);
  const out = $derived(outcome(s));
  const carry = $derived(carryOver(s));
  const empty = $derived(emptyLane(s));
  const b = $derived(cur ? bracketOf(s, cur.slot.classId) : null);
  const hasComp = $derived((s?.classes.length ?? 0) > 0);
  const v = $derived(cur?.view ?? null);
  const busy = $derived(!!v && v.phase !== 'idle');

  const statuses: Status[] = ['OK', 'DNF', 'DSQ', 'DNS'];
  const laneColor = { red: 'var(--red)', blue: 'var(--blue)' } as const;

  let manualFor = $state<Lane | null>(null);
  let manualText = $state('');

  function heatText(slot: Slot): string {
    return `Heat ${slot.heatNo}${multiClass(s) ? ` · ${classNameOf(s, slot.classId)}` : ''} · åk ${slot.runIndex + 1}`;
  }
  function lanesOf(slot: Slot): { red: string; blue: string } {
    const b = bracketOf(s, slot.classId);
    if (!b) return { red: '', blue: '' };
    const h = getHeat(b, slot.heatId);
    const top = racerName(b, h.top, 'short'), bottom = h.solo ? 'Ensamåk' : racerName(b, h.bottom, 'short');
    const first = h.laneSwap ? { red: bottom, blue: top } : { red: top, blue: bottom };
    if (slot.runIndex === 0) return first;
    const r1 = h.runs[0];
    return r1 ? { red: racerName(b, r1.blue, 'short'), blue: racerName(b, r1.red, 'short') } : { red: first.blue, blue: first.red };
  }

  const heading = $derived.by(() => {
    if (!cur) return null;
    return {
      title: `Heat ${cur.slot.heatNo}`,
      of: progress(s),
      info: [multiClass(s) ? cur.className : '', cur.heatLabel, empty ? 'Ensamåk, åk 2 utgår' : ''].filter(Boolean).join(' · '),
    };
  });

  const queue = $derived([...(s?.upcoming ?? [])].slice(0, 4).reverse());

  async function run(fn: () => Promise<void>) { try { await fn(); } catch { /* visas via conn.error */ } }
  const arm = () => run(() => conn.send({ t: 'arm' }));
  const confirm = () => run(() => conn.send({ t: 'confirm' }));
  const back = () => run(() => conn.send({ t: 'reset' }));
  const swap = () => cur && run(() => conn.send({ t: 'swapLanes', classId: cur.slot.classId, heatId: cur.slot.heatId }));
  const pick = (sl: Slot) => run(() => conn.send({ t: 'select', classId: sl.classId, heatId: sl.heatId, runIndex: sl.runIndex }));
  const status = (lane: Lane, st: Status) => run(() => conn.send({ t: 'status', lane, status: st }));
  const assign = (id: string, lane: Lane) => run(() => conn.send({ t: 'assign', unpairedId: id, lane }));
  const discard = (id?: string) => run(() => conn.send(id ? { t: 'discard', unpairedId: id } : { t: 'discard' }));
  let marked = $state<string | null>(null);
  const recentKey = (f: Finished) => `${f.classId}/${f.heatId}/${f.runIndex}`;
  const rerun = (f: Finished) => run(async () => {
    await conn.send({ t: 'rerun', classId: f.classId, heatId: f.heatId, runIndex: f.runIndex });
    marked = null;
  });
  /** Vad mer som händer om åket körs om. */
  function rerunWarnings(f: Finished): string[] {
    const b = bracketOf(s, f.classId);
    if (!b) return [];
    const h = getHeat(b, f.heatId);
    const out: string[] = [];
    if (f.runIndex === 0 && h.runs[1]) out.push('Åk 2 är redan kört och körs också om, eftersom påslaget från åk 1 kan ändras.');
    if (h.winner) {
      const r = roundCount(b.size);
      const next = !h.bronze && h.round + 1 < r ? getHeat(b, heatId(h.round + 1, h.index >> 1)) : null;
      if (next?.runs[0]) out.push('Nästa match har redan börjat. Kör om den först.');
      else if (next) out.push(`${racerName(b, h.winner, 'short')} tas bort från nästa match tills matchen är avgjord igen.`);
    }
    return out;
  }
  const undo = (classId: string, heatId: string) => run(() => conn.send({ t: 'undo', classId, heatId }));
  let jury = $state<Lane | null>(null);
  const confirmJury = () => jury && run(() => conn.send({ t: 'confirm', juryWinner: jury! }));

  /** Manuell måltid som klockslag HH:MM:SS.ffff, samma dygn som klockan. */
  function submitManual() {
    if (!manualFor) return;
    const m = /^(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d{1,6}))?$/.exec(manualText.trim());
    if (!m) { conn.error = 'Skriv tiden som TT:MM:SS,dddd'; return; }
    const ref = conn.clockNowUs() ?? v?.referenceUs ?? null;
    if (ref === null) { conn.error = 'Klockans datum är okänt ännu; vänta på en första impuls'; return; }
    const day = Math.floor(ref / 86_400_000_000) * 86_400_000_000;
    const us = ((+m[1]! * 60 + +m[2]!) * 60 + +m[3]!) * 1e6 + Number(((m[4] ?? '') + '000000').slice(0, 6));
    const lane = manualFor;
    run(async () => { await conn.send({ t: 'manualFinish', lane, stampUs: day + us }); manualFor = null; manualText = ''; });
  }

  function onKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    if (e.key === 'F2') { e.preventDefault(); arm(); }
    else if (e.key === 'Enter') { e.preventDefault(); confirm(); }
    else if (e.key.toLowerCase() === 'b' && !busy) swap();
  }
  /** Kanalernas namn för klocksimuleringen. */
  const simLabels = $derived.by(() => {
    const l: Record<number, string> = {};
    if (!s) return l;
    if (s.channels.start) l[s.channels.start] = 'Start';
    l[s.channels.red] = 'Mål röd'; l[s.channels.blue] = 'Mål blå';
    return l;
  });
  /** Högst 20 oparade tider visas, senaste först (Hampus 2026-12-10). Alla finns i klockloggen. */
  const MAX_UNPAIRED = 20;
  const unpairedShown = $derived([...(s?.unpaired ?? [])].reverse().slice(0, MAX_UNPAIRED));
  const needsJury = $derived(conn.error?.startsWith('Juryns beslut') ?? false);
</script>

<svelte:window onkeydown={onKey} />

{#if !s}
  <p class="pad">Ansluter till servern…</p>
{:else if !hasComp}
  <p class="pad">Ingen startlista inläst. <a href="#/anmalda">Läs in anmälningarna</a>.</p>
{:else}
{#if conn.simulating}<div class="simwrap"><SimBar {conn} labels={simLabels} /></div>{/if}
<main>
  <section class="track">
    <div class="queue">
      <div class="qhead"><strong>Start · står i kö</strong><span>Längst bak överst</span></div>
      {#each queue as q (q.classId + q.heatId + q.runIndex)}
        {@const l = lanesOf(q)}
        <div class="pair qrow">
          <div class="qcell red"><span class="qname">{l.red}</span><span class="qheat">{heatText(q)}</span></div>
          <div class="qcell blue"><span class="qname">{l.blue}</span>
            <button class="btn small" disabled={busy} onclick={() => pick(q)}>Till start</button></div>
        </div>
      {:else}
        <div class="muted">Ingen kö.</div>
      {/each}
      <div class="gate">Startgrind</div>
    </div>

    {#if cur && heading && b}
      <div class="heading">
        <div><span class="num h1">{heading.title}</span><span class="num of">av {heading.of.total}</span> <span class="num h2">Åk {cur.slot.runIndex + 1}</span>
          <div class="muted small">{heading.of.done} av {heading.of.total} heat klara</div></div>
        <span class="muted">{heading.info} · tidspåslag {secSv(s.penaltyUs)}</span>
      </div>

      <div class="grid2">
        {#each ['red', 'blue'] as const as lane}
          {@const id = cur.lanes[lane]}
          {@const racer = racerById(s, id)}
          {@const res = v ? v[lane] : { status: 'OK' as Status }}
          {@const rt0 = v ? resultText(v[lane], v[lane === 'red' ? 'blue' : 'red']) : { text: '—', tone: 'none' }}
          {@const tot = v ? run2Total(out, carry, lane, v) : null}
          {@const rt = tot ? { text: tot.big, tone: tot.tone } : rt0}
          {@const wl = winLabel(out, lane, cur.slot.runIndex)}
          {@const framed = cur.slot.runIndex === 1 && out.heatWinner ? out.heatWinner === lane : out.runWinner === lane}
          {#if empty === lane}
          <article class="lane emptylane">
            <div class="lanehead" style:background={laneColor[lane]}><span>{laneLabel[lane]}</span><span>{lane === 'red' ? 'vänster' : 'höger'}</span></div>
            <div class="lanebody"><div class="name">Ingen åkare</div>
              <div class="muted">Ensamåk: motståndare saknas. Åkaren i andra banan åker åk 1 ensam och går vidare. Åk 2 utgår (618.10).</div></div>
          </article>
          {:else}
          <article class="lane" class:winner={framed}>
            <div class="lanehead" style:background={laneColor[lane]}><span>{laneLabel[lane]}</span>
              {#if framed}<span class="badge">✓ {wl}</span>{:else}<span>{lane === 'red' ? 'vänster' : 'höger'}</span>{/if}</div>
            <div class="lanebody">
              <div class="who">
                <div class="num bib" style:color={laneColor[lane]}>{racer?.bib}</div>
                <div><div class="name">{racerName(b, id)}</div><div class="muted">{racer?.club}</div></div>
              </div>
              {#if carry}<div class="carry" class:has={carry[lane] > 0}>{carryText(carry, lane)}</div>{/if}
              <div class="statusrow" role="group" aria-label="Status {laneLabel[lane]}">
                {#each statuses as st}
                  <button class="stbtn" aria-pressed={res.status === st} disabled={!busy}
                    style:--c={laneColor[lane]} onclick={() => status(lane, st)}>{st}</button>
                {/each}
                <button class="stbtn" disabled={!busy} onclick={() => { manualFor = lane; manualText = ''; }}>Manuell tid</button>
              </div>
              {#if manualFor === lane}
                <form class="manual" onsubmit={e => { e.preventDefault(); submitManual(); }}>
                  <label>Måltid (klockslag)<input bind:value={manualText} placeholder="12:34:56,1234" inputmode="decimal" /></label>
                  <button class="btn primary small" type="submit">Spara</button>
                  <button class="btn small" type="button" onclick={() => (manualFor = null)}>Avbryt</button>
                </form>
              {/if}
              <div class="times" class:wintimes={framed}>
                <div><div class="muted small">Måltid (klocka){res.manual ? ' · rättad' : ''}</div>
                  <div class="tabular">{res.finishUs !== undefined ? timeOfDay(res.finishUs) : '—'}</div></div>
                <div class="right"><div class="muted small">{wl || (tot ? 'Efter, sammanlagt' : rt.tone === 'lose' ? 'Efter' : rt.tone === 'status' ? 'Status' : '')}</div>
                  <div class="num res {rt.tone}">{rt.text === '—' && busy ? 'I banan' : rt.text}</div>
                  {#if tot}<div class="small detail">{tot.detail}</div>{/if}</div>
              </div>
            </div>
          </article>
          {/if}
        {/each}
      </div>
      {#if carry && v}
        {@const nm = (l: Lane) => `${l === 'red' ? 'Röd' : 'Blå'} · ${racerById(s, cur.lanes[l])?.bib ?? ''} ${racerById(s, cur.lanes[l])?.lastName ?? ''}`}
        <HeatStrip {carry} {out} view={v} names={{ red: nm('red'), blue: nm('blue') }} />
      {/if}

      <Readout {conn} />

      {#if conn.error}
        <div class="note" role="alert">{conn.error}
          {#if needsJury}
            <div class="jury">
              Vem kom längst i banan?
              <button class="btn red small" onclick={() => { jury = 'red'; confirmJury(); }}>Röd</button>
              <button class="btn blue small" onclick={() => { jury = 'blue'; confirmJury(); }}>Blå</button>
            </div>
          {/if}
        </div>
      {/if}

      <div class="actions">
        <button class="btn go" onclick={arm} disabled={busy}>Tidtagning redo (F2)</button>
        <button class="btn primary" onclick={confirm} disabled={v?.phase !== 'both-finished'}>Bekräfta åk (Enter)</button>
        <button class="btn" onclick={swap} disabled={busy || cur.slot.runIndex === 1}>Byt bana (B)</button>
        <button class="btn" onclick={back} disabled={!busy}>Tillbaka till start</button>
      </div>
    {:else}
      <div class="card">Alla åk är klara. Se <a href="#/live">resultatet</a>.</div>
    {/if}

    <div class="finish">
      <div class="gate">Mållinje</div>
      <strong class="muted small">Senast i mål · nyast överst · <a href="#/tavlingar">gå tillbaka till en känd punkt</a></strong>
      {#each s.recent as f, i (f.classId + f.heatId + f.runIndex + (f.voided ? 'v' : '') + i)}
        {@const rr = resultText(f.red.result, f.blue.result)}
        {@const br = resultText(f.blue.result, f.red.result)}
        {@const key = recentKey(f)}
        <div class="fin" class:voided={f.voided} class:marked={marked === key}>
          <div class="muted small">Heat {f.heatNo} · {multiClass(s) ? `${f.className} · ` : ''}{f.heatLabel} · åk {f.runIndex + 1}
            {#if f.voided}<strong class="omkort">Omkört, gäller inte</strong>{/if}
            {#if i === 0 && !busy && !f.voided}<button class="link" onclick={() => undo(f.classId, f.heatId)}>Ångra</button>{/if}</div>
          <button class="pair finpick" disabled={f.voided} aria-pressed={marked === key} title="Markera för att köra om"
            onclick={() => (marked = marked === key ? null : key)}>
            <div class="frow red"><span>{f.red.racerId ? racerName(bracketOf(s, f.classId), f.red.racerId, 'short') : 'Ensamåk'}</span><strong class="tabular {rr.tone}">{f.red.racerId ? rr.text : ''}</strong></div>
            <div class="frow blue"><span>{f.blue.racerId ? racerName(bracketOf(s, f.classId), f.blue.racerId, 'short') : 'Ensamåk'}</span><strong class="tabular {br.tone}">{f.blue.racerId ? br.text : ''}</strong></div>
          </button>
          {#if marked === key && !f.voided}
            {@const w = rerunWarnings(f)}
            <div class="rerun" role="group" aria-label="Kör om">
              <div><strong>Kör om heat {f.heatNo} (åk {f.runIndex + 1})?</strong> Tiderna stryks (de finns kvar i loggen) och åket flyttas till start.
                {#each w as line}<div class="small">{line}</div>{/each}</div>
              <div class="row">
                <button class="btn primary small" disabled={busy} onclick={() => rerun(f)}>Kör om</button>
                <button class="btn small" onclick={() => (marked = null)}>Avbryt</button>
              </div>
              {#if busy}<div class="small muted">Backa aktuellt åk till start först.</div>{/if}
            </div>
          {/if}
        </div>
      {:else}
        <div class="muted">Inga bekräftade åk ännu.</div>
      {/each}
    </div>
  </section>

  <aside>
    <div class="card">
      <div class="row"><h2>Oparade tider{s.unpaired.length ? ` (${s.unpaired.length})` : ''}</h2>
        {#if s.unpaired.length > 1}<button class="btn small" onclick={() => discard()}>Rensa alla</button>{/if}</div>
      <p class="muted small">Impulser som inte hör till något åk. Tilldela en till en bana för att rätta en måltid.
        Högst {MAX_UNPAIRED} sparas, de äldsta släpps. Alla tider finns i klockloggen.</p>
      {#each unpairedShown as u (u.id)}
        <div class="unp">
          <div class="row"><strong class="tabular">{timeOfDay(u.stampUs)}</strong>
            <span style:color={u.lane ? laneColor[u.lane] : 'var(--muted)'}>{u.lane ? `${u.lane === 'red' ? 'Röd' : 'Blå'} mål` : u.manual ? 'Manuell' : `Kanal ${u.channel}`}</span></div>
          <div class="row">
            <button class="btn red small" disabled={!busy} onclick={() => assign(u.id, 'red')}>Till röd</button>
            <button class="btn blue small" disabled={!busy} onclick={() => assign(u.id, 'blue')}>Till blå</button>
            <button class="btn small" onclick={() => discard(u.id)} aria-label="Radera tiden {timeOfDay(u.stampUs)}">Radera</button>
          </div>
        </div>
      {:else}
        <div class="muted small">Inga oparade tider.</div>
      {/each}
    </div>
    {#if conn.displayConfig?.enabled || prefs.displayInTiming}
      <div class="card small"><h2>Skylten</h2><DisplayControl {conn} preview={false} /><MiniDisplay {conn} /></div>
    {/if}
    <div class="card small">
      <h2>Klockan</h2>
      <p>{conn.bridge?.description ?? 'Ingen brygga ansluten'}</p>
      {#if conn.bridge?.message}<p class="muted">{conn.bridge.message}</p>{/if}
      {#if conn.bridge?.missing?.length}<p class="note">Saknade löpnummer: {conn.bridge.missing.join(', ')}</p>{/if}
      <p class="muted">Kanaler: start {s.channels.start ?? '–'}, röd {s.channels.red}, blå {s.channels.blue}</p>
    </div>
  </aside>
</main>
{/if}

<style>
  .pad { padding: 24px; }
  .simwrap { max-width: 1440px; margin: 0 auto; padding: 16px 24px 0; }
  main { max-width: 1440px; margin: 0 auto; padding: 24px; display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
  .track { flex: 999 1 720px; min-width: 0; display: flex; flex-direction: column; gap: 20px; }
  aside { flex: 1 1 300px; min-width: 0; display: flex; flex-direction: column; gap: 20px; }
  aside h2 { font-size: 18px; margin-bottom: 4px; }
  .small { font-size: 14px; }
  .queue, .finish { display: flex; flex-direction: column; gap: 6px; }
  .qhead { display: flex; justify-content: space-between; font-size: 14px; color: var(--muted); }
  .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 16px; }
  .qcell { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 6px 0 12px; background: var(--bg-2); border-radius: 8px; font-size: 15px; }
  .qcell.red, .frow.red { border-left: 4px solid var(--red); }
  .qcell.blue, .frow.blue { border-left: 4px solid var(--blue); }
  .qname { font-weight: 600; }
  .qheat { margin-left: auto; font-size: 13px; color: var(--muted); white-space: nowrap; }
  .qcell .btn { margin-left: auto; }
  .heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 16px; padding: 10px 16px; border: 2px solid var(--ink); border-radius: 12px; }
  .of { font-size: 24px; color: var(--ink-2); margin-left: 8px; }
  .h1 { font-size: 40px; line-height: 1; } .h2 { font-size: 28px; color: var(--ink-2); margin-left: 10px; }
  .lane { border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
  .lane.emptylane { border-style: dashed; opacity: .75; }
  .lanehead { color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; font-weight: 600; }
  .lanebody { padding: 16px; display: flex; flex-direction: column; gap: 14px; }
  .who { display: flex; gap: 16px; align-items: center; }
  .bib { font-size: 56px; line-height: 1; min-width: 72px; }
  .name { font-size: 22px; font-weight: 700; line-height: 1.15; }
  .statusrow { display: flex; gap: 8px; flex-wrap: wrap; }
  .stbtn { min-height: 44px; min-width: 64px; padding: 0 12px; border-radius: 8px; font-size: 15px; font-weight: 600; border: 1px solid #b8c0cc; background: #fff; }
  .stbtn[aria-pressed='true'] { background: var(--c); border-color: var(--c); color: #fff; }
  .manual { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; }
  .times { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; border-top: 1px solid var(--line-2); padding-top: 12px; }
  .right { text-align: right; }
  .res { font-size: 40px; line-height: 1; white-space: nowrap; }
  .carry { align-self: flex-start; font-weight: 700; font-size: 15px; padding: 4px 12px; border-radius: 999px; background: var(--line-2); color: var(--ink-2); }
  .carry.has { background: #fff4d6; color: #8a5a00; border: 1px solid #f0c75e; }
  .detail { color: var(--ink-2); margin-top: 4px; font-variant-numeric: tabular-nums; }
  .lane.winner { border: 4px solid var(--green); box-shadow: 0 0 0 3px #c9efd8; }
  .badge { background: #fff; color: var(--green); border-radius: 999px; padding: 1px 12px; font-weight: 800; letter-spacing: .02em; }
  .wintimes { background: #e8f8ee; margin: 0 -16px -16px; padding: 12px 16px 16px; border-top-color: #bfe8cf; }
  .wintimes .muted { color: var(--green); font-weight: 700; }
  .win { color: var(--green); } .status { color: var(--amber); } .none { color: var(--muted); }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; }
  .jury { display: flex; gap: 8px; align-items: center; margin-top: 8px; }
  .fin { display: flex; flex-direction: column; gap: 4px; }
  .finpick { all: unset; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 16px; cursor: pointer; border-radius: 10px; }
  .finpick:focus-visible { outline: 3px solid var(--blue); outline-offset: 2px; }
  .fin.marked .finpick { box-shadow: 0 0 0 3px #f0c75e; }
  .fin.voided .finpick { cursor: default; opacity: .5; text-decoration: line-through; }
  .omkort { color: #8a5a00; margin-left: 8px; }
  .rerun .row { justify-content: flex-start; } .rerun .row .btn { flex: 0 0 auto; }
  .rerun { background: #fff4d6; border: 1px solid #f0c75e; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
  .frow { display: flex; justify-content: space-between; align-items: center; gap: 10px; min-height: 40px; padding: 0 12px; border: 1px solid var(--line-2); border-radius: 8px; font-size: 15px; }
  .link { background: none; border: 0; color: var(--blue); text-decoration: underline; font-size: 13px; margin-left: 8px; }
  .unp { padding: 10px 0; border-top: 1px solid var(--line-2); display: flex; flex-direction: column; gap: 6px; }
  .row { display: flex; justify-content: space-between; gap: 8px; }
  .row .btn { flex: 1; }
</style>
