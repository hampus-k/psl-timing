<script lang="ts">
  import { connection } from './lib/conn.svelte';
  import Timing from './views/Timing.svelte';
  import Setup from './views/Setup.svelte';
  import Speaker from './views/Speaker.svelte';
  import Live from './views/Live.svelte';

  const routes = {
    '': { title: 'Tidtagning', view: Timing, operator: true },
    start: { title: 'Startlista', view: Setup, operator: true },
    speaker: { title: 'Speaker', view: Speaker, operator: false },
    live: { title: 'Resultat', view: Live, operator: false },
  } as const;
  type Route = keyof typeof routes;

  const read = (): Route => {
    const h = location.hash.replace(/^#\/?/, '') as Route;
    return h in routes ? h : '';
  };
  let route = $state<Route>(read());
  addEventListener('hashchange', () => (route = read()));

  // Operatör om man öppnar tidtagning/startlista; servern avgör behörigheten.
  const conn = connection(routes[read()].operator ? 'operator' : 'viewer');
  const r = $derived(routes[route]);
  const bridgeOk = $derived(conn.bridge?.connected ?? false);
</script>

<header>
  <div class="brand">
    <span class="logo">PSL-tid</span>
    <span class="comp">{conn.state?.name || 'Ingen tävling'}</span>
  </div>
  <nav aria-label="Vyer">
    {#each Object.entries(routes) as [key, x]}
      <a href={`#/${key}`} aria-current={route === key ? 'page' : undefined}>{x.title}</a>
    {/each}
  </nav>
  <div class="status">
    <span class="dot" class:ok={conn.online}></span>{conn.online ? 'Server' : 'Ingen server'}
    {#if conn.role === 'operator'}
      <span class="dot" class:ok={bridgeOk} class:warn={!!conn.bridge?.missing?.length}></span>
      <span title={conn.bridge?.message ?? ''}>{conn.bridge ? conn.bridge.description : 'Ingen klocka'}</span>
    {/if}
  </div>
</header>

<svelte:head><title>{r.title} · PSL-tid</title></svelte:head>

<r.view {conn} />

<style>
  header { background: var(--ink); color: #fff; padding: 10px 24px; display: flex; flex-wrap: wrap; gap: 10px 28px; align-items: center; justify-content: space-between; }
  .brand { display: flex; align-items: baseline; gap: 16px; flex-wrap: wrap; }
  .logo { font-family: var(--font-num); font-weight: 700; font-size: 24px; }
  .comp { color: #d5dbe5; }
  nav { display: flex; gap: 4px; flex-wrap: wrap; }
  nav a { color: #d5dbe5; text-decoration: none; padding: 8px 12px; border-radius: 8px; font-weight: 600; }
  nav a[aria-current='page'] { background: #fff; color: var(--ink); }
  .status { display: flex; align-items: center; gap: 8px; font-size: 14px; color: #d5dbe5; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #ef4444; display: inline-block; }
  .dot.ok { background: #34d399; }
  .dot.warn { background: var(--warn); }
</style>
