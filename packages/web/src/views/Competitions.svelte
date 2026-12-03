<script lang="ts">
  import type { Connection } from '../lib/conn.svelte';

  let { conn }: { conn: Connection } = $props();
  const lib = $derived(conn.library);
  const open = $derived(lib?.list.find(c => c.id === lib.open) ?? null);
  let newName = $state('');
  let busy = $state(false);
  let ask = $state<'finish' | null>(null);

  const date = (ms: number) => new Date(ms).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
  async function act(a: Parameters<Connection['libraryAction']>[0]) {
    busy = true;
    try { await conn.libraryAction(a); ask = null; } catch { /* conn.error visas */ } finally { busy = false; }
  }
  async function create(e: Event) {
    e.preventDefault();
    await act({ op: 'create', name: newName });
    if (!conn.error) { newName = ''; location.hash = '#/start'; }
  }
</script>

<main>
  <h1>Tävlingar</h1>
  {#if !lib}
    <p class="muted">{conn.online ? 'Servern har ingen tävlingslista.' : 'Ansluter till servern…'}</p>
  {:else}
    <section class="card">
      <h2>Öppen tävling</h2>
      {#if open}
        <p class="big"><strong>{open.name}</strong>
          {#if open.status === 'avslutad'}<span class="tag done">Avslutad</span>{:else}<span class="tag">Pågår</span>{/if}</p>
        <p class="muted">{open.racers ?? 0} åkare · {open.heatsDone ?? 0} av {open.heatsTotal ?? 0} heat körda · skapad {date(open.createdAt)}</p>
        <div class="row">
          {#if open.status === 'aktiv'}
            <a class="btn primary" href="#/">Till tidtagningen</a>
            <a class="btn" href="#/start">Startlista</a>
          {/if}
          <a class="btn" href="#/live">Resultat och utskrifter</a>
          <button class="btn" disabled={busy} onclick={() => act({ op: 'close' })}>Stäng tävlingen</button>
          {#if open.status === 'aktiv'}
            <button class="btn" disabled={busy} onclick={() => (ask = 'finish')}>Avsluta tävlingen</button>
          {:else}
            <button class="btn" disabled={busy} onclick={() => act({ op: 'reopen' })}>Öppna för ändring</button>
          {/if}
        </div>
        {#if ask === 'finish'}
          <div class="ask">
            <strong>Avsluta {open.name}?</strong> Tävlingen låses: resultat och utskrifter finns kvar, men inga tider eller ändringar kan göras. Du kan öppna den för ändring igen.
            <div class="row">
              <button class="btn primary small" disabled={busy} onclick={() => act({ op: 'finish' })}>Avsluta</button>
              <button class="btn small" onclick={() => (ask = null)}>Avbryt</button>
            </div>
          </div>
        {/if}
        <p class="muted small">Stäng sparar allt; öppna tävlingen igen här för att fortsätta där du slutade.</p>
      {:else}
        <p class="muted">Ingen tävling är öppen. Skapa en ny eller öppna en i listan.</p>
      {/if}
    </section>

    <section class="card">
      <h2>Ny tävling</h2>
      <form class="row" onsubmit={create}>
        <label class="grow">Namn<input bind:value={newName} placeholder="t.ex. MSR PSL Sundsvall 2027" /></label>
        <button class="btn go" type="submit" disabled={busy || !newName.trim()}>Skapa och öppna</button>
      </form>
      {#if open}<p class="muted small">{open.name} stängs och sparas när den nya öppnas.</p>{/if}
    </section>

    <section class="card">
      <h2>Alla tävlingar</h2>
      {#if lib.list.length}
        <table>
          <thead><tr><th>Namn</th><th>Status</th><th>Åkare</th><th>Heat</th><th>Skapad</th><th>Senast ändrad</th><th></th></tr></thead>
          <tbody>
            {#each lib.list as c (c.id)}
              <tr class:current={c.id === lib.open}>
                <td><strong>{c.name}</strong></td>
                <td>{c.id === lib.open ? 'Öppen · ' : ''}{c.status === 'avslutad' ? 'Avslutad' : 'Pågår'}</td>
                <td class="tabular">{c.racers ?? '–'}</td>
                <td class="tabular">{c.heatsTotal ? `${c.heatsDone} av ${c.heatsTotal}` : '–'}</td>
                <td class="tabular">{date(c.createdAt)}</td>
                <td class="tabular">{date(c.updatedAt)}</td>
                <td>{#if c.id !== lib.open}<button class="btn small" disabled={busy} onclick={() => act({ op: 'open', id: c.id })}>{c.status === 'avslutad' ? 'Öppna för utskrift' : 'Öppna'}</button>{/if}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {:else}
        <p class="muted">Inga tävlingar än.</p>
      {/if}
    </section>
  {/if}
  {#if conn.error}<p class="note" role="alert">{conn.error}</p>{/if}
</main>

<style>
  main { padding: 24px; display: flex; flex-direction: column; gap: 20px; max-width: 1100px; margin: 0 auto; }
  h2 { margin: 0 0 10px; font-size: 18px; }
  .big { font-size: 20px; margin: 0 0 4px; display: flex; gap: 12px; align-items: center; }
  .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-end; margin-top: 10px; }
  .row a.btn { display: inline-flex; align-items: center; text-decoration: none; }
  .grow { flex: 1; display: flex; flex-direction: column; gap: 4px; font-weight: 600; }
  .tag { font-size: 13px; padding: 2px 10px; border-radius: 999px; background: #e8f8ee; color: var(--green); font-weight: 700; }
  .tag.done { background: var(--line-2); color: var(--ink-2); }
  .ask { margin-top: 12px; background: #fff4d6; border: 1px solid #f0c75e; border-radius: 10px; padding: 12px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--line-2); }
  tr.current { background: #e8f8ee; }
  .small { font-size: 13px; }
</style>
