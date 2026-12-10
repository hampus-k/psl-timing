<script lang="ts">
  import { DISCIPLINE_NAME, isForerunner } from '@psl/alpine';
  import type { Connection } from '../lib/conn.svelte';
  import { openInfo } from '../lib/meta';
  import { phaseOf, PHASE_NAME } from '../lib/phase';
  import DisplayPreview from '../components/DisplayPreview.svelte';

  /*
   * Översikt (Hampus 2026-12-10, "faser + översikt"): vad som är klart och vad
   * som återstår, och en knapp för nästa steg. Samma sida i alla faser.
   */
  let { conn }: { conn: Connection } = $props();

  type Item = { ok: boolean | 'info'; title: string; detail: string; href: string; link: string };
  type Next = { title: string; detail: string; label: string; href?: string; act?: () => Promise<void> };

  const s = $derived(conn.state);
  const a = $derived(s?.alpine ?? null);
  const phase = $derived(phaseOf(s));
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const modeName: Record<string, string> = { tavling: 'Tävling', resultat: 'Resultat', klocka: 'Klocka', text: 'Egen text', slackt: 'Släckt' };

  const clockItem = $derived.by((): Item => {
    if (conn.simulating) return { ok: 'info', title: 'Ingen klocka: manuell simulering', detail: 'Tangent 1–4 i tidtagningen ger impulser', href: '#/utrustning', link: '⚙ Klocka' };
    const b = conn.bridge;
    if (b?.connected) return { ok: true, title: 'Klockan ansluten', detail: b.description + (b.missing?.length ? ` · ${b.missing.length} tider saknas` : ''), href: '#/utrustning', link: '⚙ Klocka' };
    return { ok: false, title: 'Klockan är inte ansluten', detail: b?.message || b?.description || 'Välj klocka och port', href: '#/utrustning', link: '⚙ Klocka' };
  });
  const displayItem = $derived.by((): Item => {
    const c = conn.displayConfig;
    if (c === null) return { ok: 'info', title: 'Skylten styrs inte', detail: conn.cloud ? 'Tidtagarstationen är inte ansluten' : 'Servern styr ingen skylt', href: '#/skylt', link: '⚙ Skylt' };
    const mode = conn.displayMode?.mode ?? '';
    if (!c.enabled) return { ok: 'info', title: 'Ingen skylt ansluten', detail: 'Inte nödvändigt. Kopian visar vad den skulle visa.', href: '#/skylt', link: '⚙ Skylt' };
    if (mode === 'slackt') return { ok: false, title: 'Skylten är släckt', detail: 'Glöm inte att välja vad den ska visa', href: '#/skylt', link: '⚙ Skylt' };
    return { ok: true, title: `Skylten visar ${(modeName[mode] ?? mode).toLowerCase()}`, detail: c.port ? `Port ${c.port}` : '', href: '#/skylt', link: '⚙ Skylt' };
  });

  // ── Alpint ──
  const racers = $derived((a?.setup.racers ?? []).filter(r => !r.struck));
  const struck = $derived((a?.setup.racers ?? []).length - racers.length);
  const classesUsed = $derived(new Set(racers.map(r => r.classId)).size);
  const drawn = $derived(racers.length > 0 && racers.every(r => r.bib > 0));
  const runTotal = (run: number) => a ? a.rides.filter(r => r.run === run && !isForerunner(r.racerId)).length : 0;
  const runDone = (run: number) => a ? a.done.filter(d => d.run === run && !isForerunner(d.racerId)).length : 0;
  const official = $derived(a?.publications.find(p => p.list === 'total' && p.kind === 'official') ?? null);
  const canRun2 = $derived(!!a && a.setup.runs === 2 && a.run === 1 && !a.queue.length && !a.course.length);

  const alpineBefore = $derived.by((): Item[] => {
    if (!a) return [];
    const ch = a.channels;
    return [
      { ok: !!a.setup.name.trim(), title: 'Tävlingen', detail: `${DISCIPLINE_NAME[a.setup.discipline]}, ${plural(a.setup.runs, 'åk', 'åk')} · kanal start ${ch.start} · mål ${ch.finish}`, href: '#/start', link: 'Tävling' },
      { ok: racers.length > 0, title: racers.length ? `${plural(racers.length, 'anmäld', 'anmälda')} i ${plural(classesUsed, 'klass', 'klasser')}` : 'Inga anmälda än', detail: racers.length ? (struck ? `${struck} strukna` : 'Inga strukna') : 'Läs in anmälningsfilen eller lägg till åkare', href: '#/anmalda', link: 'Anmälda' },
      { ok: drawn, title: 'Startnummer och lottning', detail: drawn ? (a.setup.bibSeries ? `Nr ${a.setup.bibSeries}` : 'Alla har startnummer') : 'Inte lottad', href: '#/lottning', link: 'Lottning' },
    ];
  });
  const alpineDuring = $derived.by((): Item[] => {
    if (!a || a.run === 0) return [];
    const out: Item[] = [];
    for (let r = 1; r <= a.run; r++) {
      const t = runTotal(r), d = runDone(r);
      out.push({ ok: d >= t && t > 0 ? true : 'info', title: `Åk ${r}: ${d} av ${t} klara`, detail: r === a.run && d < t ? `${a.queue.length} i startkön · ${a.course.length} i banan` : 'Klart', href: '#/', link: 'Tidtagning' });
    }
    if (a.unpaired.length) out.push({ ok: false, title: plural(a.unpaired.length, 'oparad tid', 'oparade tider'), detail: 'Koppla eller radera i tidtagningen', href: '#/', link: 'Tidtagning' });
    return out;
  });

  const alpineNext = $derived.by((): Next | null => {
    if (!a) return null;
    if (!racers.length) return { title: 'Läs in anmälningar', detail: 'Läs in anmälningsfilen från SSF TA eller lägg till åkare för hand.', label: 'Till Anmälda', href: '#/anmalda' };
    if (!drawn) return { title: 'Lotta startnummer', detail: `${plural(racers.length, 'åkare', 'åkare')} saknar startordning.`, label: 'Till Startnummer och lottning', href: '#/lottning' };
    if (a.run === 0) return { title: 'Starta åk 1', detail: `${plural(racers.length, 'åkare', 'åkare')} i startkön. Tidtagningen öppnas.`, label: '▶ Starta åk 1', act: async () => { await conn.send({ t: 'alpineRun', run: 1 }); location.hash = '#/'; } };
    if (canRun2) return { title: 'Starta åk 2', detail: 'Åk 1 är klart. Startordningen för åk 2 räknas fram.', label: '▶ Starta åk 2', act: async () => { await conn.send({ t: 'alpineRun', run: 2 }); location.hash = '#/'; } };
    if (phase === 'kor') return { title: `Åk ${a.run} pågår`, detail: `${runDone(a.run)} av ${runTotal(a.run)} klara.`, label: 'Till tidtagningen', href: '#/' };
    if (!official) return { title: 'Gör resultaten officiella', detail: 'Alla åk är klara. Kontrollera diskningar och gör resultatlistan officiell.', label: 'Till resultatet', href: '#/live' };
    return { title: 'Tävlingen är klar', detail: 'Resultaten är officiella. Skriv ut, exportera till SSF TA och stäng tävlingen.', label: 'Till resultatet', href: '#/live' };
  });

  // ── PSL ──
  const pslBefore = $derived.by((): Item[] => {
    if (!s || a) return [];
    const n = s.classes.reduce((sum, c) => sum + Object.keys(c.bracket?.racers ?? {}).length, 0);
    return [
      { ok: s.schedule.length > 0, title: s.schedule.length ? `${plural(s.classes.length, 'klass', 'klasser')}, ${plural(s.schedule.length, 'heat', 'heat')}` : 'Inga stegar än', detail: s.schedule.length ? `${plural(n, 'åkare', 'åkare')} i stegarna` : 'Läs in anmälningar, ranka och skapa stegar', href: s.schedule.length ? '#/klassordning' : '#/anmalda', link: s.schedule.length ? 'Stegar' : 'Anmälda' },
      { ok: 'info', title: 'Tidsschema', detail: 'Hålltider för heaten', href: '#/schema', link: 'Tidsschema' },
    ];
  });
  const pslDuring = $derived.by((): Item[] => {
    if (!s || a || !s.started) return [];
    const out: Item[] = [];
    if (s.current) out.push({ ok: 'info', title: `Pågår: ${s.current.className}`, detail: s.current.heatLabel, href: '#/', link: 'Tidtagning' });
    else out.push({ ok: true, title: 'Alla heat är körda', detail: '', href: '#/live', link: 'Resultat' });
    if (s.unpaired.length) out.push({ ok: false, title: plural(s.unpaired.length, 'oparad tid', 'oparade tider'), detail: 'Koppla eller radera i tidtagningen', href: '#/', link: 'Tidtagning' });
    return out;
  });
  const pslNext = $derived.by((): Next | null => {
    if (!s || a) return null;
    if (!s.schedule.length) return { title: 'Gör startlista och stegar', detail: 'Läs in anmälningar, ranka och skapa stegarna.', label: 'Till Anmälda', href: '#/anmalda' };
    if (!s.started) return { title: 'Starta tävlingen', detail: `${plural(s.schedule.length, 'heat', 'heat')} i körschemat. Första heatet väntar i tidtagningen.`, label: '▶ Till tidtagningen', href: '#/' };
    if (s.current) return { title: 'Tävlingen pågår', detail: `${s.current.className} · ${s.current.heatLabel}`, label: 'Till tidtagningen', href: '#/' };
    return { title: 'Tävlingen är klar', detail: 'Skriv ut resultat och stegar, och stäng tävlingen.', label: 'Till resultatet', href: '#/live' };
  });

  const before = $derived(a ? alpineBefore : pslBefore);
  const during = $derived(a ? alpineDuring : pslDuring);
  const next = $derived(s?.readonly ? { title: 'Avslutad tävling', detail: 'Den kan visas och skrivas ut men inte ändras.', label: 'Till resultatet', href: '#/live' } as Next : a ? alpineNext : pslNext);
  const equipment = $derived([clockItem, displayItem]);

  let busy = $state(false);
  async function act(n: Next) {
    if (!n.act) return;
    busy = true;
    try { await n.act(); } catch { /* conn.error visas */ } finally { busy = false; }
  }
</script>

{#snippet list(items: Item[])}
  {#each items as it (it.title)}
    <a class="item" href={it.href}>
      <span class="ic" class:ok={it.ok === true} class:todo={it.ok === false} class:info={it.ok === 'info'} aria-hidden="true">{it.ok === true ? '✓' : it.ok === false ? '!' : 'i'}</span>
      <span class="txt"><b>{it.title}</b>{#if it.detail}<span>{it.detail}</span>{/if}</span>
      <span class="go">{it.link} ›</span>
    </a>
  {/each}
{/snippet}

<main>
  <div class="left">
    <h1>Översikt</h1>
    <p class="muted lead">{s?.name || openInfo(conn.library)?.name || 'Tävlingen'} · {PHASE_NAME[phase]}. Klicka på en rad för att gå dit.</p>
    {#if conn.error}<p class="note" role="alert">{conn.error}</p>{/if}
    <section class="card"><h2>Före start</h2>{@render list(before)}</section>
    {#if during.length}<section class="card"><h2>Tävlingen</h2>{@render list(during)}</section>{/if}
    <section class="card"><h2>Utrustning</h2>{@render list(equipment)}</section>
  </div>
  <div class="right">
    {#if next}
      <section class="next">
        <span class="kicker">NÄSTA STEG</span>
        <span class="title">{next.title}</span>
        <p>{next.detail}</p>
        {#if next.act}
          <button class="big" disabled={busy || s?.readonly} onclick={() => act(next)}>{next.label}</button>
        {:else}
          <a class="big" href={next.href}>{next.label}</a>
        {/if}
      </section>
    {/if}
    <section class="card">
      <h2>Skylten just nu</h2>
      <DisplayPreview {conn} small />
      <a class="more" href="#/skylt">Välj vad skylten visar ›</a>
    </section>
  </div>
</main>

<style>
  main { max-width: 1300px; margin: 0 auto; padding: 24px; display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 20px; align-items: start; }
  @media (max-width: 900px) { main { grid-template-columns: 1fr; } }
  .left, .right { display: flex; flex-direction: column; gap: 16px; }
  h1 { font-size: 28px; margin: 0; }
  h2 { font-size: 18px; margin: 0 0 6px; }
  .lead { margin: -8px 0 0; }
  .item { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid #eef0f3; color: inherit; text-decoration: none; }
  .item:first-of-type { border-top: 0; }
  .item:hover .go { text-decoration: underline; }
  .ic { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; flex: none; font-size: 14px; }
  .ic.ok { background: #dcfce7; color: var(--green); }
  .ic.todo { background: var(--warn-bg); color: var(--amber); border: 2px solid var(--warn); }
  .ic.info { background: #e8eefc; color: var(--blue); }
  .txt { display: flex; flex-direction: column; min-width: 0; }
  .txt span { color: var(--muted); font-size: 14px; }
  .go { margin-left: auto; font-size: 14px; color: var(--blue); font-weight: 600; white-space: nowrap; }
  .next { background: var(--ink); color: #fff; border-radius: 12px; padding: 20px; display: flex; flex-direction: column; gap: 4px; }
  .kicker { font-size: 13px; letter-spacing: .08em; color: #9aa6b8; font-weight: 700; }
  .title { font-size: 24px; font-weight: 700; }
  .next p { margin: 0 0 10px; color: #c9d1dd; }
  .big { display: block; background: #34d399; color: var(--ink); text-align: center; font-size: 22px; font-weight: 700; padding: 16px; border-radius: 10px; border: 0; text-decoration: none; cursor: pointer; font-family: inherit; }
  .big:disabled { opacity: .5; cursor: default; }
  .big:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
  .more { display: inline-block; margin-top: 8px; font-size: 14px; color: var(--blue); font-weight: 600; }
</style>
