<script lang="ts">
  import type { Connection } from '../lib/conn.svelte';

  /* Molnläge: tidtagare loggar in. Alla andra ser speaker, resultat och tidsschema utan inloggning. */
  let { conn }: { conn: Connection } = $props();
  let name = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);

  async function submit(e: Event) {
    e.preventDefault();
    busy = true; error = '';
    try { await conn.login(name, password); password = '';
      // Utan öppen tävling: direkt till Tävlingar för att skapa eller öppna en.
      location.hash = conn.library && !conn.library.open ? '#/tavlingar' : '#/'; }
    catch (err) { error = (err as Error).message; }
    finally { busy = false; }
  }
</script>

<main>
  {#if conn.user}
    <section class="card">
      <h1>Inloggad som {conn.user.name}</h1>
      <p class="muted">{conn.user.role === 'admin' ? 'Admin: kan också hantera konton under Tävlingar.' : 'Tidtagare.'}</p>
      <div class="row">
        {#if conn.library && !conn.library.open}<a class="btn primary" href="#/tavlingar">Skapa eller öppna en tävling</a>
        {:else}<a class="btn primary" href="#/">Till tidtagningen</a>{/if}
        <button class="btn" onclick={() => conn.logout()}>Logga ut</button>
      </div>
    </section>
  {:else}
    <form class="card" onsubmit={submit}>
      <h1>Logga in</h1>
      <p class="muted">Inloggning behövs för tidtagning, startlista och rättningar. Speaker, resultat och tidsschema är öppna för alla.</p>
      <label>Användarnamn <input bind:value={name} autocomplete="username" required /></label>
      <label>Lösenord <input type="password" bind:value={password} autocomplete="current-password" required /></label>
      <button class="btn primary" disabled={busy || !name || !password}>Logga in</button>
      {#if error}<p class="note" role="alert">{error}</p>{/if}
    </form>
  {/if}
</main>

<style>
  main { max-width: 440px; margin: 40px auto; padding: 0 24px; }
  form, section { display: flex; flex-direction: column; gap: 14px; }
  h1 { font-size: 26px; }
  .row { display: flex; gap: 10px; flex-wrap: wrap; }
  a.btn { display: inline-flex; align-items: center; text-decoration: none; }
</style>
