<script lang="ts">
  import type { DisplayConfig, PortInfo } from '@psl/server';
  import type { Connection } from '../lib/conn.svelte';
  import DisplayControl from './DisplayControl.svelte';

  let { conn }: { conn: Connection } = $props();

  let enabled = $state(false);
  let port = $state('');
  let baud = $state('4800');
  let protocol = $state<'emit' | 'mall'>('emit');
  let addresses = $state('06');
  let font = $state('70');
  let template = $state('{1}\\r\\n{2}\\r\\n');
  let ascii = $state(false);
  let repeat = $state('2000');
  let ports = $state<PortInfo[]>([]);
  let portError = $state('');
  let saved = $state('');
  let busy = $state(false);
  let t1 = $state('PSL SUNDSVALLS SLK');
  let t2 = $state('ÅÄÖ 0123456789 +0,148');

  let filled = false;
  $effect(() => {
    const c = conn.displayConfig;
    if (!c || filled) return;
    filled = true;
    enabled = c.enabled; port = c.port ?? ''; baud = String(c.baud); protocol = c.protocol ?? 'emit'; addresses = c.emitAddresses ?? '06'; font = c.emitFont ?? '70'; template = c.template; ascii = c.ascii; repeat = String(c.repeatMs);
  });
  $effect(() => { if (enabled && !ports.length) void refresh(); });

  async function refresh() {
    const r = await conn.listPorts();
    ports = r.ports; portError = r.error ?? (r.ports.length ? '' : 'Inga serieportar hittades. Är USB–RS485-adaptern ansluten?');
    if (!port && ports[0]) port = ports[0].path;
  }
  async function save() {
    busy = true; saved = '';
    const cfg: DisplayConfig = { enabled, ...(port ? { port } : {}), baud: Number(baud), protocol, emitAddresses: addresses, emitFont: font, template, ascii, repeatMs: Number(repeat) };
    try { await conn.setDisplay(cfg); saved = enabled ? 'Sparat. Skylten startas med de nya inställningarna.' : 'Skylten är avstängd.'; }
    catch { /* conn.error */ } finally { busy = false; }
  }
  const test = () => conn.displayTest([t1, t2]).catch(() => {});
  const testAll = () => conn.displayTest(null, 'alla').catch(() => {});
  // Motionering (Hampus 2026-12-10): punkterna vänds tänd/släckt varannan sekund så att de som fastnat lossnar.
  let motionMin = $state('10');
  const motionOn = $derived(!!conn.display?.motionUntilMs);
  const startMotion = () => conn.displayMotion(Number(motionMin)).catch(() => {});
  const stopMotion = () => conn.displayMotion(null).catch(() => {});
  const hm = (ms: number) => new Date(ms).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
</script>

<section class="card">
  <h2>Skylt (EMIT)</h2>
  {#if conn.displayConfig === null}
    {#if conn.cloud}<p class="muted">Tidtagarstationen är inte ansluten. Starta den på tidtagardatorn (se ovan).</p>{:else}
      <p class="muted">Servern styr inte skylten.</p>
    {/if}
  {:else}
    <p class="muted">Skylten visar namn och bana (eller heatnummer) före start, och vinnaren med marginalen när åket är klart (i åk 2 sammanlagt med påslaget). Under Tidtagning väljer tidtagaren klocka, egen text eller släckt. Ansluts via en USB–RS485/422-adapter.</p>
    <DisplayControl {conn} />
    <div class="row">
      <label class="check"><input type="checkbox" bind:checked={enabled} /> Skicka till skylten</label>
      {#if enabled}
        <label>Port
          <select bind:value={port}>
            {#each ports as p}<option value={p.path}>{p.path}{p.label ? ` – ${p.label}` : ''}</option>{/each}
            {#if port && !ports.some(p => p.path === port)}<option value={port}>{port} (hittas inte nu)</option>{/if}
          </select>
        </label>
        <button class="btn small" onclick={refresh}>Sök portar</button>
        <label>Baud<input bind:value={baud} inputmode="numeric" size="6" /></label>
      {/if}
    </div>
    {#if portError && enabled}<p class="note">{portError}</p>{/if}
    {#if enabled}
      <div class="row">
        <label>Protokoll
          <select bind:value={protocol}>
            <option value="emit">EMIT (som SSF Timing)</option>
            <option value="mall">Egen mall</option>
          </select>
        </label>
        {#if protocol === 'emit'}
          <label>Adresser (hex)<input bind:value={addresses} size="8" /></label>
          <label>Teckensnitt (hex)<input bind:value={font} size="4" /></label>
        {:else}
          <label class="grow">Ramning (mall)<input bind:value={template} /></label>
          <label class="check"><input type="checkbox" bind:checked={ascii} /> Skylten saknar ÅÄÖ</label>
        {/if}
        <label>Skicka om (ms)<input bind:value={repeat} inputmode="numeric" size="6" /></label>
      </div>
      {#if protocol === 'emit'}
        <p class="muted small">Samma ramar som SSF Timing skickar till EMIT-skylten: namnet till vänster och tid eller marginal på x = 4A, teckensnitt 70, adress 06 (flera adresser med komma). ÅÄÖ skickas som [\]. "Tänd alla lysdioder" är samma test som Displaymotionering i SSF Timing. Kopian ovan ritas ur de bytes som skickas; skyltens storlek i kopian är uppskattad.</p>
      {:else}
        <p class="muted small">{'{1}'} och {'{2}'} är raderna (24 tecken), \r \n och \xNN är styrtecken, t.ex. \x02{'{1}'}{'{2}'}\x03.</p>
      {/if}
    {/if}
    <div class="row">
      <button class="btn primary" onclick={save} disabled={busy}>Spara skylt</button>
      {#if saved}<span class="muted" role="status">{saved}</span>{/if}
    </div>
    <div class="row">
      <label class="grow">Testtext rad 1<input bind:value={t1} maxlength="24" /></label>
      <label class="grow">Rad 2<input bind:value={t2} maxlength="24" /></label>
      <button class="btn" onclick={test}>Visa testtext</button>
      <button class="btn" onclick={testAll}>Tänd alla lysdioder</button>
    </div>
    <div class="row">
      {#if motionOn}
        <span class="motion" role="status">Motionering pågår till {hm(conn.display!.motionUntilMs!)}. Alla punkter vänds varannan sekund.</span>
        <button class="btn" onclick={stopMotion}>Stoppa motionering</button>
      {:else}
        <label>Motionera skylten
          <select bind:value={motionMin}>{#each ['2', '5', '10', '30', '60'] as m}<option value={m}>{m} minuter</option>{/each}</select></label>
        <button class="btn" onclick={startMotion}>Starta motionering</button>
        <span class="muted small">Vänder alla punkter fram och tillbaka så att punkter som fastnat lossnar. Skylten visar inget annat under tiden.</span>
      {/if}
    </div>
  {/if}
</section>

<style>
  .motion { font-weight: 600; color: var(--blue); }
  h2 { font-size: 20px; margin-bottom: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 8px 0; }
  .grow { flex: 1 1 260px; }
  .check { display: flex; flex-direction: row; align-items: center; gap: 8px; font-weight: 400; }
  .check input { min-height: 0; width: 20px; height: 20px; }
  .small { font-size: 13px; }
</style>
