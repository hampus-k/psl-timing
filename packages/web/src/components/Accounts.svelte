<script lang="ts">
  import type { UserView } from '@psl/server';
  import type { Connection } from '../lib/conn.svelte';

  /* Molnläge, bara admin: konton för tidtagare. */
  let { conn }: { conn: Connection } = $props();
  let users = $state<UserView[]>([]);
  let name = $state('');
  let password = $state('');
  let admin = $state(false);
  let msg = $state('');
  let err = $state(false);

  async function call(body?: Record<string, unknown>, ok = '') {
    msg = ''; err = false;
    try { users = (await conn.api<{ users: UserView[] }>('/api/users', body)).users; msg = ok; return true; }
    catch (e) { msg = (e as Error).message; err = true; return false; }
  }
  $effect(() => { if (conn.user?.role === 'admin') void call(); });

  async function add(e: Event) {
    e.preventDefault();
    if (await call({ op: 'add', name, password, role: admin ? 'admin' : 'tidtagare' }, `Kontot ${name} är skapat.`)) { name = ''; password = ''; admin = false; }
  }
  async function remove(u: UserView) {
    if (!confirm(`Ta bort kontot ${u.name}?`)) return;
    await call({ op: 'remove', name: u.name }, `Kontot ${u.name} är borttaget.`);
  }
  async function reset(u: UserView) {
    const pw = prompt(`Nytt lösenord för ${u.name} (minst 8 tecken):`);
    if (pw) await call({ op: 'password', name: u.name, password: pw }, `Nytt lösenord för ${u.name} är sparat.`);
  }
</script>

<section class="card">
  <h2>Konton</h2>
  <p class="muted">Alla med konto kan sköta tidtagningen. Admin kan också lägga till och ta bort konton.</p>
  <table>
    <thead><tr><th>Namn</th><th>Roll</th><th>Skapat</th><th></th></tr></thead>
    <tbody>
      {#each users as u (u.name)}
        <tr>
          <td>{u.name}{u.name === conn.user?.name ? ' (du)' : ''}</td>
          <td>{u.role === 'admin' ? 'Admin' : 'Tidtagare'}</td>
          <td class="tabular">{new Date(u.createdAt).toLocaleDateString('sv-SE')}</td>
          <td class="actions">
            <button class="btn small" onclick={() => reset(u)}>Nytt lösenord</button>
            {#if u.name !== conn.user?.name}<button class="btn small" onclick={() => remove(u)}>Ta bort</button>{/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
  <form class="row" onsubmit={add}>
    <label>Nytt konto <input bind:value={name} autocomplete="off" placeholder="namn" /></label>
    <label>Lösenord <input type="password" bind:value={password} autocomplete="new-password" placeholder="minst 8 tecken" /></label>
    <label class="check"><input type="checkbox" bind:checked={admin} /> Admin</label>
    <button class="btn primary" disabled={!name || password.length < 8}>Lägg till</button>
  </form>
  {#if msg}<p class={err ? 'note' : 'muted'} role="status">{msg}</p>{/if}
</section>

<style>
  section { display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; }
  .check { flex-direction: row; align-items: center; min-height: 44px; }
  .check input { min-height: 0; }
  .actions { display: flex; gap: 6px; justify-content: flex-end; }
</style>
