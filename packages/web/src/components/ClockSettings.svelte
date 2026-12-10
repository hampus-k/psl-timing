<script lang="ts">
  import type { ClockConfig, ClockProtocol, PortInfo } from '@psl/server';
  import type { Connection } from '../lib/conn.svelte';
  import ClockLogList from './ClockLogList.svelte';

  let { conn }: { conn: Connection } = $props();

  let protocol = $state<ClockProtocol>('none');
  let port = $state('');
  let baud = $state('9600');
  let ports = $state<PortInfo[]>([]);
  let portError = $state('');
  let saved = $state('');
  let busy = $state(false);

  let filled = false;
  $effect(() => {
    const c = conn.clock;
    if (!c || filled) return;
    filled = true;
    protocol = c.protocol; port = c.port ?? ''; baud = String(c.baud ?? 9600);
  });

  const serial = $derived(protocol === 'fds-binary' || protocol === 'fds-timer');
  $effect(() => { if (serial && !ports.length) void refresh(); });

  async function refresh() {
    const r = await conn.listPorts();
    ports = r.ports; portError = r.error ?? (r.ports.length ? '' : 'Inga serieportar hittades. Är klockan ansluten med USB?');
    if (!port && ports[0]) port = ports[0].path;
  }

  async function save() {
    busy = true; saved = '';
    const cfg: ClockConfig = { protocol, ...(serial && port ? { port } : {}), ...(protocol === 'fds-timer' ? { baud: Number(baud) } : {}) };
    try { await conn.setClock(cfg); saved = protocol === 'none' ? 'Klockan är bortkopplad.' : protocol === 'manual' ? 'Manuell simulering är på. Använd tangenterna 1–4 i tidtagningen.' : 'Sparat. Bryggan startas om med de nya inställningarna.'; }
    catch { /* conn.error */ } finally { busy = false; }
  }
</script>

<section class="card">
  <h2>Klocka</h2>
  {#if conn.clock === null}
    {#if conn.cloud}<p class="muted">Tidtagarstationen är inte ansluten. Starta den på tidtagardatorn (se ovan).</p>
      <p class="muted">Vill du prova eller öva utan klocka och station? Slå på manuell simulering: tangenterna 1–4 i tidtagningen ger impulser.</p>
      <button class="btn" disabled={busy} onclick={async () => { busy = true; try { await conn.setClock({ protocol: 'manual' }); filled = false; } catch { /* conn.error */ } finally { busy = false; } }}>Slå på manuell simulering</button>
    {:else}
      <p class="muted">Servern startar inte bryggan själv. Starta den med <code>npm run bridge</code>.</p>
    {/if}
  {:else}
    <div class="row">
      <label>Anslutning
        <select bind:value={protocol}>
          <option value="none">Ingen klocka</option>
          <option value="manual">Ingen – manuell simulering (tangent 1–4 i tidtagningen)</option>
          <option value="fds-binary">FDS-Binary via USB eller serieport (rekommenderas)</option>
          <option value="fds-timer">Tag Heuer-läge (FDS-Timer) via USB eller serieport</option>
        </select>
      </label>
      {#if serial}
        <label>Port
          <select bind:value={port}>
            {#each ports as p}<option value={p.path}>{p.path}{p.label ? ` – ${p.label}` : ''}</option>{/each}
            {#if port && !ports.some(p => p.path === port)}<option value={port}>{port} (hittas inte nu)</option>{/if}
          </select>
        </label>
        <button class="btn small" onclick={refresh}>Sök portar igen</button>
      {/if}
      {#if protocol === 'fds-timer'}
        <label>Baudrate<select bind:value={baud}>{#each ['4800', '9600', '19200', '38400', '57600'] as b}<option>{b}</option>{/each}</select></label>
      {/if}
    </div>
    {#if serial && portError}<p class="note">{portError}</p>{/if}
    <p class="muted">
      {#if protocol === 'fds-binary'}Ställ TBoxens USB-port på protokollet FDS-Binary. Baudrate spelar ingen roll för USB.
      {:else if protocol === 'fds-timer'}Ställ TBoxens port på FDS-Timer. Över RS232 måste baudraten vara samma som i TBoxen.
      {:else if protocol === 'manual'}För test och utbildning. Ingen klocka ansluts. I tidtagningen ger tangenterna 1–4 (eller knapparna i den gröna raden) en impuls på kanal 1–4 med datorns klocka, som om klockan skickat den.
      {/if}
    </p>
    <div class="row">
      <button class="btn primary" onclick={save} disabled={busy || (serial && !port)}>Spara och anslut</button>
      {#if conn.clock?.protocol === 'manual'}
        <span class="status"><span class="dot ok"></span>Manuell simulering är på (tangent 1–4 i tidtagningen)</span>
      {:else}
        <span class="status"><span class="dot" class:ok={conn.bridge?.connected}></span>{conn.bridge?.connected ? conn.bridge.description : conn.bridge?.message ?? 'Inte ansluten'}</span>
      {/if}
    </div>
    {#if saved}<p class="ok" role="status">{saved}</p>{/if}
  {/if}
</section>

<ClockLogList />

<style>
  h2 { font-size: 20px; margin-bottom: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 8px 0; }
  .status { display: flex; align-items: center; gap: 8px; font-size: 14px; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #ef4444; display: inline-block; }
  .dot.ok { background: #34d399; }
  .ok { color: var(--green); font-weight: 600; }
</style>
