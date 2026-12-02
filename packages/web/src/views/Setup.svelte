<script lang="ts">
  import type { ClassLadder, Racer, ScheduledRun, SlEntry } from '@psl/core';
  import { applyPrequal, buildSchedule, createBracket, defaultClassOrder, getHeat, ladderSizeFor, msrRankAll, formatSeconds } from '@psl/core';
  import type { ClassSetup } from '@psl/server';
  import type { Connection } from '../lib/conn.svelte';
  import { importFile, parseRunTime, type ImportedRacer } from '../lib/import';
  import { heatName } from '../lib/classes';
  import ClockSettings from '../components/ClockSettings.svelte';
  import ClassOrder from '../components/ClassOrder.svelte';

  let { conn }: { conn: Connection } = $props();

  let name = $state('');
  let penalty = $state('0,50');
  let chStart = $state('1');
  let chRed = $state('2');
  let chBlue = $state('3');
  let nameOrder = $state<'first-last' | 'last-first'>('first-last');
  let kind = $state<'none' | 'startlist' | 'sl'>('none');
  let startlist = $state<ImportedRacer[]>([]);
  let entries = $state<SlEntry[]>([]);
  let prequalText = $state<Record<number, string>>({});
  let warnings = $state<string[]>([]);
  let fileName = $state('');
  let busy = $state(false);
  let done = $state('');
  let fresh = $state(false);
  let order = $state<string[]>([]);
  /** Anmälningarna är granskade; först då rankas klasserna och stegarna byggs. */
  let rosterDone = $state(false);
  let bibText = $state('');
  let rosterMsg = $state('');
  /** Vilka klasser som är utfällda. Sparas så att listan inte fälls ihop när en åkare bockas ur. */
  let openCls = $state<Record<string, boolean>>({});
  const isOpen = (key: string, def: boolean) => openCls[key] ?? def;
  const onToggle = (key: string) => (e: Event) => { openCls[key] = (e.currentTarget as HTMLDetailsElement).open; };

  let filled = false;
  $effect(() => {
    const st = conn.state;
    if (!st || filled) return;
    filled = true;
    if (st.classes.length) {
      name = st.name;
      penalty = (st.penaltyUs / 1e6).toFixed(2).replace('.', ',');
      chStart = st.channels.start !== undefined ? String(st.channels.start) : '';
      chRed = String(st.channels.red); chBlue = String(st.channels.blue);
    }
  });

  const started = $derived(conn.state?.started ?? false);
  let lastFile: File | null = null;

  async function onFile(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    lastFile = f;
    await load(f);
  }
  async function load(f: File) {
    fileName = f.name; done = '';
    try {
      const r = await importFile(f, nameOrder);
      warnings = r.warnings;
      if (r.kind === 'sl') {
        kind = 'sl'; entries = r.entries; startlist = []; prequalText = {}; rosterDone = false; rosterMsg = ''; bibText = '';
        if (r.title && !name) name = r.title.replace(/\bSL\b/, 'PSL');
      } else { kind = 'startlist'; startlist = r.racers; entries = []; }
    } catch (err) { kind = 'none'; warnings = [(err as Error).message]; }
  }

  function demo() {
    const names = [['Erik', 'Lundqvist', 'Åre SLK'], ['Oskar', 'Berg', 'Sundsvalls SLK'], ['Anna', 'Holm', 'Mora SK'], ['Lisa', 'Sandberg', 'Falu SLK'],
      ['Per', 'Wik', 'Östersunds SLK'], ['Karin', 'Dahl', 'Hammarby SLK'], ['Johan', 'Ek', 'Djurgården'], ['Sara', 'Lind', 'IFK Mora']];
    startlist = names.map(([f, l, c], i) => ({ id: `b${i + 1}`, bib: i + 1, firstName: f!, lastName: l!, club: c! }));
    kind = 'startlist'; warnings = ['Exempellista med 8 åkare.']; fileName = 'exempel';
  }

  // MSR-ranking per klass, räknas om när någon avanmäls.
  const rankings = $derived(kind === 'sl' && rosterDone ? msrRankAll(entries) : []);

  const classSetups = $derived.by((): ClassSetup[] => {
    if (kind === 'sl') {
      return rankings.filter(c => c.ranked.length >= 2).map(c => {
        const best: Record<number, number | null> = {};
        for (const r of c.ranked) if (r.prequal) best[r.bib] = parseRunTime(prequalText[r.bib]) ?? null;
        const final = applyPrequal(c, best);
        return { id: c.className, name: c.className, racers: final.map(r => ({ id: `b${r.bib}`, bib: r.bib, rank: r.rank, firstName: r.firstName, lastName: r.lastName, club: r.club })) };
      });
    }
    if (kind === 'startlist') {
      const groups = new Map<string, Racer[]>();
      for (const r of startlist) {
        const { className, ...racer } = r;
        const k = className ?? '';
        groups.set(k, [...(groups.get(k) ?? []), racer]);
      }
      return [...groups].map(([k, racers]) => ({ id: k || 'A', name: k, racers }));
    }
    return [];
  });

  const ladders = $derived.by((): ClassLadder[] => {
    const out: ClassLadder[] = [];
    for (const c of classSetups) {
      try { out.push({ id: c.id, name: c.name, bracket: createBracket(c.racers, 500_000) }); } catch { /* visas som varning */ }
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
  const togglePsl = (bib: number) => { entries = entries.map(e => (e.bib === bib ? { ...e, psl: !e.psl } : e)); };
  const toggleStruck = (bib: number) => { entries = entries.map(e => (e.bib === bib ? { ...e, struck: !e.struck } : e)); };
  const setClassPsl = (cls: string, v: boolean) => { entries = entries.map(e => (e.className === cls ? { ...e, psl: v } : e)); };
  const entryClasses = $derived([...new Set(entries.map(e => e.className))]);
  const rosterCount = $derived(entries.filter(e => e.psl && !e.struck).length);
  function parseBibs(text: string): { bibs: Set<number>; unknown: number[] } {
    const bibs = new Set((text.match(/\d+/g) ?? []).map(Number));
    const known = new Set(entries.map(e => e.bib));
    return { bibs, unknown: [...bibs].filter(b => !known.has(b)) };
  }
  function bulk(action: 'only' | 'strike') {
    const { bibs, unknown } = parseBibs(bibText);
    if (!bibs.size) { rosterMsg = 'Skriv in startnummer först, t.ex. 12, 15, 31.'; return; }
    entries = entries.map(e => (action === 'only' ? { ...e, psl: bibs.has(e.bib) } : bibs.has(e.bib) ? { ...e, struck: true } : e));
    rosterMsg = `${action === 'only' ? `${bibs.size - unknown.length} markerade som anmälda, övriga avanmälda` : `${bibs.size - unknown.length} strukna`}.${unknown.length ? ` Finns inte i filen: ${unknown.join(', ')}.` : ''}`;
  }
  const missingPrequal = $derived(rankings.some(c => c.ranked.some(r => r.prequal && parseRunTime(prequalText[r.bib]) === undefined)));
  const canCreate = $derived(ladders.length > 0 && !ladderErrors.length && (!started || fresh));

  async function create() {
    const p = num(penalty);
    if (!(p > 0 && p <= 2)) { conn.error = 'Tidspåslaget ska vara mellan 0 och 2 sekunder'; return; }
    busy = true;
    try {
      await conn.send({
        t: 'setup', name: name.trim() || 'Parallellslalom', penaltyUs: Math.round(p * 1e6),
        channels: { ...(chStart ? { start: num(chStart) } : {}), red: num(chRed), blue: num(chBlue) },
        classes: $state.snapshot(classSetups), order: $state.snapshot(order),
        ...(started ? { fresh: true } : {}),
      });
      fresh = false;
      done = `Klart: ${ladders.length === 1 ? 'stegen' : `${ladders.length} stegar`} med ${ladders.reduce((n, l) => n + Object.keys(l.bracket.racers).length, 0)} åkare, ${new Set(schedule.map(s => s.heatNo)).size} heat.`;
    } catch { /* conn.error visas */ } finally { busy = false; }
  }

  async function saveChannels() {
    try {
      await conn.send({ t: 'channels', channels: { ...(chStart ? { start: num(chStart) } : {}), red: num(chRed), blue: num(chBlue) } });
      done = 'Kanalerna är sparade.';
    } catch { /* visas */ }
  }
  const t = (us: number | undefined) => (us ? formatSeconds(us, 2) : '');
</script>

<main>
  <h1>Startlista och inställningar</h1>

  <section class="card">
    <h2>1. Läs in anmälningar</h2>
    <p class="muted">
      <strong>Resultat från slalom (Excel)</strong> med kolumnerna Startnr, Förnamn, Efternamn, Klubb, Klass, Tid Åk 1, Status 1, Tid Åk 2 och Status 2.
      Varje klass rankas då enligt MSR PSL. <strong>Eller en startlista</strong> (CSV eller Excel) med Startnr, Namn, Klubb och gärna Klass, där startnumret är seedningen.
    </p>
    <div class="row">
      <label>Fil<input type="file" accept=".csv,.txt,.xlsx" onchange={onFile} /></label>
      {#if kind !== 'sl'}
        <label>Namnkolumnen
          <select bind:value={nameOrder} onchange={() => lastFile && load(lastFile)}>
            <option value="first-last">Förnamn Efternamn</option>
            <option value="last-first">Efternamn Förnamn</option>
          </select>
        </label>
      {/if}
      <button class="btn" onclick={demo}>Använd exempellista</button>
    </div>
    {#each [...warnings, ...ladderErrors] as w}<p class="note">{w}</p>{/each}
  </section>

  {#if kind === 'sl'}
    <section class="card">
      <h2>2. Anmälda till PSL</h2>
      {#if rosterDone}
        <p><strong>{rosterCount} av {entries.length}</strong> åkare är med. Strukna och ej anmälda står sist i varje klass nedan.
          <button class="btn" onclick={() => (rosterDone = false)}>Ändra anmälningar</button></p>
      {:else}
        <p class="muted">Från {fileName}. Bocka ur dem som inte är anmälda till parallellen och markera strukna. Rankingen och stegarna görs först när du är klar här.</p>
        <div class="row">
          <label class="grow">Startnummer<input bind:value={bibText} placeholder="t.ex. 12, 15, 31" /></label>
          <button class="btn" onclick={() => bulk('only')} title="Alla andra blir avanmälda">Bara dessa är anmälda</button>
          <button class="btn" onclick={() => bulk('strike')}>Stryk dessa</button>
        </div>
        {#if rosterMsg}<p class="muted" role="status">{rosterMsg}</p>{/if}
        {#each entryClasses as cls (cls)}
          {@const list = entries.filter(e => e.className === cls).sort((a, b) => a.bib - b.bib)}
          <details open={isOpen(`a:${cls}`, entryClasses.length <= 2)} ontoggle={onToggle(`a:${cls}`)}>
            <summary><strong>{cls}</strong> · {list.filter(e => e.psl && !e.struck).length} av {list.length} med</summary>
            <div class="row"><button class="btn small" onclick={() => setClassPsl(cls, true)}>Alla anmälda</button>
              <button class="btn small" onclick={() => setClassPsl(cls, false)}>Ingen anmäld</button></div>
            <div class="scroll">
              <table>
                <thead><tr><th>Anmäld PSL</th><th>Struken</th><th>Startnr</th><th>Namn</th><th>Klubb</th><th>Åk 1</th><th>Åk 2</th></tr></thead>
                <tbody>
                  {#each list as e (e.bib)}
                    <tr class:out={!e.psl || e.struck}>
                      <td><input type="checkbox" checked={e.psl} onchange={() => togglePsl(e.bib)} aria-label="{e.firstName} {e.lastName} anmäld till PSL" /></td>
                      <td><input type="checkbox" checked={e.struck ?? false} onchange={() => toggleStruck(e.bib)} aria-label="{e.firstName} {e.lastName} struken" /></td>
                      <td class="tabular">{e.bib}</td><td>{e.firstName} {e.lastName}</td><td>{e.club}</td>
                      <td class="tabular">{e.run1.status === 'OK' ? t(e.run1.timeUs) : e.run1.status}</td>
                      <td class="tabular">{e.run2.status === 'OK' ? t(e.run2.timeUs) : e.run2.status}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          </details>
        {/each}
        <div class="row"><button class="btn go" onclick={() => { rosterDone = true; rosterMsg = ''; }} disabled={!rosterCount}>Klar, ranka enligt MSR ({rosterCount} åkare)</button></div>
      {/if}
    </section>
  {/if}

  {#if kind === 'sl' && rosterDone}
    <section class="card">
      <h2>3. Ranking per klass (MSR PSL)</h2>
      <p class="muted">Rankingen: ¼ av stegen på åk 1, ¼ på åk 2, ¼ på åk 1, resten på åk 2, sist lottning på startnummer. Bockar du ur någon här flyttar alla under upp ett steg.</p>
      {#each rankings as c (c.className)}
        <details open={isOpen(`r:${c.className}`, rankings.length <= 2)} ontoggle={onToggle(`r:${c.className}`)}>
          <summary><strong>{c.className}</strong> · {c.ranked.length} åkare · {c.ranked.length >= 2 ? `${c.ladderSize}-stege` : 'för få för en stege'}{c.prequalSlots ? ` · förkval om ${c.prequalSlots} platser` : ''}{c.excluded.length ? ` · ${c.excluded.length} ej med` : ''}</summary>
          <div class="scroll">
            <table>
              <thead><tr><th>Rank</th><th>PSL</th><th>Startnr</th><th>Namn</th><th>Klubb</th><th>Åk 1</th><th>Åk 2</th><th>Grund</th>{#if c.prequalSlots}<th>Förkval, bästa tid</th>{/if}</tr></thead>
              <tbody>
                {#each c.ranked as r (r.bib)}
                  <tr class:pq={r.prequal}>
                    <td class="tabular">{r.rank}</td>
                    <td><input type="checkbox" checked={r.psl} onchange={() => togglePsl(r.bib)} aria-label="{r.firstName} {r.lastName} kör PSL" /></td>
                    <td class="tabular">{r.bib}</td><td>{r.firstName} {r.lastName}</td><td>{r.club}</td>
                    <td class="tabular">{r.run1.status === 'OK' ? t(r.run1.timeUs) : r.run1.status}</td>
                    <td class="tabular">{r.run2.status === 'OK' ? t(r.run2.timeUs) : r.run2.status}</td>
                    <td>{r.basis}</td>
                    {#if c.prequalSlots}<td>{#if r.prequal}<input class="pqin" bind:value={prequalText[r.bib]} placeholder="ss,hh" inputmode="decimal" />{/if}</td>{/if}
                  </tr>
                {/each}
                {#each c.excluded as x (x.entry.bib)}
                  <tr class="out">
                    <td>–</td>
                    <td>{#if x.reason === 'Inte anmäld till PSL'}<input type="checkbox" checked={false} onchange={() => togglePsl(x.entry.bib)} aria-label="{x.entry.firstName} {x.entry.lastName} kör PSL" />{/if}</td>
                    <td class="tabular">{x.entry.bib}</td><td>{x.entry.firstName} {x.entry.lastName}</td><td>{x.entry.club}</td>
                    <td colspan="3">{x.reason}</td>{#if c.prequalSlots}<td></td>{/if}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </details>
      {/each}
      {#if missingPrequal}<p class="note">Förkval: fyll i bästa tid för dem som körde. Saknas tider fylls platserna efter rankingen.</p>{/if}
    </section>
  {:else if kind === 'startlist' && startlist.length}
    <section class="card">
      <h2>2. Åkare</h2>
      <p><strong>{startlist.length} åkare</strong> från {fileName}{classSetups.length > 1 ? ` i ${classSetups.length} klasser` : ''}. Stege för {startlist.length <= 32 && classSetups.length === 1 ? ladderSizeFor(Math.max(2, startlist.length)) : ladders.map(l => l.bracket.size).join(', ')}.</p>
      <div class="scroll">
        <table>
          <thead><tr><th>Startnr</th><th>Förnamn</th><th>Efternamn</th><th>Klubb</th>{#if classSetups.length > 1}<th>Klass</th>{/if}</tr></thead>
          <tbody>{#each startlist as r (r.id)}<tr><td class="tabular">{r.bib}</td><td>{r.firstName}</td><td>{r.lastName}</td><td>{r.club}</td>{#if classSetups.length > 1}<td>{r.className}</td>{/if}</tr>{/each}</tbody>
        </table>
      </div>
    </section>
  {/if}

  {#if ladders.length > 1 && kind !== 'none'}
    <section class="card">
      <h2>{kind === 'sl' ? 4 : 3}. Klassordning och körschema</h2>
      <p class="muted">Standard är utifrån och in: stora stegar börjar och de mindre klasserna kommer in när de stora nått samma omgång. Inom varje omgång går klasserna i ordningen nedan. Heaten numreras i körordning.</p>
      <ClassOrder items={ladders.map(l => ({ id: l.id, name: l.name, size: l.bracket.size, count: Object.keys(l.bracket.racers).length }))}
        {order} onchange={o => (order = o)} onreset={() => (order = defaultClassOrder(ladders))} {schedule} labelOf={labelOf(ladders)} />
    </section>
  {:else if kind === 'none' && serverLadders.length > 1}
    <section class="card">
      <h2>Klassordning och körschema</h2>
      {#if started}<p class="muted">Tävlingen har börjat, så ordningen är låst.</p>{/if}
      <ClassOrder items={serverLadders.map(l => ({ id: l.id, name: l.name, size: l.bracket.size, count: Object.keys(l.bracket.racers).length }))}
        order={serverLadders.map(l => l.id)} onchange={setServerOrder} onreset={() => setServerOrder(defaultClassOrder(serverLadders))}
        schedule={conn.state?.schedule ?? []} labelOf={labelOf(serverLadders)} disabled={started} />
    </section>
  {/if}

  <section class="card">
    <h2>Tävling och kanaler</h2>
    <div class="row">
      <label class="grow">Tävlingens namn<input bind:value={name} placeholder="t.ex. Mid Sweden Race PSL" /></label>
      <label>Tidspåslag (s)<input bind:value={penalty} inputmode="decimal" size="5" /></label>
    </div>
    <p class="muted">Tidspåslaget är högsta differensen i åk 1 och straffet för fel i åk 1. Rekommenderat 0,50 s (618.1).</p>
    <div class="row">
      <label>Startkanal<input bind:value={chStart} inputmode="numeric" size="3" /></label>
      <label>Mål röd bana<input bind:value={chRed} inputmode="numeric" size="3" /></label>
      <label>Mål blå bana<input bind:value={chBlue} inputmode="numeric" size="3" /></label>
      {#if conn.state?.classes.length}<button class="btn" onclick={saveChannels}>Spara kanaler</button>{/if}
    </div>
    <p class="muted">Kanalnumren är de som klockan skickar. Startkanalen behövs bara för rullande åktid. Lämna den tom om start inte är kopplad.</p>
  </section>

  <ClockSettings {conn} />

  {#if kind !== 'none' && (kind !== 'sl' || rosterDone)}
    <section class="actions">
      <button class="btn go" onclick={create} disabled={busy || !canCreate}>{started ? 'Starta ny tävling' : ladders.length > 1 ? 'Skapa stegarna' : 'Skapa stegen'}</button>
      {#if started}
        <label class="check"><input type="checkbox" bind:checked={fresh} /> Ja, avsluta pågående tävling och börja om. Resultaten finns kvar i loggen.</label>
      {:else if conn.state?.classes.length}<span class="muted">Den befintliga tävlingen ersätts.</span>{/if}
    </section>
  {/if}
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
  .pqin { min-height: 32px; width: 90px; }
  .actions { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .ok { color: var(--green); font-weight: 600; }
  .check { flex-direction: row; align-items: center; font-weight: 400; }
  .check input { min-height: 0; width: 20px; height: 20px; }
</style>
