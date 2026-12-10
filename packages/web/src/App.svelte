<script lang="ts">
  import logo from './assets/sslk-rund.png';
  import { connection } from './lib/conn.svelte';
  import Timing from './views/Timing.svelte';
  import Setup from './views/Setup.svelte';
  import Speaker from './views/Speaker.svelte';
  import Live from './views/Live.svelte';
  import Competitions from './views/Competitions.svelte';
  import Equipment from './views/Equipment.svelte';
  import DisplayPage from './views/Display.svelte';
  import Schedule from './views/Schedule.svelte';
  import Login from './views/Login.svelte';
  import AlpinePrepare from './views/alpine/Prepare.svelte';
  import AlpineTimingView from './views/alpine/Timing.svelte';
  import AlpineResults from './views/alpine/Results.svelte';
  import AlpineSpeaker from './views/alpine/Speaker.svelte';
  import AlpineJury from './views/alpine/Jury.svelte';

  const routes = {
    tavlingar: { title: 'Tävlingar', view: Competitions, operator: true },
    '': { title: 'Tidtagning', view: Timing, operator: true },
    start: { title: 'Startlista', view: Setup, operator: true },
    diskning: { title: 'Diskning', view: AlpineJury, operator: true },
    utrustning: { title: 'Klocka', view: Equipment, operator: true },
    skylt: { title: 'Skylt', view: DisplayPage, operator: true },
    schema: { title: 'Tidsschema', view: Schedule, operator: false },
    speaker: { title: 'Speaker', view: Speaker, operator: false },
    live: { title: 'Resultat', view: Live, operator: false },
    'logga-in': { title: 'Logga in', view: Login, operator: false },
  } as const;
  type Route = keyof typeof routes;
  /** Andra datorer än servern kan bara läsa: speaker, resultat och tidsschema. */
  const PUBLIC: readonly Route[] = ['speaker', 'live', 'schema', 'logga-in'];

  const read = (): Route => {
    const h = location.hash.replace(/^#\/?/, '') as Route;
    return h in routes ? h : '';
  };
  let route = $state<Route>(read());
  addEventListener('hashchange', () => (route = read()));

  // Alla ber om att få vara operatör; servern ger det bara till den egna datorn
  // (lokalt läge) eller till inloggade tidtagare (molnläge).
  const conn = connection('operator');
  const external = $derived(conn.cloud ? conn.role !== 'operator' : conn.local === false);
  // Inloggningen syns i menyn bara i molnläge, och bara för den som inte är inloggad.
  const visible = $derived(Object.entries(routes).filter(([k]) =>
    k === 'logga-in' ? conn.cloud === true && !conn.user : !external || PUBLIC.includes(k as Route)));
  $effect(() => { if (external && !PUBLIC.includes(route)) location.hash = '#/speaker'; });
  // Första gången appen öppnas (eller efter inloggning) utan öppen tävling:
  // gå direkt till Tävlingar i stället för en tom tidtagningsvy.
  let landed = false;
  $effect(() => {
    if (landed || external || conn.cloud === null || !conn.library) return;
    landed = true;
    if (!conn.library.open && route === '') location.hash = '#/tavlingar';
  });
  /** Alpin tävling: egna vyer för förberedelse, tidtagning, speaker och resultat; inget tidsschema. */
  const alpine = $derived(conn.state?.form === 'alpine');
  const ALPINE: Partial<Record<Route, { title: string; view: typeof Timing }>> = {
    '': { title: 'Tidtagning', view: AlpineTimingView },
    start: { title: 'Förbered', view: AlpinePrepare },
    speaker: { title: 'Speaker', view: AlpineSpeaker },
    live: { title: 'Resultat', view: AlpineResults },
  };
  const menu = $derived(visible.filter(([k]) => !(alpine && k === 'schema') && !(!alpine && k === 'diskning')).map(([k, x]) => [k, alpine ? ALPINE[k as Route] ?? x : x] as const));
  const r = $derived(alpine ? ALPINE[route] ?? routes[route] : routes[route]);
  const bridgeOk = $derived(conn.bridge?.connected ?? false);
</script>

<header>
  <div class="brand">
    <img class="logo" src={logo} alt="Sundsvalls Slalomklubb" />
    <span class="comp">{conn.state?.name || 'Ingen tävling'}</span>
  </div>
  <nav aria-label="Vyer">
    {#each menu as [key, x]}
      <a href={`#/${key}`} aria-current={route === key ? 'page' : undefined}>{x.title}</a>
    {/each}
  </nav>
  <div class="status">
    <span class="dot" class:ok={conn.online}></span>{conn.online ? 'Server' : 'Ingen server'}
    {#if conn.role === 'operator'}
      {#if conn.simulating}
        <span class="dot ok"></span><span>Klocksimulering</span>
      {:else}
        <span class="dot" class:ok={bridgeOk} class:warn={!!conn.bridge?.missing?.length}></span>
        <span title={conn.bridge?.message ?? ''}>{conn.bridge ? conn.bridge.description : 'Ingen klocka'}</span>
      {/if}
    {/if}
    {#if conn.cloud && conn.user}
      <a class="user" href="#/logga-in" title="Konto">{conn.user.name}</a>
      <button class="logout" onclick={() => conn.logout()}>Logga ut</button>
    {/if}
  </div>
</header>

{#if external}
  {#if conn.library && !conn.library.open}<div class="banner">Ingen tävling är öppen just nu.</div>{/if}
{:else if conn.library && !conn.library.open && route !== 'tavlingar' && route !== 'utrustning'}
  <div class="banner">Ingen tävling är öppen. <a href="#/tavlingar">Skapa eller öppna en tävling</a>.</div>
{:else if conn.state?.readonly}
  <div class="banner">Avslutad tävling: den kan visas och skrivas ut men inte ändras. <a href="#/tavlingar">Öppna för ändring under Tävlingar</a>.</div>
{/if}

<svelte:head><title>{r.title} · AlpinTiming</title></svelte:head>

<!-- Vyer som ändrar visas först när servern sagt vem man är. -->
{#if PUBLIC.includes(route) || (conn.cloud !== null && !external)}<r.view {conn} />{/if}

<style>
  header { background: var(--ink); color: #fff; padding: 10px 24px; display: flex; flex-wrap: wrap; gap: 10px 28px; align-items: center; justify-content: space-between; }
  .brand { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  .logo { height: 48px; width: 48px; border-radius: 50%; background: #fff; display: block; }
  .comp { color: #d5dbe5; }
  nav { display: flex; gap: 4px; flex-wrap: wrap; }
  nav a { color: #d5dbe5; text-decoration: none; padding: 8px 12px; border-radius: 8px; font-weight: 600; }
  nav a[aria-current='page'] { background: #fff; color: var(--ink); }
  .status { display: flex; align-items: center; gap: 8px; font-size: 14px; color: #d5dbe5; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #ef4444; display: inline-block; }
  .dot.ok { background: #34d399; }
  .dot.warn { background: var(--warn); }
  .user { color: #fff; font-weight: 600; margin-left: 8px; }
  .logout { background: none; border: 1px solid #5b6577; color: #d5dbe5; border-radius: 6px; padding: 4px 10px; font-size: 13px; }
  @media print { .logout, .user { display: none; } }
  .banner { background: #fff4d6; border-bottom: 1px solid #f0c75e; color: #5c3d00; padding: 10px 24px; font-weight: 600; }
  @media print { .banner { display: none; } }
</style>
