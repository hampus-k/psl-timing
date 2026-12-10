<script lang="ts">
  import { nav } from '../lib/nav.svelte';
  import type { ClassLadder, ClassRanking, RankRule, ScheduledRun, SlEntry, SlRun } from '@psl/psl';
  import { classBibOrder, numberByRanking, parseBibSeries, formatSeconds, seriesSize, OPEN_BIB_END } from '@psl/core';
  import { applyPrequal, startedSl, buildSchedule, createBracket, defaultClassOrder, getHeat, rankAll } from '@psl/psl';
  import type { ClassSetup } from '@psl/server';
  import type { Connection } from '../lib/conn.svelte';
  import { importFile, parseCellRunTime } from '../lib/import';
  import RacerInfo from '../components/RacerInfo.svelte';
  import { applyEntryFile, classFor, importEntryFile, matchEntries, withTa, type TaEntry, type TaFile } from '../lib/entryfile';
  import { classesInSeveralFiles, manualEntry, sharedNumbers, startlistToEntries, type ManualInput } from '../lib/roster';
  import { heatName } from '../lib/classes';
  import ClassOrder from '../components/ClassOrder.svelte';
  import AddRacer from '../components/AddRacer.svelte';
  import RankingPrint from '../components/RankingPrint.svelte';
  import { metaLine, openInfo } from '../lib/meta';
  import { tick } from 'svelte';

  let { conn }: { conn: Connection } = $props();
  // Flikar (Hampus 2026-12-10): Tävling, Anmälda, Ranking och nummerlappar, Klassordning och stegar.
  type Tab = 'tavling' | 'anmalda' | 'ranking' | 'klassordning';
  const tab = $derived<Tab>(nav.route === 'anmalda' || nav.route === 'ranking' || nav.route === 'klassordning' ? nav.route : 'tavling');
  const TITLE: Record<Tab, string> = { tavling: 'Tävling', anmalda: 'Anmälda', ranking: 'Ranking och nummerlappar', klassordning: 'Klassordning och stegar' };

  let name = $state('');
  let penalty = $state('0,50');
  let soloRun = $state(true);
  let nameOrder = $state<'first-last' | 'last-first'>('first-last');
  /** Inlästa filer. Åkarnas id börjar med filens prefix, t.ex. "f2-". */
  let files = $state<{ prefix: string; name: string; kind: 'sl' | 'startlist'; count: number }[]>([]);
  let entries = $state<SlEntry[]>([]);
  /** Anmälningsfilen från SSF TA. Bara de som står i den får köra parallellen. */
  let taFile = $state<{ name: string; entries: TaEntry[]; event?: TaFile['event'] } | null>(null);
  /** Adminens egna val i matchningen: anmälans nyckel → åkarens id, null = finns inte i resultatlistan. */
  let taChoices = $state<Record<string, string | null>>({});
  const taResult = $derived(taFile ? matchEntries(entries, taFile.entries, taChoices) : null);
  let rule = $state<RankRule>('msr');
  let prequalText = $state<Record<string, string>>({});
  let warnings = $state<string[]>([]);
  let busy = $state(false);
  let done = $state('');
  let fresh = $state(false);
  let order = $state<string[]>([]);
  let seq = 0;
  /** Anmälningarna är granskade; först då rankas klasserna och stegarna byggs. */
  let rosterDone = $state(false);
  let bibText = $state('');
  let rosterMsg = $state('');
  let seriesText = $state(localStorage.getItem('psl.nummerlappar') ?? '');
  $effect(() => { localStorage.setItem('psl.nummerlappar', seriesText); });
  const series = $derived(parseBibSeries(seriesText));
  /** Vilka klasser som är utfällda. Sparas så att listan inte fälls ihop när en åkare bockas ur. */
  let openCls = $state<Record<string, boolean>>({});
  const isOpen = (key: string, def: boolean) => openCls[key] ?? def;
  const onToggle = (key: string) => (e: Event) => { openCls[key] = (e.currentTarget as HTMLDetailsElement).open; };

  let filled: string | null = null;
  $effect(() => {
    const st = conn.state;
    if (!st) return;
    const libName = conn.library?.list.find(c => c.id === st.competitionId)?.name;
    const key = `${st.competitionId}|${libName ?? ''}`;
    if (filled === key) return;
    filled = key;
    if (!st.classes.length && libName) name = libName;
    if (st.classes.length) {
      name = st.name;
      penalty = (st.penaltyUs / 1e6).toFixed(2).replace('.', ',');
      soloRun = st.soloRun ?? true;
    }
  });

  const started = $derived(conn.state?.started ?? false);
  const hasList = $derived(entries.length > 0);

  async function onFiles(e: Event) {
    const input = e.target as HTMLInputElement;
    const list = [...(input.files ?? [])];
    input.value = ''; // samma fil kan väljas igen
    done = '';
    const msgs: string[] = [];
    let all = $state.snapshot(entries) as SlEntry[];
    for (const f of list) {
      try {
        const prefix = `f${++seq}-`;
        const r = await importFile(f, nameOrder, prefix);
        const incoming = r.kind === 'sl' ? r.entries.map(x => ({ ...x, source: f.name })) : startlistToEntries(r.racers, prefix, f.name);
        all = [...all, ...incoming];
        msgs.push(...r.warnings.map(w => `${f.name}: ${w}`));
        files = [...files, { prefix, name: f.name, kind: r.kind, count: incoming.length }];
        if (r.kind === 'sl' && r.title && !name) name = r.title.replace(/\bSL\b/, 'PSL');
      } catch (err) { msgs.push(`${f.name}: ${(err as Error).message}`); }
    }
    if (taFile) all = applyEntryFile(all, matchEntries(all, taFile.entries, taChoices));
    entries = all;
    rule = files.some(f => f.kind === 'sl') ? 'msr' : 'standard';
    for (const c of classesInSeveralFiles(entries)) msgs.push(`Klassen ${c} finns i flera filer. Tiderna från olika tävlingar rankas då mot varandra.`);
    warnings = msgs;
    rosterDone = false; rosterMsg = '';
  }

  async function onTaFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    done = '';
    try {
      const r = await importEntryFile(f);
      taFile = { name: f.name, entries: r.entries, ...(r.event ? { event: r.event } : {}) };
      taChoices = {};
      entries = applyEntryFile(entries, matchEntries(entries, r.entries));
      warnings = r.warnings.map(w => `${f.name}: ${w}`);
      rosterDone = false; rosterMsg = '';
    } catch (err) { warnings = [`${f.name}: ${(err as Error).message}`]; }
  }

  function removeTa() {
    taFile = null; taChoices = {};
    entries = entries.map(e => (e.manual ? e : { ...e, psl: true }));
    rosterDone = false;
  }

  /** Para ihop en anmäld med en viss åkare i resultatlistan. */
  function chooseTa(key: string, id: string) { taChoices = { ...taChoices, [key]: id }; patch(id, e => ({ ...e, psl: true })); }
  function addFromTa(t: TaEntry) {
    const e = withTa(manualEntry(`m${++manSeq}-${Date.now().toString(36)}`, { firstName: t.firstName, lastName: t.lastName, club: t.club, className: classFor(t, entryClasses) }), $state.snapshot(t) as TaEntry);
    entries = [...entries, e];
    taChoices = { ...taChoices, [t.key]: e.id };
  }
  const entryById = $derived(new Map(entries.map(e => [e.id, e])));
  /** Åkaren vars alla uppgifter visas (klick på namnet). */
  let infoId = $state('');
  const entryExtra = (e: SlEntry): [string, string][] => [
    ['Startnummer i SL-filen', e.manual ? '' : String(e.slBib ?? e.bib)], ['Från fil', e.source ?? (e.manual ? 'För hand' : '')],
    ['Anmäld PSL', e.psl ? 'Ja' : 'Nej'], ...(e.struck ? [['Status', 'Struken'] as [string, string]] : []),
  ];
  const who = (id: string) => { const e = entryById.get(id); return e ? `${e.firstName} ${e.lastName}, ${e.club}, ${e.className}${e.manual ? '' : ` (startnr ${e.bib})`}` : id; };

  function removeFile(prefix: string) {
    entries = entries.filter(e => !e.id.startsWith(prefix));
    files = files.filter(f => f.prefix !== prefix);
    warnings = [];
    if (!entries.length) rosterDone = false;
  }

  function clearAll() {
    entries = []; files = []; warnings = []; taFile = null; taChoices = {}; prequalText = {}; rosterDone = false; rosterMsg = ''; bibText = ''; done = '';
  }

  function demo() {
    const names = [['Erik', 'Lundqvist', 'Åre SLK'], ['Oskar', 'Berg', 'Sundsvalls SLK'], ['Anna', 'Holm', 'Mora SK'], ['Lisa', 'Sandberg', 'Falu SLK'],
      ['Per', 'Wik', 'Östersunds SLK'], ['Karin', 'Dahl', 'Hammarby SLK'], ['Johan', 'Ek', 'Djurgården'], ['Sara', 'Lind', 'IFK Mora']];
    clearAll();
    entries = startlistToEntries(names.map(([f, l, c], i) => ({ id: '', bib: i + 1, firstName: f!, lastName: l!, club: c!, className: 'Exempel' })), 'x-', 'exempel');
    files = [{ prefix: 'x-', name: 'Exempellista', kind: 'startlist', count: 8 }];
    rule = 'standard'; rosterDone = true;
  }

  // Ranking per klass, räknas om när någon avanmäls eller läggs till.
  const rankings = $derived(hasList && rosterDone ? rankAll(entries, rule) : []);

  /** Nummerlappar löpande efter ranking, lägsta klass först. */
  let bibOrder = $state<string[]>([]);
  let bibOrderKey = '';
  $effect(() => {
    const names = rankings.filter(c => c.ranked.length >= 2).map(c => c.className);
    const key = [...names].sort().join('|');
    if (key !== bibOrderKey) { bibOrderKey = key; bibOrder = classBibOrder(names); }
  });
  const moveBib = (i: number, d: -1 | 1) => { const o = [...bibOrder]; [o[i], o[i + d]] = [o[i + d]!, o[i]!]; bibOrder = o; };
  const numbering = $derived(numberByRanking(rankings.filter(c => c.ranked.length >= 2), series, bibOrder));
  const numbered = $derived(rankings.map(c => ({ ...c, ranked: c.ranked.map(r => ({ ...r, bib: numbering.bibs.get(r.id) ?? 0 })) })));
  const classSetups = $derived.by((): ClassSetup[] => numbered.filter(c => c.ranked.length >= 2).map(c => {
    const best: Record<string, number | null> = {};
    for (const r of c.ranked) if (r.prequal) best[r.id] = parseCellRunTime(prequalText[r.id]) ?? null;
    const final = applyPrequal(c, best);
    // SSF TA:s uppgifter om åkaren och klassen följer med in i tävlingen (för en framtida resultatfil).
    const src = new Map(entries.map(e => [e.id, e]));
    const taClass = final.map(r => src.get(r.id)?.taClass).find(Boolean);
    return {
      id: c.className, name: c.className, ...(taClass ? { ta: taClass } : {}),
      racers: final.map(r => {
        const e = src.get(r.id);
        return {
          id: r.id, bib: r.bib, rank: r.rank, firstName: r.firstName, lastName: r.lastName, club: r.club,
          ...(e?.personId ? { personId: e.personId } : {}), ...(e?.born ? { born: e.born } : {}), ...(e?.ta ? { ta: e.ta } : {}),
        };
      }),
    };
  }));
  const tooFew = $derived(rankings.filter(c => c.ranked.length < 2 && c.ranked.length + c.excluded.length > 0 && c.ranked.length > 0).map(c => `${c.className}: bara en åkare, ingen stege.`));

  const ladders = $derived.by((): ClassLadder[] => {
    const out: ClassLadder[] = [];
    for (const c of classSetups) {
      try { out.push({ id: c.id, name: c.name, bracket: createBracket(c.racers, 500_000, { soloRuns: soloRun }) }); } catch { /* visas som varning */ }
    }
    return out;
  });
  const ladderErrors = $derived(classSetups.filter(c => !ladders.some(l => l.id === c.id)).map(c => `${c.name || 'Listan'}: ${c.racers.length < 2 ? 'färre än två åkare' : 'för många åkare (högst 32)'}`));

  // Ny standardordning när klasserna ändras.
  let orderKey = '';
  $effect(() => {
    const key = ladders.map(l => l.id).sort().join('|');
    if (key !== orderKey) { orderKey = key; order = defaultClassOrder(ladders); }
  });
  const schedule = $derived.by((): ScheduledRun[] => {
    const byId = new Map(ladders.map(l => [l.id, l]));
    const list = order.map(id => byId.get(id)).filter((x): x is ClassLadder => !!x);
    return list.length === ladders.length ? buildSchedule(list) : [];
  });
  const labelOf = (lad: ClassLadder[]) => (s: ScheduledRun) => {
    const l = lad.find(x => x.id === s.classId);
    if (!l) return '';
    const h = getHeat(l.bracket, s.heatId);
    return lad.length > 1 ? `${l.name} · ${heatName(l.bracket, h)}` : heatName(l.bracket, h);
  };

  // Ordning för en tävling som redan finns på servern (före start).
  const serverLadders = $derived((conn.state?.classes ?? []).map(c => ({ id: c.id, name: c.name, bracket: c.bracket })));
  async function setServerOrder(o: string[]) { try { await conn.send({ t: 'classOrder', order: o }); } catch { /* visas */ } }

  const num = (s: string) => Number(s.replace(',', '.'));
  const patch = (id: string, f: (e: SlEntry) => SlEntry) => { entries = entries.map(e => (e.id === id ? f(e) : e)); };
  const togglePsl = (id: string) => patch(id, e => ({ ...e, psl: !e.psl }));
  const toggleStruck = (id: string) => patch(id, e => ({ ...e, struck: !e.struck }));
  const removeEntry = (id: string) => { entries = entries.filter(e => e.id !== id); };
  const setClassPsl = (cls: string, v: boolean) => { entries = entries.map(e => (e.className === cls ? { ...e, psl: v } : e)); };
  const entryClasses = $derived([...new Set(entries.map(e => e.className))]);
  /** De som faktiskt kan köra: anmälda, inte strukna och (för MSR) startade i SL eller inlagda för hand. */
  const active = $derived(entries.filter(e => e.psl && !e.struck && (rule === 'standard' || e.manual || startedSl(e))));
  const rosterCount = $derived(active.length);
  const shared = $derived(sharedNumbers(entries));

  function parseBibs(text: string): { bibs: Set<number>; unknown: number[] } {
    const bibs = new Set((text.match(/\d+/g) ?? []).map(Number));
    const known = new Set(entries.filter(e => !e.manual).map(e => e.bib));
    return { bibs, unknown: [...bibs].filter(b => !known.has(b)) };
  }
  function bulk(action: 'only' | 'strike') {
    const { bibs, unknown } = parseBibs(bibText);
    if (!bibs.size) { rosterMsg = 'Skriv in startnummer först, t.ex. 12, 15, 31.'; return; }
    const hit = (e: SlEntry) => !e.manual && bibs.has(e.bib);
    entries = entries.map(e => (action === 'only' ? (e.manual ? e : { ...e, psl: hit(e) }) : hit(e) ? { ...e, struck: true } : e));
    const amb = [...bibs].filter(b => shared.includes(b));
    rosterMsg = `${action === 'only' ? `${bibs.size - unknown.length} markerade som anmälda, övriga avanmälda` : `${bibs.size - unknown.length} strukna`}.${unknown.length ? ` Finns inte i listan: ${unknown.join(', ')}.` : ''}${amb.length ? ` Obs: nr ${amb.join(', ')} finns i flera filer och gällde alla med det numret. Kontrollera i listan.` : ''}`;
  }

  let manSeq = 0;
  function addManual(m: ManualInput): string | null {
    entries = [...entries, manualEntry(`m${++manSeq}-${Date.now().toString(36)}`, m)];
    if (!files.length) rule = 'standard';
    return null;
  }

  let printMode = $state<'list' | 'report' | null>(null);
  /** Utskrift från den inlästa listan, eller från rankingen som tävlingen skapades med. */
  let printFrom = $state<'local' | 'server'>('local');
  const serverPrint = $derived(conn.state?.rankingPrint ?? null);
  /** Klasserna i nummerlappsordning (för utskrifterna). */
  const rankingsInOrder = $derived([...numbered].sort((a, b) => {
    const ia = bibOrder.indexOf(a.className), ib = bibOrder.indexOf(b.className);
    return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
  }));
  async function printOut(m: 'list' | 'report', from: 'local' | 'server' = 'local') {
    printMode = m; printFrom = from;
    await tick();
    window.print();
  }
  $effect(() => {
    const after = () => (printMode = null);
    window.addEventListener('afterprint', after);
    return () => window.removeEventListener('afterprint', after);
  });

  const runText = (e: SlEntry, r: SlRun) => (r.status === 'OK' ? t(r.timeUs) : e.manual ? '–' : r.status);
  const missingPrequal = $derived(rankings.some(c => c.ranked.some(r => r.prequal && parseCellRunTime(prequalText[r.id]) === undefined)));
  const canCreate = $derived(ladders.length > 0 && !ladderErrors.length && !numbering.missing && !series.error && (!started || fresh));

  async function create() {
    const p = num(penalty);
    if (!(p > 0 && p <= 2)) { conn.error = 'Tidspåslaget ska vara mellan 0 och 2 sekunder'; return; }
    busy = true;
    try {
      await conn.send({
        t: 'setup', name: name.trim() || 'Parallellslalom', penaltyUs: Math.round(p * 1e6), soloRun,
        channels: conn.clock?.channels ?? { red: 1, blue: 4 },
        classes: $state.snapshot(classSetups), order: $state.snapshot(order),
        rankingPrint: { rule, rankings: $state.snapshot(rankingsInOrder) as ClassRanking[], prequalText: $state.snapshot(prequalText) },
        ...(started ? { fresh: true } : {}),
        ...(taFile?.event ? { ta: $state.snapshot(taFile.event) } : {}),
      });
      fresh = false;
      done = `Klart: ${ladders.length === 1 ? 'stegen' : `${ladders.length} stegar`} med ${ladders.reduce((n, l) => n + Object.keys(l.bracket.racers).length, 0)} åkare, ${schedule.length} heat.`;
    } catch { /* conn.error visas */ } finally { busy = false; }
  }

  const t = (us: number | undefined) => (us ? formatSeconds(us, 2) : '');
</script>

<main>
  <h1>{TITLE[tab]}</h1>

  {#if tab === 'ranking' && !(hasList && rosterDone) && !serverPrint}
    <p class="muted">Läs in anmälningarna och tryck "Klar, ranka" under <a href="#/anmalda">Anmälda</a> först.</p>
  {/if}
  {#if tab === 'ranking' && serverPrint && !(hasList && rosterDone)}
    <section class="card">
      <h2>Ranking för {conn.state?.name || 'tävlingen'}</h2>
      <p class="muted">Rankingen som stegarna skapades med. Kan skrivas ut när som helst, även när tävlingen har börjat.</p>
      <div class="row">
        <button class="btn" onclick={() => printOut('list', 'server')}>Skriv ut rankinglista för nummerlappar</button>
        <button class="btn" onclick={() => printOut('report', 'server')}>Skriv ut rankingrapport</button>
      </div>
    </section>
  {/if}

  {#if tab === 'anmalda'}
  <section class="card">
    <h2>Läs in filer</h2>
    <p class="muted">
      <strong>Resultat från slalom (Excel)</strong> med kolumnerna Startnr, Förnamn, Efternamn, Klubb, Klass, Tid Åk 1, Status 1, Tid Åk 2 och Status 2.
      <strong>Eller en startlista</strong> (CSV eller Excel) med Startnr, Namn, Klubb och gärna Klass. Tävlar klasserna i olika tävlingar kan du läsa in en fil per tävling, en i taget eller flera på en gång.
      <strong>Anmälningsfilen från SSF TA</strong> (zip-filen SSFEntry som den laddas ner, eller .xls inuti den) talar om vilka som är anmälda till parallellen. Bara de får köra, även om fler finns i resultatlistan.
    </p>
    <div class="row">
      <label>{files.length ? 'Lägg till fil' : 'Fil'}<input type="file" accept=".csv,.txt,.xlsx" multiple onchange={onFiles} /></label>
      <label>Namnkolumnen i startlistor
        <select bind:value={nameOrder}>
          <option value="first-last">Förnamn Efternamn</option>
          <option value="last-first">Efternamn Förnamn</option>
        </select>
      </label>
      <label>Anmälningsfil från SSF TA<input type="file" accept=".zip,.xml,.xls,.xlsx,.csv,.txt" onchange={onTaFile} /></label>
      {#if !files.length}<button class="btn" onclick={demo}>Använd exempellista</button>{/if}
    </div>
    {#if files.length}
      <ul class="files">
        {#each files as f (f.prefix)}
          <li><span>{f.name}</span><span class="muted">{f.count} åkare · {f.kind === 'sl' ? 'SL-resultat' : 'startlista'}</span>
            <button class="btn small" onclick={() => removeFile(f.prefix)}>Ta bort filen</button></li>
        {/each}
      </ul>
    {/if}
    {#if taFile}
      <ul class="files">
        <li><span>{taFile.name}</span><span class="muted">{taFile.entries.length} anmälda · anmälningsfil SSF TA</span>
          <button class="btn small" onclick={removeTa}>Ta bort filen</button></li>
      </ul>
      {#if !files.some(f => f.kind === 'sl')}<p class="note">Rankingen görs från resultatlistan i slalom (tidkval finns inte än). Läs in resultatlistan också.</p>{/if}
    {/if}
    {#if files.length || taFile}<button class="btn small" onclick={clearAll}>Börja om med tom lista</button>{/if}
    {#each warnings as w}<p class="note">{w}</p>{/each}
  </section>

  <section class="card">
    <h2>Anmälda till PSL</h2>
    <div class="row">
      <label class="grow">Nummerlappar till parallellen<input bind:value={seriesText} placeholder="t.ex. 2-99, 121-188" /></label>
      <label>Kvalregel
        <select bind:value={rule} onchange={() => (prequalText = {})}>
          <option value="msr">MSR PSL (efter SL-tider)</option>
          <option value="standard">Standard (efter startnummer i listan)</option>
        </select>
      </label>
    </div>
    {#if series.error}<p class="note">{series.error}</p>
    {:else}<p class="muted small">{series.ranges.length ? (series.ranges.some(r => r[1] >= OPEN_BIB_END) ? 'Sista serien är öppen uppåt. ' : `${seriesSize(series)} nummer. `) : 'Tomt = från 1. '}Nummerlapparna delas ut löpande efter rankingen, med början på lägsta klassen (yngst, damer före herrar).</p>{/if}

    {#if rosterDone}
      <p><strong>{rosterCount} av {entries.length}</strong> åkare är med. Strukna och ej anmälda står sist i varje klass nedan.
        <button class="btn" onclick={() => (rosterDone = false)}>Ändra anmälningar</button></p>
    {:else}
      {#if taResult && hasList}
        <div class="ta">
          <p><strong>Anmälningsfilen:</strong> {taResult.matched.length} av {taFile?.entries.length} anmälda finns i listan nedan.
            {taResult.notEntered.length} i resultatlistan är inte anmälda och har bockats ur.</p>
          {#if taResult.ambiguous.length}
            <p class="warn"><strong>Varning: samma namn, klass och klubb ger flera träffar</strong> ({taResult.ambiguous.length}). Välj vilken åkare i resultatlistan som är anmäld.</p>
            <ul>{#each taResult.ambiguous as a (a.ta.key)}
              <li>{a.ta.firstName} {a.ta.lastName} ({a.ta.club}, {a.ta.className || 'ingen klass'}):
                {#each a.candidates as id (id)}<button class="btn small" onclick={() => chooseTa(a.ta.key, id)}>{who(id)}</button> {/each}</li>
            {/each}</ul>
          {/if}
          {#if taResult.missing.length}
            <p><strong>Saknas i resultatlistan</strong> ({taResult.missing.length}): inget IdrottsID eller namn + klass + klubb stämmer. Läggs de till för hand lottas de sist i klassen.</p>
            {#if taResult.missing.length > 1}<button class="btn small" onclick={() => taResult?.missing.forEach(addFromTa)}>Lägg till alla {taResult.missing.length} för hand</button>{/if}
            <ul>{#each taResult.missing as t (t.key)}
              <li>{t.firstName} {t.lastName} ({t.club}, {t.className || 'ingen klass'})
                <button class="btn small" onclick={() => addFromTa(t)}>Lägg till för hand</button></li>
            {/each}</ul>
          {/if}
        </div>
      {/if}
      {#if hasList}
        <p class="muted">Bocka ur dem som inte är anmälda till parallellen, markera strukna och lägg till efteranmälda. Rankingen och stegarna görs först när du är klar här.</p>
        <div class="row">
          <label class="grow">Startnummer i filen<input bind:value={bibText} placeholder="t.ex. 12, 15, 31" /></label>
          <button class="btn" onclick={() => bulk('only')} title="Alla andra blir avanmälda">Bara dessa är anmälda</button>
          <button class="btn" onclick={() => bulk('strike')}>Stryk dessa</button>
        </div>
        {#if rosterMsg}<p class="muted" role="status">{rosterMsg}</p>{/if}
      {:else}
        <p class="muted">Läs in en fil ovan, eller lägg in åkarna för hand här nedanför.</p>
      {/if}
      {#each entryClasses as cls (cls)}
        {@const list = entries.filter(e => e.className === cls).sort((a, b) => (a.manual ? 1e9 : a.bib) - (b.manual ? 1e9 : b.bib))}
        <details open={isOpen(`a:${cls}`, entryClasses.length <= 2)} ontoggle={onToggle(`a:${cls}`)}>
          <summary><strong>{cls}</strong> · {list.filter(e => e.psl && !e.struck).length} av {list.length} med</summary>
          <div class="row"><button class="btn small" onclick={() => setClassPsl(cls, true)}>Alla anmälda</button>
            <button class="btn small" onclick={() => setClassPsl(cls, false)}>Ingen anmäld</button></div>
          <div class="scroll">
            <table>
              <thead><tr><th>Anmäld PSL</th><th>Struken</th><th>Startnr</th><th>Namn</th><th>Klubb</th><th>Åk 1</th><th>Åk 2</th><th>Från</th></tr></thead>
              <tbody>
                {#each list as e (e.id)}
                  <tr class:out={!e.psl || e.struck}>
                    <td><input type="checkbox" checked={e.psl} onchange={() => togglePsl(e.id)} aria-label="{e.firstName} {e.lastName} anmäld till PSL" /></td>
                    <td><input type="checkbox" checked={e.struck ?? false} onchange={() => toggleStruck(e.id)} aria-label="{e.firstName} {e.lastName} struken" /></td>
                    <td class="tabular">{e.manual ? '–' : e.bib}</td>
                    <td><button class="linkish" aria-expanded={infoId === e.id} title="Visa alla uppgifter" onclick={() => (infoId = infoId === e.id ? '' : e.id)}>{e.firstName} {e.lastName}</button></td><td>{e.club}</td>
                    <td class="tabular">{runText(e, e.run1)}</td>
                    <td class="tabular">{runText(e, e.run2)}</td>
                    <td>{#if e.manual}<span class="tag">För hand</span> <button class="link" onclick={() => removeEntry(e.id)}>Ta bort</button>{:else}<span class="tag">{e.source}</span>{/if}</td>
                  </tr>
                  {#if infoId === e.id}<tr class="inforow"><td colspan="8"><RacerInfo racer={{ ...e, bib: 0 }} className={e.className} cls={e.taClass} extra={entryExtra(e)} /></td></tr>{/if}
                {/each}
              </tbody>
            </table>
          </div>
        </details>
      {/each}
      <details open={isOpen('add', !hasList)} ontoggle={onToggle('add')}>
        <summary><strong>Lägg till åkare</strong></summary>
        <AddRacer classes={entryClasses} withTimes={rule === 'msr'} onadd={addManual} />
        {#if rule === 'msr'}<p class="muted small">Utan SL-tider lottas åkaren sist i klassen. Fyll i tiderna om åkaren körde SL men saknas i filen.</p>{/if}
      </details>
      {#if shared.length}<p class="muted small">Startnummer som finns i flera filer: {shared.join(', ')}. Det gör inget, åkarna hålls isär och får nya nummerlappar efter rankingen.</p>{/if}
      {#if hasList}
        <div class="row"><button class="btn go" onclick={() => { rosterDone = true; rosterMsg = ''; location.hash = '#/ranking'; }} disabled={!rosterCount}>Klar, ranka {rule === 'msr' ? 'enligt MSR' : 'efter startnummer'} ({rosterCount} åkare)</button></div>
      {/if}
    {/if}
  </section>

  {/if}

  {#if tab === 'ranking' && hasList && rosterDone}
    <section class="card">
      <h2>Ranking per klass ({rule === 'msr' ? 'MSR PSL' : 'standard'})</h2>
      {#if rule === 'msr'}
        <p class="muted">Rankingen: ¼ av stegen på åk 1, ¼ på åk 2, ¼ på åk 1, resten på åk 2, sist lottning på startnummer i SL. Bockar du ur någon här flyttar alla under upp ett steg.</p>
      {:else}
        <p class="muted">Lägst startnummer i startlistan är rank 1 i klassen.</p>
      {/if}
      {#each numbered as c (c.className)}
        <details open={isOpen(`r:${c.className}`, rankings.length <= 2)} ontoggle={onToggle(`r:${c.className}`)}>
          <summary><strong>{c.className}</strong> · {c.ranked.length} åkare · {c.ranked.length >= 2 ? `${c.ladderSize}-stege` : 'för få för en stege'}{c.prequalSlots ? ` · förkval om ${c.prequalSlots} platser` : ''}{c.excluded.length ? ` · ${c.excluded.length} ej med` : ''}</summary>
          <div class="scroll">
            <table>
              <thead><tr><th>Rank</th><th>PSL</th><th>Nummerlapp</th><th>Startnr</th><th>Namn</th><th>Klubb</th>{#if rule === 'msr'}<th>Åk 1</th><th>Åk 2</th>{/if}<th>Grund</th>{#if c.prequalSlots}<th>Förkval, bästa tid</th>{/if}</tr></thead>
              <tbody>
                {#each c.ranked as r (r.id)}
                  <tr class:pq={r.prequal}>
                    <td class="tabular">{r.rank}</td>
                    <td><input type="checkbox" checked={r.psl} onchange={() => togglePsl(r.id)} aria-label="{r.firstName} {r.lastName} kör PSL" /></td>
                    <td class="tabular"><strong>{r.bib || '–'}</strong></td><td class="tabular">{r.slBib ?? '–'}</td><td><button class="linkish" aria-expanded={infoId === r.id} title="Visa alla uppgifter" onclick={() => (infoId = infoId === r.id ? '' : r.id)}>{r.firstName} {r.lastName}</button>{#if r.manual} <span class="tag">för hand</span>{/if}</td><td>{r.club}</td>
                    {#if rule === 'msr'}
                      <td class="tabular">{runText(r, r.run1)}</td>
                      <td class="tabular">{runText(r, r.run2)}</td>
                    {/if}
                    <td>{r.basis}</td>
                    {#if c.prequalSlots}<td>{#if r.prequal}<input class="pqin" bind:value={prequalText[r.id]} placeholder="ss,hh" inputmode="decimal" />{/if}</td>{/if}
                  </tr>
                  {#if infoId === r.id}{@const src = entryById.get(r.id) ?? r}<tr class="inforow"><td colspan={7 + (rule === 'msr' ? 2 : 0) + (c.prequalSlots ? 1 : 0)}><RacerInfo racer={{ ...src, bib: r.bib }} className={c.className} cls={src.taClass} extra={[...entryExtra(src), ['Rank', String(r.rank)], ['Grund', r.basis]]} /></td></tr>{/if}
                {/each}
                {#each c.excluded as x (x.entry.id)}
                  <tr class="out">
                    <td>–</td>
                    <td>{#if x.reason === 'Inte anmäld till PSL'}<input type="checkbox" checked={false} onchange={() => togglePsl(x.entry.id)} aria-label="{x.entry.firstName} {x.entry.lastName} kör PSL" />{/if}</td>
                    <td></td><td class="tabular">{x.entry.manual ? '–' : x.entry.bib}</td><td>{x.entry.firstName} {x.entry.lastName}</td><td>{x.entry.club}</td>
                    <td colspan={rule === 'msr' ? 3 : 1}>{x.reason}</td>{#if c.prequalSlots}<td></td>{/if}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </details>
      {/each}
      <details open={isOpen('add2', false)} ontoggle={onToggle('add2')}>
        <summary><strong>Lägg till åkare</strong> (efteranmäld)</summary>
        <AddRacer classes={entryClasses} withTimes={rule === 'msr'} onadd={addManual} />
        <p class="muted small">Åkaren rankas direkt enligt regeln. {rule === 'msr' ? 'Utan SL-tider hamnar åkaren sist i klassen (lottning).' : ''}</p>
      </details>
      {#if numbering.ranges.length}
        <h3>Nummerlappar</h3>
        <p class="muted small">Standard är lägsta klassen först, damklass före herrklass. Ändra ordningen med pilarna.</p>
        <ol class="biborder">
          {#each bibOrder as cls, i (cls)}
            {@const r = numbering.ranges.find(x => x.className === cls)}
            <li><span class="bo-name">{cls}</span><span class="tabular">{r ? `${r.first}–${r.last}` : ''}</span>
              <button class="btn small" disabled={i === 0} onclick={() => moveBib(i, -1)} aria-label="Flytta {cls} upp">▲</button>
              <button class="btn small" disabled={i === bibOrder.length - 1} onclick={() => moveBib(i, 1)} aria-label="Flytta {cls} ned">▼</button></li>
          {/each}
        </ol>
        <button class="btn small" onclick={() => (bibOrder = classBibOrder(bibOrder))}>Standardordning</button>
      {/if}
      {#if numbering.missing}<p class="note">Nummerlapparna räcker inte: {numbering.missing} åkare saknar nummer. Utöka serierna under Anmälda.</p>{/if}
      <div class="row">
        <button class="btn" onclick={() => printOut('list')}>Skriv ut rankinglista för nummerlappar</button>
        <button class="btn" onclick={() => printOut('report')}>Skriv ut rankingrapport</button>
      </div>
      <p class="muted small">Utskrifterna går i nummerlappsordning. Välj "Spara som PDF" i utskriftsrutan för att få en fil.</p>
      {#each [...ladderErrors, ...tooFew] as w}<p class="note">{w}</p>{/each}
      {#if missingPrequal}<p class="note">Förkval: fyll i bästa tid för dem som körde. Saknas tider fylls platserna efter rankingen.</p>{/if}
      <p><a class="btn" href="#/klassordning">Vidare till klassordning och stegar ›</a></p>
    </section>
  {/if}

  {#if tab === 'klassordning' && !(hasList && rosterDone) && serverLadders.length <= 1}
    <p class="muted">{serverLadders.length ? 'Stegen är skapad. Med en klass finns ingen ordning att välja.' : 'Läs in anmälningar och ranka först (Anmälda, sedan Ranking och nummerlappar).'}</p>
  {/if}
  {#if tab !== 'klassordning'}
    <!-- inget -->
  {:else if ladders.length > 1 && hasList && rosterDone}
    <section class="card">
      <h2>Klassordning och körschema</h2>
      <p class="muted">Standard är utifrån och in: stora stegar börjar och de mindre klasserna kommer in när de stora nått samma omgång. Inom varje omgång går klasserna i ordningen nedan. Heaten numreras i körordning.</p>
      <ClassOrder items={ladders.map(l => ({ id: l.id, name: l.name, size: l.bracket.size, count: Object.keys(l.bracket.racers).length }))}
        {order} onchange={o => (order = o)} onreset={() => (order = defaultClassOrder(ladders))} {schedule} labelOf={labelOf(ladders)} />
    </section>
  {:else if !hasList && serverLadders.length > 1}
    <section class="card">
      <h2>Klassordning och körschema</h2>
      {#if started}<p class="muted">Tävlingen har börjat, så ordningen är låst.</p>{/if}
      <ClassOrder items={serverLadders.map(l => ({ id: l.id, name: l.name, size: l.bracket.size, count: Object.keys(l.bracket.racers).length }))}
        order={serverLadders.map(l => l.id)} onchange={setServerOrder} onreset={() => setServerOrder(defaultClassOrder(serverLadders))}
        schedule={conn.state?.schedule ?? []} labelOf={labelOf(serverLadders)} disabled={started} />
    </section>
  {/if}

  {#if tab === 'tavling'}
  <section class="card">
    <h2>Tävling</h2>
    <div class="row">
      <label class="grow">Tävlingens namn<input bind:value={name} placeholder="t.ex. Mid Sweden Race PSL" /></label>
      <label>Tidspåslag (s)<input bind:value={penalty} inputmode="decimal" size="5" /></label>
    </div>
    <p class="muted">Tidspåslaget är högsta differensen i åk 1 och straffet för fel i åk 1. Rekommenderat 0,50 s (618.1).</p>
    <label class="check"><input type="checkbox" bind:checked={soloRun} disabled={started && !fresh} /> Ensamåk när motståndare saknas</label>
    <p class="muted">När stegen inte är full och en åkare saknar motståndare åker åkaren åk 1 ensam och går vidare; åk 2 utgår. Ensamåket får heatnummer. Utan bock går åkaren vidare utan att åka (walk over). Gäller när stegarna skapas.</p>
    <p class="muted">Klockans anslutning och kanaler ställs in under ⚙ <a href="#/utrustning">Klocka</a>, skylten under ⚙ <a href="#/skylt">Skylt</a>.</p>
    <p class="muted small">Tävlingens namn och tidspåslag används när stegarna skapas under <a href="#/klassordning">Klassordning och stegar</a>.</p>
  </section>
  {/if}


  {#if tab === 'klassordning' && hasList && rosterDone && ladders.length <= 1}
    <p class="muted">{ladders.length ? `En klass (${ladders[0]?.name}), så det finns ingen ordning att välja.` : 'Ingen klass har minst två åkare.'} Stegen får namnet och tidspåslaget under <a href="#/start">Tävling</a>.</p>
  {/if}
  {#if tab === 'klassordning' && hasList && rosterDone}
    <section class="actions">
      <button class="btn go" onclick={create} disabled={busy || !canCreate}>{started ? 'Starta ny tävling' : ladders.length > 1 ? 'Skapa stegarna' : 'Skapa stegen'}</button>
      {#if started}
        <label class="check"><input type="checkbox" bind:checked={fresh} /> Ja, avsluta pågående tävling och börja om. Resultaten finns kvar i loggen.</label>
      {:else if conn.state?.classes.length}<span class="muted">Den befintliga tävlingen ersätts.</span>{/if}
    </section>
  {/if}
  {#if printMode && printFrom === 'server' && serverPrint}<RankingPrint mode={printMode} meta={metaLine(openInfo(conn.library))} title={conn.state?.name ?? name} rule={serverPrint.rule} rankings={serverPrint.rankings} prequalText={serverPrint.prequalText} />
  {:else if printMode}<RankingPrint mode={printMode} meta={metaLine(openInfo(conn.library))} title={name} {rule} rankings={rankingsInOrder} {prequalText} />{/if}
  {#if done}<p class="ok" role="status">{done} <a href="#/">Till tidtagningen</a></p>{/if}
  {#if conn.error}<p class="note" role="alert">{conn.error}</p>{/if}
</main>

<style>
  main { max-width: 1100px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; gap: 20px; }
  h1 { font-size: 28px; } h2 { font-size: 20px; margin-bottom: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 8px 0; }
  .grow { flex: 1 1 280px; }
  .scroll { max-height: 420px; overflow: auto; border: 1px solid var(--line-2); border-radius: 8px; margin: 8px 0 12px; }
  details { border-top: 1px solid var(--line-2); padding: 8px 0; }
  summary { cursor: pointer; padding: 4px 0; }
  tr.pq { background: var(--warn-bg); }
  tr.out td { color: var(--muted); }
  td input[type='checkbox'] { min-height: 0; width: 18px; height: 18px; }
  .btn.small { min-height: 30px; padding: 2px 10px; font-size: 14px; }
  .tag { font-size: 12px; color: var(--muted); }
  .files { display: flex; flex-direction: column; gap: 4px; margin: 8px 0; }
  .files li { display: flex; gap: 10px; align-items: center; }
  .ta { border-left: 3px solid var(--blue); padding: 4px 12px; margin: 8px 0; }
  .ta .warn { color: var(--amber); }
  .ta ul { margin: 4px 0 10px; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
  h3 { font-size: 16px; margin-top: 12px; }
  .biborder { margin: 6px 0 8px 22px; display: flex; flex-direction: column; gap: 4px; max-width: 420px; }
  .biborder li { display: flex; gap: 8px; align-items: center; }
  .bo-name { flex: 1; font-weight: 600; }
  .pqin { min-height: 32px; width: 90px; }
  .actions { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .ok { color: var(--green); font-weight: 600; }
  .check { flex-direction: row; align-items: center; font-weight: 400; }
  .check input { min-height: 0; width: 20px; height: 20px; }
  .linkish { background: none; border: 0; padding: 0; font: inherit; color: inherit; cursor: pointer; text-align: left; text-decoration: underline dotted; text-underline-offset: 3px; }
  .inforow td { padding-top: 0; }
</style>
