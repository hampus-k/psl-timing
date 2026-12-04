<script lang="ts">
  import { DEFAULT_PLAN, formatClock, formatInterval, getHeat, parseClock, parseInterval, planRows, planStatus, roundCount, type PlanConfig, type ScheduledRun } from '@psl/core';
  import PrintLogo from '../components/PrintLogo.svelte';
  import { metaLine, openInfo } from '../lib/meta';
  import { bracketOf, multiClass, slotLabel } from '../lib/classes';
  import type { Connection } from '../lib/conn.svelte';

  /*
   * Tidsschema: ungefärliga hålltider för åkare och personal, och var vi är
   * just nu jämfört med planen. Planen sparas i tävlingen (operatören ändrar).
   */
  let { conn }: { conn: Connection } = $props();
  const s = $derived(conn.state);
  const plan = $derived<PlanConfig>(s?.plan ?? DEFAULT_PLAN);
  const canEdit = $derived(conn.role === 'operator' && !s?.readonly);

  const LEVELS: Record<number, string> = { 1: 'finalerna', 2: 'semifinalerna', 3: 'kvartsfinalerna', 4: 'åttondelsfinalerna', 5: 'sextondelsfinalerna' };
  const levelOf = (slot: ScheduledRun) => {
    const b = bracketOf(s, slot.classId);
    if (!b) return 0;
    return roundCount(b.size) - getHeat(b, slot.heatId).round;
  };
  const slots = $derived(s?.schedule ?? []);
  const levels = $derived([...new Set(slots.map(levelOf))].filter(l => l > 0).sort((a, b) => b - a));
  const rows = $derived(planRows(slots, plan, levelOf));
  const planned = $derived(new Map(rows.flatMap(r => (r.kind === 'heat' ? [[r.heatNo, r.at] as const] : []))));

  // Klockan nu, i minuter sedan midnatt.
  const clockOf = (ms: number) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; };
  let now = $state(clockOf(Date.now()));
  $effect(() => { const t = setInterval(() => (now = clockOf(Date.now())), 10_000); return () => clearInterval(t); });

  // Körda heat och när de bekräftades (senaste gällande bekräftelsen).
  const done = $derived.by(() => {
    const m = new Map<number, number>();
    if (!s) return m;
    const when = new Map<number, number>();
    for (const c of s.history) if (c.finished && !c.voided) when.set(c.finished.heatNo, clockOf(c.at));
    for (const r of s.schedule) {
      const h = bracketOf(s, r.classId)?.heats.find(x => x.id === r.heatId);
      if (h?.runs[r.runIndex]) m.set(r.heatNo, when.get(r.heatNo) ?? now);
    }
    return m;
  });
  const status = $derived(planStatus(rows, plan, done, now));
  const late = $derived(Math.round(status.lateMin));
  const started = $derived(done.size > 0);
  const nextPause = $derived(rows.find(r => r.kind === 'pause' && status.next !== null && r.beforeHeat >= status.next));

  const lateText = (m: number) => (Math.abs(m) < 2 ? 'Enligt schemat' : m > 0 ? `${m} min efter schemat` : `${-m} min före schemat`);
  const t = (min: number | null | undefined) => (min === null || min === undefined ? '' : formatClock(min));

  // Lunchen, om den är vald: tid och var i körordningen.
  const lunch = $derived(rows.find((r): r is Extract<typeof r, { kind: 'pause' }> => r.kind === 'pause' && r.type === 'lunch') ?? null);
  const lunchWhereText = $derived.by(() => {
    if (!lunch || !plan.lunchAt) return '';
    const slot = slots.find(x => x.heatNo === lunch.beforeHeat);
    const what = slot ? slotLabel(s, slot) : '';
    return 'level' in plan.lunchAt ? `före ${LEVELS[plan.lunchAt.level] ?? 'omgången'} (heat ${lunch.beforeHeat})` : `före heat ${lunch.beforeHeat}${what ? ` (${what}, åk ${slot!.runIndex + 1})` : ''}`;
  });
  const lunchText = $derived(lunch ? `${t(lunch.at)}–${t(lunch.at + lunch.minutes)}` : '');

  // Hålltider per klass och omgång: första heatet i åk 1 och åk 2.
  const holds = $derived.by(() => {
    const out: { key: string; cls: string; round: string; run1?: ScheduledRun; run2?: ScheduledRun }[] = [];
    const byKey = new Map<string, (typeof out)[number]>();
    for (const r of slots) {
      const b = bracketOf(s, r.classId);
      if (!b) continue;
      const h = getHeat(b, r.heatId);
      const round = h.bronze ? 'Lilla finalen' : roundCount(b.size) - h.round === 1 ? 'Final' : slotLabel(s, r).replace(/^.* · /, '').replace(/, match \d+$/, '');
      const key = `${r.classId}|${round}`;
      let x = byKey.get(key);
      if (!x) { x = { key, cls: s?.classes.find(c => c.id === r.classId)?.name ?? '', round }; byKey.set(key, x); out.push(x); }
      if (r.runIndex === 0) x.run1 ??= r; else x.run2 ??= r;
    }
    return out;
  });

  /** Hålltidsraden som lunchen ligger före. */
  const lunchBeforeHold = $derived(lunch ? holds.find(h => (h.run1?.heatNo ?? Infinity) >= lunch.beforeHeat)?.key ?? null : null);

  // Inställningar.
  let firstStart = $state('10:00');
  let interval = $state('40 s');
  let patrolEvery = $state('0');
  let patrolMinutes = $state('3');
  let lunchMinutes = $state('0');
  let lunchWhere = $state('');
  let lunchHeat = $state('');
  let filled = '';
  $effect(() => {
    const key = JSON.stringify([s?.competitionId, plan]);
    if (!s || filled === key) return;
    filled = key;
    firstStart = plan.firstStart; interval = formatInterval(plan.intervalS);
    patrolEvery = String(plan.patrolEvery); patrolMinutes = String(plan.patrolMinutes);
    lunchMinutes = String(plan.lunchMinutes);
    lunchWhere = !plan.lunchAt ? '' : 'heatNo' in plan.lunchAt ? 'heat' : `level:${plan.lunchAt.level}`;
    lunchHeat = plan.lunchAt && 'heatNo' in plan.lunchAt ? String(plan.lunchAt.heatNo) : '';
  });
  let saved = $state('');
  const int = (x: string) => Number(x.trim() || 0);
  async function save() {
    saved = '';
    const iv = parseInterval(interval);
    if (iv === null) { conn.error = 'Skriv startintervallet som t.ex. 40 s, 1 min 20 s eller 1:20'; return; }
    if (parseClock(firstStart) === null) { conn.error = 'Skriv första start som TT:MM, t.ex. 09:30'; return; }
    const lunchAt = lunchWhere === 'heat' ? { heatNo: int(lunchHeat) } : lunchWhere.startsWith('level:') ? { level: int(lunchWhere.slice(6)) } : null;
    try {
      await conn.send({ t: 'plan', plan: { firstStart, intervalS: iv, patrolEvery: int(patrolEvery), patrolMinutes: int(patrolMinutes), lunchMinutes: lunchAt ? int(lunchMinutes) : 0, lunchAt } });
      saved = 'Sparat.';
    } catch { /* visas */ }
  }
</script>

<main>
  <PrintLogo />
  <div class="head">
    <h1>Tidsschema{#if s?.name}&nbsp;· {s.name}{/if}</h1>
    {#if metaLine(openInfo(conn.library))}<p class="compmeta">{metaLine(openInfo(conn.library))}</p>{/if}
    {#if rows.length}<button class="btn small no-print" onclick={() => window.print()}>Skriv ut</button>{/if}
  </div>

  {#if !s || !slots.length}
    <p class="muted">{s ? 'Stegarna är inte skapade ännu. Tidsschemat räknas fram när körordningen finns.' : 'Ansluter…'}</p>
  {:else}
    <section class="card status no-print" aria-live="polite">
      <div class="big" class:late={late >= 2} class:early={late <= -2}>{started || late >= 2 ? lateText(late) : `Första start ${plan.firstStart}`}</div>
      <div class="facts">
        <div><span class="muted">Klockan</span> {t(now)}</div>
        {#if status.next !== null}
          <div><span class="muted">Nästa heat</span> {status.next} av {slots.length}: planerat {t(planned.get(status.next))}{#if started || late >= 2}, prognos <b>{t(status.forecast.get(status.next))}</b>{/if}</div>
        {:else}
          <div>Alla heat är körda.</div>
        {/if}
        {#if status.lastDone !== null}<div><span class="muted">Senast kört</span> heat {status.lastDone}, klart {t(done.get(status.lastDone))}</div>{/if}
        {#if nextPause && nextPause.kind === 'pause'}
          <div><span class="muted">{nextPause.type === 'lunch' ? 'Lunch' : 'Haspatrull'}</span> {nextPause.minutes} min före heat {nextPause.beforeHeat}: planerat {t(nextPause.at)}{#if started || late >= 2}, prognos <b>{t(nextPause.at + status.lateMin)}</b>{/if}</div>
        {/if}
        <div><span class="muted">Slut</span> planerat {t(status.plannedEnd)}{#if started || late >= 2}, prognos <b>{t(status.forecastEnd)}</b>{/if}</div>
      </div>
      <p class="muted small">Prognosen flyttar återstående heat lika mycket som vi ligger efter eller före just nu. Pauserna antas bli lika långa som planerat.</p>
    </section>
  {/if}

  {#if canEdit}
    <section class="card no-print">
      <h2>Planera</h2>
      <div class="groups">
        <fieldset>
          <legend>Start</legend>
          <label>Första start<input bind:value={firstStart} placeholder="09:30" /></label>
          <label>Startintervall<input bind:value={interval} placeholder="40 s" /></label>
        </fieldset>
        <fieldset>
          <legend>Haspatrull</legend>
          <label>Paus efter var<span class="unit"><input bind:value={patrolEvery} inputmode="numeric" /><span>heat</span></span></label>
          <label>Pausens längd<span class="unit"><input bind:value={patrolMinutes} inputmode="numeric" /><span>min</span></span></label>
        </fieldset>
        <fieldset>
          <legend>Lunch</legend>
          <label>Placering
            <select bind:value={lunchWhere}>
              <option value="">Ingen lunch</option>
              {#each levels as l}<option value={`level:${l}`}>Före {LEVELS[l] ?? `omgång ${l}`}</option>{/each}
              <option value="heat">Före ett visst heat</option>
            </select>
          </label>
          {#if lunchWhere === 'heat'}<label>Heat nr<span class="unit"><input bind:value={lunchHeat} inputmode="numeric" /></span></label>{/if}
          {#if lunchWhere}<label>Längd<span class="unit"><input bind:value={lunchMinutes} inputmode="numeric" /><span>min</span></span></label>{/if}
        </fieldset>
      </div>
      <div class="actions">
        <button class="btn primary" onclick={save}>Spara schemat</button>
        {#if saved}<span class="muted" role="status">{saved}</span>{/if}
      </div>
      <p class="muted small">Startintervallet är tiden från ett heat till nästa (ett heat = ett åk). Haspatrull 0 = inga pauser; pausen läggs efter heat {plan.patrolEvery || 'N'}, {plan.patrolEvery ? plan.patrolEvery * 2 : '2N'} … Lunchen ersätter en patrullpaus på samma ställe.</p>
    </section>
  {/if}

  {#if rows.length}
    <section>
      <h2>Hålltider per klass och omgång</h2>
      <p class="muted small print-only">Ungefärliga tider. Första start {plan.firstStart}, startintervall {formatInterval(plan.intervalS)}{plan.patrolEvery ? `, haspatrull ${plan.patrolMinutes} min var ${plan.patrolEvery}:e heat` : ''}{rows.some(r => r.kind === 'pause' && r.type === 'lunch') ? `, lunch ${plan.lunchMinutes} min` : ''}.</p>
      {#if lunch}
        <p class="lunch-banner"><b>Lunch {lunchText}</b> ({lunch.minutes} min), {lunchWhereText}.{#if (started || late >= 2) && status.next !== null && status.next <= lunch.beforeHeat}<span class="no-print">&nbsp;Prognos {t(lunch.at + status.lateMin)}–{t(lunch.at + lunch.minutes + status.lateMin)}.</span>{/if}</p>
      {/if}
      <table>
        <thead><tr>{#if multiClass(s)}<th>Klass</th>{/if}<th>Omgång</th><th>Åk 1</th><th>Åk 2</th></tr></thead>
        <tbody>
          {#each holds as h (h.key)}
            {#if lunch && h.key === lunchBeforeHold}
              <tr class="lunch"><td colspan={multiClass(s) ? 4 : 3}><b>Lunch {lunchText}</b> ({lunch.minutes} min)</td></tr>
            {/if}
            <tr>
              {#if multiClass(s)}<td>{h.cls}</td>{/if}
              <td>{h.round}</td>
              <td>{#if h.run1}ca <b>{t(planned.get(h.run1.heatNo))}</b> <span class="muted">heat {h.run1.heatNo}</span>{#if status.forecast.has(h.run1.heatNo) && Math.abs(late) >= 2}<span class="fc no-print">&nbsp; prognos {t(status.forecast.get(h.run1.heatNo))}</span>{/if}{/if}</td>
              <td>{#if h.run2}ca <b>{t(planned.get(h.run2.heatNo))}</b> <span class="muted">heat {h.run2.heatNo}</span>{#if status.forecast.has(h.run2.heatNo) && Math.abs(late) >= 2}<span class="fc no-print">&nbsp; prognos {t(status.forecast.get(h.run2.heatNo))}</span>{/if}{:else}<span class="muted">–</span>{/if}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>

    <section class="all">
      <h2>Alla heat</h2>
      <table>
        <thead><tr><th>Heat</th><th>Planerat</th><th class="no-print">Prognos / klart</th><th>Klass och match</th><th>Åk</th></tr></thead>
        <tbody>
          {#each rows as r}
            {#if r.kind === 'pause'}
              <tr class="pause" class:lunch={r.type === 'lunch'}><td></td><td>{t(r.at)}{#if r.type === 'lunch'}–{t(r.at + r.minutes)}{/if}</td><td class="no-print">{#if (started || late >= 2) && status.next !== null && status.next <= r.beforeHeat}{t(r.at + status.lateMin)}{/if}</td><td colspan="2"><b>{r.type === 'lunch' ? 'Lunch' : 'Haspatrull'}</b> {r.minutes} min</td></tr>
            {:else}
              {@const slot = slots.find(x => x.heatNo === r.heatNo)!}
              <tr class:done={done.has(r.heatNo)} class:next={status.next === r.heatNo}>
                <td>{r.heatNo}</td>
                <td>{t(r.at)}</td>
                <td class="no-print">{#if done.has(r.heatNo)}klart {t(done.get(r.heatNo))}{:else if started || late >= 2}{t(status.forecast.get(r.heatNo))}{/if}</td>
                <td>{slotLabel(s, slot)}</td>
                <td>{slot.runIndex + 1}</td>
              </tr>
            {/if}
          {/each}
        </tbody>
      </table>
    </section>
  {/if}
</main>

<style>
  .compmeta { margin: 0; flex-basis: 100%; order: 1; color: var(--ink-2); font-weight: 600; }
  main { max-width: 1100px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; gap: 20px; }
  .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; }
  h1 { font-size: 28px; } h2 { font-size: 20px; margin-bottom: 6px; }
  .small { font-size: 13px; }
  .groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; margin: 10px 0; }
  fieldset { border: 1px solid var(--line-2); border-radius: 10px; padding: 8px 14px 14px; margin: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-content: start; }
  legend { font-weight: 700; padding: 0 6px; }
  fieldset label { display: flex; flex-direction: column; gap: 4px; font-weight: 600; font-size: 14px; min-width: 0; }
  fieldset label:has(select) { grid-column: 1 / -1; }
  fieldset input, fieldset select { width: 100%; box-sizing: border-box; }
  .unit { display: flex; align-items: center; gap: 6px; font-weight: 400; }
  .unit input { width: 5em; flex: none; }
  .actions { display: flex; align-items: center; gap: 12px; margin: 4px 0 8px; }
  .status .big { font-size: 28px; font-weight: 700; color: var(--green); }
  .status .big.late { color: var(--amber); }
  .status .big.early { color: var(--blue); }
  .facts { display: grid; gap: 4px; margin: 8px 0; font-size: 16px; }
  .fc { color: var(--amber); font-size: 13px; }
  tr.pause td { background: var(--bg-2); }
  tr.lunch td { background: #fff3c4; border-top: 2px solid var(--warn); border-bottom: 2px solid var(--warn); font-size: 17px; }
  .lunch-banner { border: 2px solid var(--warn); background: #fff3c4; border-radius: 10px; padding: 10px 14px; font-size: 17px; margin: 4px 0 10px; }
  tr.done td { color: var(--muted); }
  tr.next td { background: var(--warn-bg); font-weight: 600; }
  .print-only { display: none; }
  @media print {
    :global(header), .no-print { display: none !important; }
    .print-only { display: block; }
    main { padding: 0; gap: 10px; }
    th, td { padding: 2px 6px; font-size: 11px; }
    tr.done td { color: inherit; }
    tr.next td { background: none; font-weight: normal; }
    tr.lunch td, .lunch-banner { background: none; font-size: 13px; }
    .all { break-before: page; }
  }
</style>
