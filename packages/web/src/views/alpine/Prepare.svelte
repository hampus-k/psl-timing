<script lang="ts">
  import { untrack } from 'svelte';
  import { DEFAULT_MIN_FINISH_S, DISCIPLINE_NAME, defaultResultMode, type AlpineChannels, type AlpineClass, type AlpineRacer, type AlpineSetup, type Discipline } from '@psl/alpine';
  import { parseBibSeries, seriesSize } from '@psl/core';
  import type { Connection } from '../../lib/conn.svelte';
  import { importEntryFile, type TaEntry, type TaFile } from '../../lib/entryfile';
  import { disciplineOf, fromEntries, fullName } from '../../lib/alpine';
  import { openInfo } from '../../lib/meta';
  import RacerInfo from '../../components/RacerInfo.svelte';
  import { alpinePrep, nav } from '../../lib/nav.svelte';

  let { conn }: { conn: Connection } = $props();
  const a = $derived(conn.state?.alpine ?? null);
  const started = $derived((a?.run ?? 0) > 0);

  /** Utkast som redigeras här och skickas med Spara. Hämtas från servern när inget är ändrat. */
  const P = alpinePrep;
  $effect(() => {
    const srv = a?.setup;
    const id = conn.state?.competitionId ?? '';
    // En annan tävling: släpp utkastet från den förra.
    if (untrack(() => P.compId !== id)) { P.compId = id; P.dirty = false; }
    if (srv && untrack(() => !P.dirty)) {
      const d = structuredClone($state.snapshot(srv) as AlpineSetup);
      // Ny tävling: namnet från tävlingslistan.
      if (!d.name) d.name = untrack(() => openInfo(conn.library)?.name ?? '');
      P.draft = d;
    }
  });
  const edit = (f: (d: AlpineSetup) => void) => { if (!P.draft) return; f(P.draft); P.dirty = true; };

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

  function onFile(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) void readFile(f);
  }
  function useFile() {
    if (!P.draft || !picked.length) return;
    const { classes, racers } = fromEntries(picked, P.draft.classes);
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
  const count = (id: string) => P.draft?.racers.filter(r => r.classId === id).length ?? 0;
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
  const classOrder = $derived(new Map((P.draft?.classes ?? []).map((c, i) => [c.id, i])));
  const shown = $derived((P.draft?.racers ?? [])
    .filter(r => !filter || `${r.bib} ${fullName(r)} ${r.club}`.toLowerCase().includes(filter.toLowerCase()))
    .sort((x, y) => (classOrder.get(x.classId) ?? 99) - (classOrder.get(y.classId) ?? 99) || (x.bib || 1e6) - (y.bib || 1e6) || x.lastName.localeCompare(y.lastName, 'sv')));
  const removeRacer = (id: string) => edit(d => { d.racers = d.racers.filter(r => r.id !== id); });
  const strike = (id: string, on: boolean) => edit(d => { const r = d.racers.find(x => x.id === id); if (r) { if (on) r.struck = true; else delete r.struck; } });
  const struckCount = $derived((P.draft?.racers ?? []).filter(r => r.struck).length);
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
    if (!n || !P.draft || P.draft.classes.some(c => c.name === n)) return;
    edit(d => d.classes.push({ id: `k-${Date.now().toString(36)}`, name: n, resultMode: defaultResultMode(n), unrankedSort: 'bib' }));
    newClass = '';
  }

  const seriesInfo = $derived.by(() => {
    const p = parseBibSeries(P.draft?.bibSeries ?? '');
    if (p.error) return { error: p.error, short: false, size: 0, need: 0 };
    const size = seriesSize(p);
    const classes = new Set((P.draft?.racers ?? []).filter(r => !r.struck).map(r => r.classId)).size;
    const need = (P.draft?.racers ?? []).length + Math.max(0, classes - 1) * (P.draft?.gap ?? 0);
    return { error: '', short: p.ranges.length > 0 && size < need, size, need };
  });
  const missingBibs = $derived((P.draft?.racers ?? []).filter(r => !r.bib && !r.struck).length);
  let busy = $state(false);
  let msg = $state('');
  async function run(fn: () => Promise<void>, ok = '') {
    busy = true; msg = '';
    try { await fn(); msg = ok; } catch { /* conn.error visas */ } finally { busy = false; }
  }
  const save = () => run(async () => { await conn.send({ t: 'alpineSetup', setup: $state.snapshot(P.draft!) as AlpineSetup }); P.dirty = false; }, 'Sparat.');
  const draw = () => run(async () => {
    if (P.dirty) { await conn.send({ t: 'alpineSetup', setup: $state.snapshot(P.draft!) as AlpineSetup }); P.dirty = false; }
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
  // ── Flikar (Hampus 2026-12-10): Tävling, Anmälda, Klasser, Startnummer och lottning ──
  type Tab = 'tavling' | 'anmalda' | 'klasser' | 'lottning';
  const tab = $derived<Tab>(nav.route === 'anmalda' || nav.route === 'klasser' || nav.route === 'lottning' ? nav.route : 'tavling');
  const TITLE: Record<Tab, string> = { tavling: 'Tävling', anmalda: 'Anmälda', klasser: 'Klasser', lottning: 'Startnummer och lottning' };
  /** Klassfilter i Anmälda: '' = alla, 'struck' = strukna, annars klassens id. */
  let classFilter = $state('');
  const listed = $derived(shown.filter(r => classFilter === '' ? true : classFilter === 'struck' ? r.struck : r.classId === classFilter));
  /** Ångra osparade ändringar: tillbaka till det som är sparat. */
  function revert() {
    const srv = a?.setup;
    if (!srv) return;
    const d = structuredClone($state.snapshot(srv) as AlpineSetup);
    if (!d.name) d.name = openInfo(conn.library)?.name ?? '';
    P.draft = d; P.dirty = false; msg = '';
  }
  // Anmälningsfilen kan släppas på rutan.
  let dragOver = $state(false);
  async function readFile(f: File) {
    fileError = '';
    try {
      const r = await importEntryFile(f, { allDisciplines: true });
      file = { name: f.name, ...r };
      const discs = [...new Set(r.entries.map(e => disciplineOf(e.discipline)).filter((d): d is Discipline => !!d))];
      pickDisc = P.draft && discs.includes(P.draft.discipline) ? P.draft.discipline : discs[0] ?? '';
    } catch (e) { fileError = (e as Error).message; file = null; }
  }
  function onDrop(ev: DragEvent) {
    ev.preventDefault(); dragOver = false;
    const f = ev.dataTransfer?.files?.[0];
    if (f) void readFile(f);
  }
  /** Lottningen per klass, i klassernas ordning. */
  const byClass = $derived((P.draft?.classes ?? []).map(c => {
    const rs = (P.draft?.racers ?? []).filter(r => r.classId === c.id).sort((x, y) => (x.bib || 1e6) - (y.bib || 1e6) || x.lastName.localeCompare(y.lastName, 'sv'));
    const bibs = rs.filter(r => r.bib > 0 && !r.struck).map(r => r.bib);
    return { c, rs, range: bibs.length ? `nr ${Math.min(...bibs)}–${Math.max(...bibs)}` : 'inga nummer' };
  }).filter(x => x.rs.length));
  let openClass = $state<Record<string, boolean>>({});
  let chSaved = $state(false);
  async function saveChannelsNow() { if (!chDirty) return; await saveChannels(); chSaved = true; setTimeout(() => (chSaved = false), 2500); }

  const drawn = $derived((a?.setup.racers ?? []).some(r => r.bib > 0));
</script>

<main>
  <h1>{TITLE[tab]}</h1>
  {#if !P.draft}
    <p class="muted">Ansluter…</p>
  {:else}
    {#if started}<p class="note">Åk {a?.run} har startat. Anmälningar, klasser och startnummer är låsta; kanalerna går att ändra.</p>{/if}

    {#if tab === 'tavling'}
      <section class="card">
        <h2>Tävlingen</h2>
        <div class="row">
          <label class="grow">Namn<input value={P.draft.name} disabled={started} oninput={e => edit(d => (d.name = e.currentTarget.value))} maxlength="80" /></label>
          <label>Disciplin
            <select value={P.draft.discipline} disabled={started} onchange={e => edit(d => (d.discipline = e.currentTarget.value as Discipline))}>
              {#each Object.entries(DISCIPLINE_NAME) as [k, n]}<option value={k}>{n}</option>{/each}
            </select></label>
          <label>Antal åk
            <select value={String(P.draft.runs)} disabled={started} onchange={e => edit(d => (d.runs = Number(e.currentTarget.value) as 1 | 2))}>
              <option value="1">1</option><option value="2">2</option>
            </select></label>
          {#if P.draft.runs === 2}
            <label>Startordning åk 2
              <select value={P.draft.run2} disabled={started} onchange={e => edit(d => (d.run2 = e.currentTarget.value as 'reverse' | 'same'))}>
                <option value="reverse">Omvänd inom klassen</option><option value="same">Samma som åk 1</option>
              </select></label>
            <label class="check"><input type="checkbox" checked={P.draft.dnfRun2} disabled={started} onchange={e => edit(d => (d.dnfRun2 = e.currentTarget.checked))} /> DNF och DSQ i åk 1 får åka åk 2</label>
          {/if}
        </div>
        {#if P.draft.ta}
          {@const t = P.draft.ta}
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
        <div class="row between"><h2>Kanaler på klockan och minsta tider</h2>{#if chSaved}<span class="ok" role="status">✓ Sparat</span>{/if}</div>
        <p class="muted small">Samma TBox för alla mätpunkter. 0 = mellantiden används inte. Sparas direkt när du ändrar.</p>
        <div class="row">
          <label>Start<input type="number" min="1" max="99" bind:value={channels.start} oninput={() => (chDirty = true)} onchange={saveChannelsNow} /></label>
          <label>Mellantid 1<input type="number" min="0" max="99" bind:value={channels.inter[0]} oninput={() => (chDirty = true)} onchange={saveChannelsNow} /></label>
          <label>Mellantid 2<input type="number" min="0" max="99" bind:value={channels.inter[1]} oninput={() => (chDirty = true)} onchange={saveChannelsNow} /></label>
          <label>Mål<input type="number" min="1" max="99" bind:value={channels.finish} oninput={() => (chDirty = true)} onchange={saveChannelsNow} /></label>
        </div>
        <h3 class="mt">Minsta tid från start</h3>
        <p class="muted small">En impuls kopplas bara till en åkare som har åkt minst så länge. Annars blir en målimpuls oparad och en mellantid struntas i. Skyddar mot genomåkningar av personal och felaktiga impulser. Kan ändras under tävlingen.</p>
        <div class="row">
          {#if channels.inter[0]}<label>Till mellantid 1 (s)<input type="number" min="0" max="3600" step="0.1" bind:value={channels.minInterS![0]} oninput={() => (chDirty = true)} onchange={saveChannelsNow} /></label>{/if}
          {#if channels.inter[1]}<label>Till mellantid 2 (s)<input type="number" min="0" max="3600" step="0.1" bind:value={channels.minInterS![1]} oninput={() => (chDirty = true)} onchange={saveChannelsNow} /></label>{/if}
          <label>Till mål (s)<input type="number" min="0" max="3600" step="0.1" bind:value={channels.minFinishS} oninput={() => (chDirty = true)} onchange={saveChannelsNow} /></label>
        </div>
      </section>
    {/if}

    {#if tab === 'anmalda'}
      <div class="row between">
        <span class="muted">{P.draft.racers.length - struckCount} åkare i {new Set(P.draft.racers.filter(r => !r.struck).map(r => r.classId)).size} klasser{struckCount ? ` · ${struckCount} ${struckCount === 1 ? 'struken' : 'strukna'}` : ''}</span>
        <input class="search" placeholder="Sök namn, nummer, klubb" bind:value={filter} />
      </div>
      {#if !started}
        <section class="card drop" class:over={dragOver} aria-label="Anmälningsfil" ondragover={e => { e.preventDefault(); dragOver = true; }} ondragleave={() => (dragOver = false)} ondrop={onDrop}>
          <div class="droprow">
            <span class="dropicon" aria-hidden="true">⇪</span>
            <div class="grow"><strong>Läs in anmälningsfil från SSF TA</strong><br /><span class="muted small">Dra filen hit eller välj den (.zip, .xml, .xls, .xlsx eller .csv).</span></div>
            <label class="btn filebtn">Välj fil<input type="file" accept=".zip,.xml,.xls,.xlsx,.csv,.txt" onchange={onFile} /></label>
          </div>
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
            {#if file.competitionName}<p class="small">Tävlingens namn i filen: <strong>{file.competitionName}</strong>. Det blir tävlingens namn och kan ändras under Tävling.</p>
              {#if file.raceDate || file.place || file.organizer}<p class="muted small">Tävlingens uppgifter sätts också från filen: {[file.raceDate, file.place, file.organizer].filter(Boolean).join(' · ')}. De kan ändras under Tävlingar.</p>{/if}
            {:else}<p class="muted small">Filen har inget tävlingsnamn som appen hittar. Namnet ändras inte.</p>{/if}
            <div class="row">
              <button class="btn primary" disabled={!picked.length} onclick={useFile}>Använd {picked.length} anmälda</button>
              <button class="btn" onclick={() => (file = null)}>Avbryt</button>
            </div>
            {#if P.draft.racers.length}<p class="muted small">Ersätter de {P.draft.racers.length} åkare som finns nu. Klassernas inställningar behålls för klasser med samma namn.</p>{/if}
          {/if}
        </section>
      {/if}

      {#if P.draft.racers.length}
        <div class="chips" role="group" aria-label="Visa klass">
          <button class="chip" class:on={classFilter === ''} onclick={() => (classFilter = '')}>Alla · {P.draft.racers.length}</button>
          {#each P.draft.classes as c (c.id)}{#if count(c.id)}<button class="chip" class:on={classFilter === c.id} onclick={() => (classFilter = c.id)}>{c.name} · {count(c.id)}</button>{/if}{/each}
          {#if struckCount}<button class="chip" class:on={classFilter === 'struck'} onclick={() => (classFilter = 'struck')}>Strukna · {struckCount}</button>{/if}
        </div>
      {/if}
      <section class="card">
        <div class="scroll">
          <table>
            <thead><tr><th>Nr</th><th>Namn</th><th>Klubb</th><th>Klass</th><th>Född</th><th></th></tr></thead>
            <tbody>
              {#each listed as r (r.id)}
                {@const cls = P.draft.classes.find(c => c.id === r.classId)}
                <tr class:struck={r.struck}>
                  <td class="tabular">{r.bib || ''}</td>
                  <td><button class="linkish" aria-expanded={infoId === r.id} title="Visa alla uppgifter" onclick={() => (infoId = infoId === r.id ? '' : r.id)}>{fullName(r)}</button></td><td>{r.club}</td>
                  <td>{cls?.name ?? '?'}</td>
                  <td class="tabular">{r.born?.slice(0, 4) ?? ''}</td>
                  <td class="acts">{#if !started}
                    {#if r.bib}
                      {#if r.struck}<span class="tagx">Struken</span> <button class="btn small" onclick={() => strike(r.id, false)}>Ångra</button>
                      {:else}<button class="btn small" onclick={() => strike(r.id, true)}>Stryk</button>{/if}
                    {:else}<button class="btn small" onclick={() => removeRacer(r.id)}>Ta bort</button>{/if}
                  {:else if r.struck}<span class="tagx">Struken</span>{/if}</td>
                </tr>
                {#if infoId === r.id}
                  <tr class="inforow"><td colspan="6"><RacerInfo racer={r} className={cls?.name ?? ''} cls={cls?.ta} extra={r.struck ? [['Status', 'Struken']] : []} /></td></tr>
                {/if}
              {:else}
                <tr><td colspan="6" class="muted">{P.draft.racers.length ? 'Ingen åkare matchar.' : 'Inga åkare ännu. Läs in anmälningsfilen ovan.'}</td></tr>
              {/each}
            </tbody>
          </table>
        </div>
        {#if !started && P.draft.classes.length}
          <form class="row addrow" onsubmit={addRacer}>
            <strong class="small">Efteranmälan:</strong>
            <label>Förnamn<input bind:value={add.firstName} /></label>
            <label>Efternamn<input bind:value={add.lastName} required /></label>
            <label>Klubb<input bind:value={add.club} /></label>
            <label>Klass<select bind:value={add.classId} required><option value="">Välj</option>{#each P.draft.classes as c}<option value={c.id}>{c.name}</option>{/each}</select></label>
            <button class="btn" type="submit">Lägg till</button>
          </form>
          {#if drawn}<p class="muted small">En efteranmäld åkare får inget startnummer förrän du lottar om eller skriver in ett nummer under Startnummer och lottning.</p>{/if}
        {/if}
      </section>
    {/if}

    {#if tab === 'klasser'}
      <section class="card">
        {#if !P.draft.classes.length}
          <p class="muted">Inga klasser ännu. Läs in anmälningsfilen under <a href="#/anmalda">Anmälda</a> eller lägg till en klass.</p>
        {:else}
          <p class="muted small">Klasserna startar i den här ordningen och får startnummer i samma ordning.</p>
          <table>
            <thead><tr><th></th><th>Klass</th><th>Åkare</th><th title="Tomt = fortsätt efter förra klassen">Första nr</th><th>Resultat</th><th>Lista utan placering sorteras på</th></tr></thead>
            <tbody>
              {#each P.draft.classes as c, i (c.id)}
                <tr>
                  <td class="arrows">
                    <button class="btn small" aria-label="Flytta upp" disabled={started || i === 0} onclick={() => moveClass(i, -1)}>↑</button>
                    <button class="btn small" aria-label="Flytta ner" disabled={started || i === P.draft.classes.length - 1} onclick={() => moveClass(i, 1)}>↓</button>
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
    {/if}

    {#if tab === 'lottning'}
      <section class="card">
        <div class="row">
          <label class="grow">Nummerlappsserier<input value={P.draft.bibSeries ?? `${P.draft.firstBib}-`} placeholder="t.ex. 1-99, 105-150, 201-" disabled={started}
            oninput={e => edit(d => { const t = e.currentTarget.value; d.bibSeries = t; const p = parseBibSeries(t); if (!p.error && p.ranges.length) d.firstBib = p.ranges[0]![0]; })} /></label>
          <label>Vakanta nummer mellan klasser<input type="number" min="0" value={P.draft.gap} disabled={started} oninput={e => edit(d => (d.gap = Math.max(0, Number(e.currentTarget.value) || 0)))} /></label>
          {#if !started}
            {#if drawn && !askDraw}
              <button class="btn" disabled={busy || !P.draft.racers.length} onclick={() => (askDraw = true)}>Lotta om</button>
            {:else if !drawn}
              <button class="btn primary" disabled={busy || !P.draft.racers.length} onclick={draw}>Lotta startordning</button>
            {/if}
          {/if}
          {#if drawn}<a class="btn" href="#/live">🖨 Visa och skriv ut startlistan</a>{/if}
        </div>
        {#if seriesInfo.error}<p class="note" role="alert">{seriesInfo.error}</p>
        {:else if seriesInfo.short}<p class="note" role="status">Serierna räcker till {seriesInfo.size} nummer men det behövs {seriesInfo.need} (med vakanta). Resten får nummer efter sista serien.</p>{/if}
        {#if askDraw}
          <div class="ask">Lotta om? Alla startnummer ändras. <button class="btn small primary" onclick={() => { askDraw = false; draw(); }}>Lotta om</button> <button class="btn small" onclick={() => (askDraw = false)}>Avbryt</button></div>
        {/if}
        {#if drawn}<p class="small">{missingBibs ? `! ${missingBibs} åkare saknar startnummer. Lotta om eller skriv in nummer nedan.` : '✓ Lottad. Alla åkare har startnummer.'}</p>{/if}
        <details class="help"><summary>Hur lottningen går till</summary>
          <p class="muted small">Lottningen sker inom varje klass. Numren delas ut i klassernas ordning ur serierna, t.ex. 1-99, 105-150, 201- (sista utan slut). En klass som inte får plats i serien börjar på nästa serie. Vill du att en klass ska börja på ett visst nummer anger du det under Första nr i Klasser. Vakanta nummer hoppas över mellan klasserna. Startnummer kan också ändras för hand i listorna nedan.</p>
        </details>
      </section>

      {#if !P.draft.racers.length}
        <p class="muted">Inga åkare ännu. Läs in anmälningar under <a href="#/anmalda">Anmälda</a>.</p>
      {:else}
        <div class="classes">
          {#each byClass as { c, rs, range } (c.id)}
            {@const all = openClass[c.id] || rs.length <= 6}
            <section class="card cls">
              <div class="row between"><h2>{c.name}</h2><span class="muted small">{rs.filter(r => !r.struck).length} åkare · {range}</span></div>
              <table class="mini">
                <tbody>
                  {#each all ? rs : rs.slice(0, 5) as r (r.id)}
                    <tr class:struck={r.struck}>
                      <td><input class="bib" type="number" min="0" value={r.bib || ''} disabled={started} onchange={e => setBib(r.id, e.currentTarget.value)} aria-label="Startnummer för {fullName(r)}" /></td>
                      <td>{fullName(r)}</td><td class="muted">{r.club}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
              {#if !all}<button class="linkish more" onclick={() => (openClass[c.id] = true)}>Visa alla {rs.length}</button>{/if}
            </section>
          {/each}
        </div>
      {/if}

      {#if !started}
        <div class="nextb">
          {#if drawn && !missingBibs && !P.dirty}
            <span><strong>Förberedelserna är klara.</strong> {P.draft.racers.length - struckCount} åkare i startkön, {P.draft.classes[0]?.name ?? ''} först.</span>
            <button class="btn go" disabled={busy} onclick={startRun1}>▶ Starta åk 1</button>
          {:else}
            <span>{P.dirty ? 'Spara ändringarna innan åk 1 startas.' : !drawn ? 'Lotta startordningen innan åk 1 startas.' : `${missingBibs} åkare saknar startnummer.`}</span>
            <button class="btn go" disabled>▶ Starta åk 1</button>
          {/if}
        </div>
      {/if}
    {/if}

    {#if msg && !P.dirty}<p class="ok" role="status">{msg}</p>{/if}
    {#if conn.error}<p class="note" role="alert">{conn.error}</p>{/if}
    {#if P.dirty && !started}
      <div class="unsaved" role="status">
        <strong>Ändringar är inte sparade.</strong>
        <button class="btn" disabled={busy} onclick={revert}>Ångra</button>
        <button class="btn primary" disabled={busy} onclick={save}>Spara</button>
      </div>
    {/if}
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
  .ok { color: var(--green); font-weight: 600; }
  .ask { margin-top: 8px; padding: 10px 12px; background: var(--warn-bg); border: 1px solid var(--warn); border-radius: 8px; }
  .mt { margin-top: 14px; }
  .linkish { background: none; border: 0; padding: 0; font: inherit; color: inherit; cursor: pointer; text-align: left; text-decoration: underline dotted; text-underline-offset: 3px; }
  .inforow td { padding-top: 0; }
  .tainfo { margin-top: 10px; }
  .tainfo dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 8px 0 0; }
  .tainfo dt { color: var(--muted); }
  .tainfo dd { margin: 0; }
  .drop { border: 2px dashed #b8c0cc; background: #fbfcfd; }
  .drop.over { border-color: var(--blue); background: #eef3ff; }
  .droprow { display: flex; align-items: center; gap: 16px; }
  .dropicon { font-size: 28px; }
  .filebtn { display: inline-flex; flex-direction: row; align-items: center; justify-content: center; cursor: pointer; position: relative; }
  .filebtn input { position: absolute; width: 1px; height: 1px; opacity: 0; }
  .filebtn:focus-within { outline: 2px solid var(--ink); outline-offset: 2px; }
  .chips { display: flex; gap: 8px; flex-wrap: wrap; }
  .chip { padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line); background: #fff; font-weight: 600; font-size: 14px; cursor: pointer; font-family: inherit; color: var(--ink); }
  .chip.on { background: var(--ink); color: #fff; border-color: var(--ink); }
  .addrow { background: var(--bg-2); border-radius: 8px; padding: 10px; }
  .classes { display: grid; grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); gap: 14px; }
  .cls h2 { margin: 0; }
  .mini { width: 100%; }
  .mini td { padding: 3px 8px; }
  .mini td:first-child { width: 96px; }
  .mini td:nth-child(2) { width: 50%; }
  a.btn { display: inline-flex; align-items: center; text-decoration: none; color: var(--ink); }
  .addrow strong { padding-bottom: 14px; }
  .more { margin-top: 6px; color: var(--blue); font-weight: 600; }
  .help summary { cursor: pointer; color: var(--muted); font-size: 14px; margin-top: 8px; }
  .nextb { display: flex; align-items: center; gap: 14px; justify-content: space-between; background: var(--ink); color: #fff; border-radius: 12px; padding: 14px 18px; }
  .nextb .btn.go { background: #34d399; color: var(--ink); }
  .nextb .btn:disabled { opacity: .5; }
  .unsaved { position: sticky; bottom: 0; display: flex; gap: 12px; align-items: center; background: var(--warn-bg); border: 1px solid var(--warn); border-radius: 10px; padding: 10px 16px; box-shadow: 0 -4px 14px rgb(0 0 0 / .08); }
  .unsaved strong { margin-right: auto; }
  .tabular { font-variant-numeric: tabular-nums; }
</style>
