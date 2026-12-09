<script lang="ts">
  import { untrack } from 'svelte';
  import { DEFAULT_MIN_FINISH_S, DISCIPLINE_NAME, defaultResultMode, type AlpineChannels, type AlpineClass, type AlpineRacer, type AlpineSetup, type Discipline } from '@psl/alpine';
  import { parseBibSeries, seriesSize } from '@psl/core';
  import type { Connection } from '../../lib/conn.svelte';
  import { importEntryFile, type TaEntry, type TaFile } from '../../lib/entryfile';
  import { disciplineOf, fromEntries, fullName } from '../../lib/alpine';
  import { openInfo } from '../../lib/meta';
  import RacerInfo from '../../components/RacerInfo.svelte';

  let { conn }: { conn: Connection } = $props();
  const a = $derived(conn.state?.alpine ?? null);
  const started = $derived((a?.run ?? 0) > 0);

  /** Utkast som redigeras här och skickas med Spara. Hämtas från servern när inget är ändrat. */
  let draft = $state<AlpineSetup | null>(null);
  let dirty = $state(false);
  $effect(() => {
    const srv = a?.setup;
    if (srv && untrack(() => !dirty)) {
      const d = structuredClone($state.snapshot(srv) as AlpineSetup);
      // Ny tävling: namnet från tävlingslistan.
      if (!d.name) d.name = untrack(() => openInfo(conn.library)?.name ?? '');
      draft = d;
    }
  });
  const edit = (f: (d: AlpineSetup) => void) => { if (!draft) return; f(draft); dirty = true; };

  let channels = $state<AlpineChannels>({ start: 1, inter: [2, 3], finish: 4, minInterS: [0, 0], minFinishS: 5 });
  let chDirty = $state(false);
  $effect(() => { const c = a?.channels; if (c && untrack(() => !chDirty)) channels = { minInterS: [0, 0], minFinishS: DEFAULT_MIN_FINISH_S, ...structuredClone($state.snapshot(c) as AlpineChannels) }; });

  // ── Anmälningsfilen ──
  let file = $state<({ name: string } & TaFile) | null>(null);
  let fileError = $state('');
  let pickDisc = $state<Discipline | ''>('');
  const discCounts = $derived.by(() => {
    const m = new Map<string, number>();
    for (const e of file?.entries ?? []) { const d = disciplineOf(e.discipline) ?? '-'; m.set(d, (m.get(d) ?? 0) + 1); }
    return m;
  });
  const hasDiscColumn = $derived((file?.entries ?? []).some(e => e.discipline));
  const picked = $derived((file?.entries ?? []).filter(e => !hasDiscColumn || disciplineOf(e.discipline) === pickDisc));

  async function onFile(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    fileError = '';
    try {
      const r = await importEntryFile(f, { allDisciplines: true });
      file = { name: f.name, ...r };
      const discs = [...new Set(r.entries.map(e => disciplineOf(e.discipline)).filter((d): d is Discipline => !!d))];
      pickDisc = draft && discs.includes(draft.discipline) ? draft.discipline : discs[0] ?? '';
    } catch (e) { fileError = (e as Error).message; file = null; }
  }
  function useFile() {
    if (!draft || !picked.length) return;
    const { classes, racers } = fromEntries(picked, draft.classes);
    // Tävlingens officiella namn från filen används automatiskt; det går att ändra i fältet Namn.
    const official = file?.competitionName;
    // Tävlingens uppgifter i SSF TA sparas för en framtida resultatfil.
    const ev = file?.event ? $state.snapshot(file.event) : undefined;
    edit(d => { d.classes = classes; d.racers = racers; if (pickDisc) d.discipline = pickDisc; if (official) d.name = official; if (ev) d.ta = ev; else delete d.ta; });
    // XML-filen har också tävlingsdag, plats och arrangör: in i tävlingens uppgifter (ändras under Tävlingar).
    const info = openInfo(conn.library);
    if (info && file && (file.raceDate || file.place || file.organizer)) {
      const det = { date: file.raceDate ?? info.date ?? '', venue: file.place ?? info.venue ?? '', club: file.organizer ?? info.club ?? '' };
      conn.libraryAction({ op: 'details', id: info.id, ...Object.fromEntries(Object.entries(det).filter(([, v]) => v)) }).catch(() => { /* conn.error visas */ });
    }
    file = null;
  }

  // ── Klasser ──
  const count = (id: string) => draft?.racers.filter(r => r.classId === id).length ?? 0;
  const moveClass = (i: number, dir: -1 | 1) => edit(d => {
    const j = i + dir;
    if (j < 0 || j >= d.classes.length) return;
    [d.classes[i], d.classes[j]] = [d.classes[j]!, d.classes[i]!];
  });
  const setClass = (id: string, f: (c: AlpineClass) => void) => edit(d => { const c = d.classes.find(x => x.id === id); if (c) f(c); });

  // ── Åkare ──
  let filter = $state('');
  /** Åkaren vars alla uppgifter visas (klick på namnet). */
  let infoId = $state('');
  const classOrder = $derived(new Map((draft?.classes ?? []).map((c, i) => [c.id, i])));
  const shown = $derived((draft?.racers ?? [])
    .filter(r => !filter || `${r.bib} ${fullName(r)} ${r.club}`.toLowerCase().includes(filter.toLowerCase()))
    .sort((x, y) => (classOrder.get(x.classId) ?? 99) - (classOrder.get(y.classId) ?? 99) || (x.bib || 1e6) - (y.bib || 1e6) || x.lastName.localeCompare(y.lastName, 'sv')));
  const removeRacer = (id: string) => edit(d => { d.racers = d.racers.filter(r => r.id !== id); });
  const strike = (id: string, on: boolean) => edit(d => { const r = d.racers.find(x => x.id === id); if (r) { if (on) r.struck = true; else delete r.struck; } });
  const struckCount = $derived((draft?.racers ?? []).filter(r => r.struck).length);
  const setBib = (id: string, v: string) => edit(d => { const r = d.racers.find(x => x.id === id); if (r) r.bib = Number(v) || 0; });
  let add = $state({ firstName: '', lastName: '', club: '', classId: '' });
  function addRacer(e: Event) {
    e.preventDefault();
    if (!add.lastName.trim() || !add.classId) return;
    edit(d => {
      const r: AlpineRacer = { id: `m${Date.now().toString(36)}`, bib: 0, firstName: add.firstName.trim(), lastName: add.lastName.trim(), club: add.club.trim(), classId: add.classId };
      d.racers.push(r);
    });
    add = { firstName: '', lastName: '', club: add.club, classId: add.classId };
  }
  let newClass = $state('');
  function addClass() {
    const n = newClass.trim();
    if (!n || !draft || draft.classes.some(c => c.name === n)) return;
    edit(d => d.classes.push({ id: `k-${Date.now().toString(36)}`, name: n, resultMode: defaultResultMode(n), unrankedSort: 'bib' }));
    newClass = '';
  }

  const seriesInfo = $derived.by(() => {
    const p = parseBibSeries(draft?.bibSeries ?? '');
    if (p.error) return { error: p.error, short: false, size: 0, need: 0 };
    const size = seriesSize(p);
    const classes = new Set((draft?.racers ?? []).filter(r => !r.struck).map(r => r.classId)).size;
    const need = (draft?.racers ?? []).length + Math.max(0, classes - 1) * (draft?.gap ?? 0);
    return { error: '', short: p.ranges.length > 0 && size < need, size, need };
  });
  const missingBibs = $derived((draft?.racers ?? []).filter(r => !r.bib && !r.struck).length);
  let busy = $state(false);
  let msg = $state('');
  async function run(fn: () => Promise<void>, ok = '') {
    busy = true; msg = '';
    try { await fn(); msg = ok; } catch { /* conn.error visas */ } finally { busy = false; }
  }
  const save = () => run(async () => { await conn.send({ t: 'alpineSetup', setup: $state.snapshot(draft!) as AlpineSetup }); dirty = false; }, 'Sparat.');
  const draw = () => run(async () => {
    if (dirty) { await conn.send({ t: 'alpineSetup', setup: $state.snapshot(draft!) as AlpineSetup }); dirty = false; }
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]! >>> 1;
    await conn.send({ t: 'alpineDraw', seed });
  }, 'Lottat. Startnumren står i listan.');
  const saveChannels = () => run(async () => { const c = $state.snapshot(channels) as AlpineChannels;
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
    c.minInterS = [num(c.minInterS?.[0]), num(c.minInterS?.[1])];
    c.minFinishS = num(c.minFinishS);
    await conn.send({ t: 'alpineChannels', channels: c }); chDirty = false; }, 'Kanaler och minsta tider sparade.');
  const startRun1 = () => run(async () => { await conn.send({ t: 'alpineRun', run: 1 }); location.hash = '#/'; });
  let askDraw = $state(false);
  const drawn = $derived((a?.setup.racers ?? []).some(r => r.bib > 0));
</script>

<main>
  <h1>Förbered</h1>
  {#if !draft}
    <p class="muted">Ansluter…</p>
  {:else}
    {#if started}<p class="note">Åk {a?.run} har startat. Anmälningar, klasser och startnummer är låsta; kanalerna går att ändra.</p>{/if}

    <section class="card">
      <h2>Tävlingen</h2>
      <div class="row">
        <label class="grow">Namn<input value={draft.name} disabled={started} oninput={e => edit(d => (d.name = e.currentTarget.value))} maxlength="80" /></label>
        <label>Disciplin
          <select value={draft.discipline} disabled={started} onchange={e => edit(d => (d.discipline = e.currentTarget.value as Discipline))}>
            {#each Object.entries(DISCIPLINE_NAME) as [k, n]}<option value={k}>{n}</option>{/each}
          </select></label>
        <label>Antal åk
          <select value={String(draft.runs)} disabled={started} onchange={e => edit(d => (d.runs = Number(e.currentTarget.value) as 1 | 2))}>
            <option value="1">1</option><option value="2">2</option>
          </select></label>
        {#if draft.runs === 2}
          <label>Startordning åk 2
            <select value={draft.run2} disabled={started} onchange={e => edit(d => (d.run2 = e.currentTarget.value as 'reverse' | 'same'))}>
              <option value="reverse">Omvänd inom klassen</option><option value="same">Samma som åk 1</option>
            </select></label>
          <label class="check"><input type="checkbox" checked={draft.dnfRun2} disabled={started} onchange={e => edit(d => (d.dnfRun2 = e.currentTarget.checked))} /> DNF och DSQ i åk 1 får åka åk 2</label>
        {/if}
      </div>
      {#if draft.ta}
        {@const t = draft.ta}
        <details class="tainfo">
          <summary>Uppgifter från SSF TA</summary>
          <dl>
            {#each ([
              ['Tävling (race)', [t.raceName, t.raceId ? `id ${t.raceId}` : ''].filter(Boolean).join(', ')],
              ['Tävlingsdag', t.raceDate],
              ['Evenemang', [t.eventName, t.eventId ? `id ${t.eventId}` : ''].filter(Boolean).join(', ')],
              ['Arrangör', [t.organizer, t.organizerId ? `id ${t.organizerId}` : ''].filter(Boolean).join(', ')],
              ['Plats', t.place], ['Säsong', t.season], ['Typ', t.eventType], ['Omfattning', t.geographicalScope],
              ['Gren', t.sector], ['Webbplats', t.website], ['Filformat', t.version ? `SSFEntry ${t.version}` : ''],
            ] as [string, string | undefined][]).filter(([, v]) => v) as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}
          </dl>
        </details>
      {/if}
    </section>

    <section class="card">
      <h2>Kanaler på klockan och minsta tider</h2>
      <p class="muted small">Samma TBox för alla mätpunkter. 0 = mellantiden används inte.</p>
      <div class="row">
        <label>Start<input type="number" min="1" max="99" bind:value={channels.start} oninput={() => (chDirty = true)} /></label>
        <label>Mellantid 1<input type="number" min="0" max="99" bind:value={channels.inter[0]} oninput={() => (chDirty = true)} /></label>
        <label>Mellantid 2<input type="number" min="0" max="99" bind:value={channels.inter[1]} oninput={() => (chDirty = true)} /></label>
        <label>Mål<input type="number" min="1" max="99" bind:value={channels.finish} oninput={() => (chDirty = true)} /></label>
      </div>
      <h3 class="mt">Minsta tid från start</h3>
      <p class="muted small">En impuls kopplas bara till en åkare som har åkt minst så länge. Annars blir en målimpuls oparad och en mellantid struntas i. Skyddar mot genomåkningar av personal och felaktiga impulser. Kan ändras under tävlingen.</p>
      <div class="row">
        {#if channels.inter[0]}<label>Till mellantid 1 (s)<input type="number" min="0" max="3600" step="0.1" bind:value={channels.minInterS![0]} oninput={() => (chDirty = true)} /></label>{/if}
        {#if channels.inter[1]}<label>Till mellantid 2 (s)<input type="number" min="0" max="3600" step="0.1" bind:value={channels.minInterS![1]} oninput={() => (chDirty = true)} /></label>{/if}
        <label>Till mål (s)<input type="number" min="0" max="3600" step="0.1" bind:value={channels.minFinishS} oninput={() => (chDirty = true)} /></label>
        <button class="btn" disabled={busy || !chDirty} onclick={saveChannels}>Spara</button>
      </div>
    </section>

    {#if !started}
      <section class="card">
        <h2>Anmälningsfil från SSF TA</h2>
        <label>Fil (.zip, .xml, .xls, .xlsx eller .csv)<input type="file" accept=".zip,.xml,.xls,.xlsx,.csv,.txt" onchange={onFile} /></label>
        {#if fileError}<p class="note">{fileError}</p>{/if}
        {#if file}
          <p><strong>{file.name}</strong>: {file.entries.length} anmälningar.</p>
          {#each file.warnings as w}<p class="muted small">{w}</p>{/each}
          {#if hasDiscColumn}
            <fieldset class="discs"><legend>Vilken disciplin gäller tävlingen?</legend>
              {#each [...discCounts] as [d, n]}
                <label class="opt"><input type="radio" name="disc" value={d} bind:group={pickDisc} disabled={d === '-'} />
                  {d === '-' ? 'Parallell eller okänd' : DISCIPLINE_NAME[d as Discipline]} ({n})</label>
              {/each}
            </fieldset>
          {/if}
          {#if file.competitionName}<p class="small">Tävlingens namn i filen: <strong>{file.competitionName}</strong>. Det blir tävlingens namn och kan ändras under Tävlingen.</p>
            {#if file.raceDate || file.place || file.organizer}<p class="muted small">Tävlingens uppgifter sätts också från filen: {[file.raceDate, file.place, file.organizer].filter(Boolean).join(' · ')}. De kan ändras under Tävlingar.</p>{/if}
          {:else}<p class="muted small">Filen har inget tävlingsnamn som appen hittar. Namnet ändras inte.</p>{/if}
          <div class="row">
            <button class="btn primary" disabled={!picked.length} onclick={useFile}>Använd {picked.length} anmälda</button>
            <button class="btn" onclick={() => (file = null)}>Avbryt</button>
          </div>
          {#if draft.racers.length}<p class="muted small">Ersätter de {draft.racers.length} åkare som finns nu. Klassernas inställningar behålls för klasser med samma namn.</p>{/if}
        {/if}
      </section>
    {/if}

    <section class="card">
      <h2>Klasser i startordning</h2>
      {#if !draft.classes.length}
        <p class="muted">Inga klasser ännu. Läs in anmälningsfilen eller lägg till en klass.</p>
      {:else}
        <table>
          <thead><tr><th></th><th>Klass</th><th>Åkare</th><th title="Tomt = fortsätt efter förra klassen">Första nr</th><th>Resultat</th><th>Lista utan placering sorteras på</th></tr></thead>
          <tbody>
            {#each draft.classes as c, i (c.id)}
              <tr>
                <td class="arrows">
                  <button class="btn small" aria-label="Flytta upp" disabled={started || i === 0} onclick={() => moveClass(i, -1)}>↑</button>
                  <button class="btn small" aria-label="Flytta ner" disabled={started || i === draft.classes.length - 1} onclick={() => moveClass(i, 1)}>↓</button>
                </td>
                <td><strong>{c.name}</strong></td>
                <td class="tabular">{count(c.id)}</td>
                <td><input class="bib" type="number" min="1" placeholder="auto" value={c.firstBib ?? ''} disabled={started} aria-label="Första startnummer för {c.name}"
                  onchange={e => { const v = Number(e.currentTarget.value); setClass(c.id, x => { if (v >= 1) x.firstBib = Math.floor(v); else delete x.firstBib; }); }} /></td>
                <td><select value={c.resultMode} onchange={e => setClass(c.id, x => (x.resultMode = e.currentTarget.value as 'ranked' | 'unranked'))} disabled={started}>
                  <option value="ranked">Med placering</option><option value="unranked">Utan placering, tider dolda</option></select></td>
                <td>{#if c.resultMode === 'unranked'}<select value={c.unrankedSort} onchange={e => setClass(c.id, x => (x.unrankedSort = e.currentTarget.value as 'bib' | 'name'))} disabled={started}>
                  <option value="bib">Startnummer</option><option value="name">Namn</option></select>{/if}</td>
              </tr>
            {/each}
          </tbody>
        </table>
        <p class="muted small">U8 och yngre blir utan placering automatiskt: tiderna registreras men visas inte utåt.</p>
      {/if}
      {#if !started}
        <div class="row"><label class="grow">Ny klass<input bind:value={newClass} placeholder="t.ex. Mix U8" /></label><button class="btn" onclick={addClass}>Lägg till klass</button></div>
      {/if}
    </section>

    <section class="card">
      <h2>Startnummer</h2>
      <div class="row">
        <label class="grow">Nummerlappsserier<input value={draft.bibSeries ?? `${draft.firstBib}-`} placeholder="t.ex. 1-99, 105-150, 201-" disabled={started}
          oninput={e => edit(d => { const t = e.currentTarget.value; d.bibSeries = t; const p = parseBibSeries(t); if (!p.error && p.ranges.length) d.firstBib = p.ranges[0]![0]; })} /></label>
        <label>Vakanta nummer mellan klasser<input type="number" min="0" value={draft.gap} disabled={started} oninput={e => edit(d => (d.gap = Math.max(0, Number(e.currentTarget.value) || 0)))} /></label>
        {#if !started}
          {#if drawn && !askDraw}
            <button class="btn" disabled={busy || !draft.racers.length} onclick={() => (askDraw = true)}>Lotta om</button>
          {:else if !drawn}
            <button class="btn primary" disabled={busy || !draft.racers.length} onclick={draw}>Lotta startordning</button>
          {/if}
        {/if}
      </div>
      {#if seriesInfo.error}<p class="note" role="alert">{seriesInfo.error}</p>
      {:else if seriesInfo.short}<p class="note" role="status">Serierna räcker till {seriesInfo.size} nummer men det behövs {seriesInfo.need} (med vakanta). Resten får nummer efter sista serien.</p>{/if}
      {#if askDraw}
        <div class="ask">Lotta om? Alla startnummer ändras. <button class="btn small primary" onclick={() => { askDraw = false; draw(); }}>Lotta om</button> <button class="btn small" onclick={() => (askDraw = false)}>Avbryt</button></div>
      {/if}
      {#if drawn}<p><a href="#/live">Visa och skriv ut startlistan</a></p>{/if}
      <p class="muted small">Lottningen sker inom varje klass. Numren delas ut i klassernas ordning ur serierna, t.ex. 1-99, 105-150, 201- (sista utan slut). En klass som inte får plats i serien börjar på nästa serie. Vill du att en klass ska börja på ett visst nummer anger du det under Första nr i klasslistan. Vakanta nummer hoppas över mellan klasserna. Startnummer kan också ändras för hand i listan nedan.</p>
    </section>

    <section class="card">
      <div class="row between"><h2>Åkare ({draft.racers.length}{struckCount ? `, varav ${struckCount} strukna` : ''})</h2><input class="search" placeholder="Sök namn, nummer, klubb" bind:value={filter} /></div>
      <div class="scroll">
        <table>
          <thead><tr><th>Startnr</th><th>Namn</th><th>Klubb</th><th>Klass</th><th></th></tr></thead>
          <tbody>
            {#each shown as r (r.id)}
              {@const cls = draft.classes.find(c => c.id === r.classId)}
              <tr class:struck={r.struck}>
                <td><input class="bib" type="number" min="0" value={r.bib || ''} disabled={started} onchange={e => setBib(r.id, e.currentTarget.value)} aria-label="Startnummer" /></td>
                <td><button class="linkish" aria-expanded={infoId === r.id} title="Visa alla uppgifter" onclick={() => (infoId = infoId === r.id ? '' : r.id)}>{fullName(r)}</button></td><td>{r.club}</td>
                <td>{cls?.name ?? '?'}</td>
                <td class="acts">{#if !started}
                  {#if r.bib}
                    {#if r.struck}<span class="tagx">Struken</span> <button class="btn small" onclick={() => strike(r.id, false)}>Ångra</button>
                    {:else}<button class="btn small" onclick={() => strike(r.id, true)}>Stryk</button>{/if}
                  {:else}<button class="btn small" onclick={() => removeRacer(r.id)}>Ta bort</button>{/if}
                {:else if r.struck}<span class="tagx">Struken</span>{/if}</td>
              </tr>
              {#if infoId === r.id}
                <tr class="inforow"><td colspan="5"><RacerInfo racer={r} className={cls?.name ?? ''} cls={cls?.ta} extra={r.struck ? [['Status', 'Struken']] : []} /></td></tr>
              {/if}
            {:else}
              <tr><td colspan="5" class="muted">Inga åkare.</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if !started && draft.classes.length}
        <form class="row" onsubmit={addRacer}>
          <label>Förnamn<input bind:value={add.firstName} /></label>
          <label>Efternamn<input bind:value={add.lastName} required /></label>
          <label>Klubb<input bind:value={add.club} /></label>
          <label>Klass<select bind:value={add.classId} required><option value="">Välj</option>{#each draft.classes as c}<option value={c.id}>{c.name}</option>{/each}</select></label>
          <button class="btn" type="submit">Lägg till åkare</button>
        </form>
      {/if}
    </section>

    <div class="actions">
      {#if !started}
        <button class="btn" disabled={busy || !dirty} onclick={save}>Spara ändringar</button>
        <button class="btn go" disabled={busy || dirty || !draft.racers.length || missingBibs > 0} onclick={startRun1}>Starta åk 1</button>
        {#if missingBibs}<span class="muted">{missingBibs} åkare saknar startnummer. Lotta först.</span>{:else if dirty}<span class="muted">Spara ändringarna först.</span>{/if}
      {/if}
      {#if msg}<span class="ok">{msg}</span>{/if}
    </div>
    {#if conn.error}<p class="note" role="alert">{conn.error}</p>{/if}
  {/if}
</main>

<style>
  main { padding: 24px; max-width: 1200px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
  h1 { font-size: 26px; }
  h2 { font-size: 18px; margin-bottom: 8px; }
  .row { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; margin-top: 8px; }
  .row.between { justify-content: space-between; align-items: center; margin-top: 0; }
  .grow { flex: 1 1 240px; }
  .check { flex-direction: row; align-items: center; gap: 8px; min-height: 44px; }
  .check input { min-height: 0; }
  .discs { border: 0; padding: 0; margin: 8px 0; display: flex; gap: 10px; flex-wrap: wrap; }
  .discs legend { font-weight: 600; margin-bottom: 6px; }
  .opt { flex-direction: row; align-items: center; gap: 6px; border: 1px solid #b8c0cc; border-radius: 10px; padding: 8px 12px; font-weight: 400; }
  .opt input { min-height: 0; }
  .opt:has(input:checked) { border: 2px solid var(--blue); }
  .arrows { white-space: nowrap; width: 1%; }
  .arrows .btn { min-width: 36px; }
  tr.struck td { color: var(--muted); text-decoration: line-through; }
  tr.struck td.acts { text-decoration: none; }
  .tagx { font-size: 13px; font-weight: 700; color: var(--red-ink); }
  .acts { white-space: nowrap; }
  .bib { width: 80px; min-height: 36px; }
  .search { min-width: 240px; }
  .scroll { max-height: 60vh; overflow: auto; }
  .small { font-size: 14px; }
  .actions { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; position: sticky; bottom: 0; background: #fff; padding: 12px 0; border-top: 1px solid var(--line); }
  .ok { color: var(--green); font-weight: 600; }
  .ask { margin-top: 8px; padding: 10px 12px; background: var(--warn-bg); border: 1px solid var(--warn); border-radius: 8px; }
  .mt { margin-top: 14px; }
  .linkish { background: none; border: 0; padding: 0; font: inherit; color: inherit; cursor: pointer; text-align: left; text-decoration: underline dotted; text-underline-offset: 3px; }
  .inforow td { padding-top: 0; }
  .tainfo { margin-top: 10px; }
  .tainfo dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 8px 0 0; }
  .tainfo dt { color: var(--muted); }
  .tainfo dd { margin: 0; }
</style>
