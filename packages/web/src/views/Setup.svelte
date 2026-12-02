<script lang="ts">
  import type { Racer } from '@psl/core';
  import { ladderSizeFor } from '@psl/core';
  import type { Connection } from '../lib/conn.svelte';
  import { importFile } from '../lib/import';
  import ClockSettings from '../components/ClockSettings.svelte';

  let { conn }: { conn: Connection } = $props();

  let name = $state('');
  let penalty = $state('0,50');
  let chStart = $state('1');
  let chRed = $state('2');
  let chBlue = $state('3');
  // Fyll i från servern en gång när läget kommit.
  let filled = false;
  $effect(() => {
    const st = conn.state;
    if (!st || filled) return;
    filled = true;
    if (st.bracket) {
      name = st.name;
      penalty = (st.penaltyUs / 1e6).toFixed(2).replace('.', ',');
      chStart = st.channels.start !== undefined ? String(st.channels.start) : '';
      chRed = String(st.channels.red); chBlue = String(st.channels.blue);
    }
  });
  let nameOrder = $state<'first-last' | 'last-first'>('first-last');
  let racers = $state<Racer[]>([]);
  let warnings = $state<string[]>([]);
  let fileName = $state('');
  let busy = $state(false);
  let done = $state('');

  const started = $derived(conn.state?.bracket?.heats.some(h => h.runs[0]) ?? false);
  let lastFile: File | null = null;

  async function onFile(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    lastFile = f;
    await load(f);
  }
  async function load(f: File) {
    fileName = f.name; done = '';
    try { const r = await importFile(f, nameOrder); racers = r.racers; warnings = r.warnings; }
    catch (err) { racers = []; warnings = [(err as Error).message]; }
  }

  function demo() {
    const names = [['Erik', 'Lundqvist', 'Åre SLK'], ['Oskar', 'Berg', 'Sundsvalls SLK'], ['Anna', 'Holm', 'Mora SK'], ['Lisa', 'Sandberg', 'Falu SLK'],
      ['Per', 'Wik', 'Östersunds SLK'], ['Karin', 'Dahl', 'Hammarby SLK'], ['Johan', 'Ek', 'Djurgården'], ['Sara', 'Lind', 'IFK Mora']];
    racers = names.map(([f, l, c], i) => ({ id: `b${i + 1}`, bib: i + 1, firstName: f!, lastName: l!, club: c! }));
    warnings = ['Exempellista med 8 åkare.']; fileName = 'exempel';
  }

  const num = (s: string) => Number(s.replace(',', '.'));

  let fresh = $state(false);
  async function create() {
    if (started && !fresh) return;
    const p = num(penalty);
    if (!(p > 0 && p <= 2)) { conn.error = 'Tidspåslaget ska vara mellan 0 och 2 sekunder'; return; }
    busy = true;
    try {
      await conn.send({
        t: 'setup', name: name.trim() || 'Parallellslalom', penaltyUs: Math.round(p * 1e6), racers: $state.snapshot(racers),
        channels: { ...(chStart ? { start: num(chStart) } : {}), red: num(chRed), blue: num(chBlue) },
        ...(started ? { fresh: true } : {}),
      });
      fresh = false;
      done = `Stegen är skapad med ${racers.length} åkare.`;
    } catch { /* conn.error visas */ } finally { busy = false; }
  }

  async function saveChannels() {
    try {
      await conn.send({ t: 'channels', channels: { ...(chStart ? { start: num(chStart) } : {}), red: num(chRed), blue: num(chBlue) } });
      done = 'Kanalerna är sparade.';
    } catch { /* visas */ }
  }
</script>

<main>
  <h1>Startlista och inställningar</h1>

  <section class="card">
    <h2>1. Läs in startlistan</h2>
    <p class="muted">CSV eller Excel (.xlsx) med rubrikerna Startnr, Förnamn, Efternamn och Klubb, eller Startnr, Namn och Klubb. Startnumret är placeringen i kvalet (618.16).</p>
    <div class="row">
      <label>Fil<input type="file" accept=".csv,.txt,.xlsx" onchange={onFile} /></label>
      <label>Namnkolumnen
        <select bind:value={nameOrder} onchange={() => lastFile && load(lastFile)}>
          <option value="first-last">Förnamn Efternamn</option>
          <option value="last-first">Efternamn Förnamn</option>
        </select>
      </label>
      <button class="btn" onclick={demo}>Använd exempellista</button>
    </div>
    {#each warnings as w}<p class="note">{w}</p>{/each}
    {#if racers.length}
      <p><strong>{racers.length} åkare</strong> från {fileName}. Stege för {racers.length <= 32 ? ladderSizeFor(racers.length) : '–'}.</p>
      <div class="scroll">
        <table>
          <thead><tr><th>Startnr</th><th>Förnamn</th><th>Efternamn</th><th>Klubb</th></tr></thead>
          <tbody>{#each racers as r (r.id)}<tr><td class="tabular">{r.bib}</td><td>{r.firstName}</td><td>{r.lastName}</td><td>{r.club}</td></tr>{/each}</tbody>
        </table>
      </div>
    {/if}
  </section>

  <section class="card">
    <h2>2. Tävling och kanaler</h2>
    <div class="row">
      <label class="grow">Tävlingens namn<input bind:value={name} placeholder="t.ex. Herrar PSL, Åre" /></label>
      <label>Tidspåslag (s)<input bind:value={penalty} inputmode="decimal" size="5" /></label>
    </div>
    <p class="muted">Tidspåslaget är högsta differensen i åk 1 och straffet för fel i åk 1. Rekommenderat 0,50 s (618.1).</p>
    <div class="row">
      <label>Startkanal<input bind:value={chStart} inputmode="numeric" size="3" /></label>
      <label>Mål röd bana<input bind:value={chRed} inputmode="numeric" size="3" /></label>
      <label>Mål blå bana<input bind:value={chBlue} inputmode="numeric" size="3" /></label>
      {#if conn.state?.bracket}<button class="btn" onclick={saveChannels}>Spara kanaler</button>{/if}
    </div>
    <p class="muted">Kanalnumren är de som klockan skickar. Startkanalen behövs bara för rullande åktid. Lämna den tom om start inte är kopplad.</p>
  </section>

  <ClockSettings {conn} />

  <section class="actions">
    <button class="btn go" onclick={create} disabled={busy || racers.length < 2 || racers.length > 32 || (started && !fresh)}>{started ? 'Starta ny tävling' : 'Skapa stegen'}</button>
    {#if started}
      <label class="check"><input type="checkbox" bind:checked={fresh} /> Ja, avsluta pågående tävling och börja om. Resultaten finns kvar i loggen.</label>
    {:else if conn.state?.bracket}<span class="muted">En stege finns redan och ersätts.</span>{/if}
  </section>
  {#if done}<p class="ok" role="status">{done} <a href="#/">Till tidtagningen</a></p>{/if}
  {#if conn.error}<p class="note" role="alert">{conn.error}</p>{/if}
</main>

<style>
  main { max-width: 960px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; gap: 20px; }
  h1 { font-size: 28px; } h2 { font-size: 20px; margin-bottom: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 8px 0; }
  .grow { flex: 1 1 280px; }
  .scroll { max-height: 360px; overflow: auto; border: 1px solid var(--line-2); border-radius: 8px; }
  .actions { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .ok { color: var(--green); font-weight: 600; }
  .check { flex-direction: row; align-items: center; font-weight: 400; }
  .check input { min-height: 0; width: 20px; height: 20px; }
</style>
