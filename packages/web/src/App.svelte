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
  import Overview from './views/Overview.svelte';
  import { openInfo } from './lib/meta';
  import { PHASES, PHASE_NAME, phaseOf, prepStatus, type Phase } from './lib/phase';
  import { nav } from './lib/nav.svelte';

  const routes = {
    tavlingar: { title: 'Tävlingar', view: Competitions, operator: true },
    oversikt: { title: 'Översikt', view: Overview, operator: true },
    '': { title: 'Tidtagning', view: Timing, operator: true },
    start: { title: 'Tävling', view: Setup, operator: true },
    anmalda: { title: 'Anmälda', view: Setup, operator: true },
    ranking: { title: 'Ranking och nummerlappar', view: Setup, operator: true },
    klassordning: { title: 'Klassordning och stegar', view: Setup, operator: true },
    klasser: { title: 'Klasser', view: AlpinePrepare, operator: true },
    lottning: { title: 'Startnummer och lottning', view: AlpinePrepare, operator: true },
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
  $effect(() => { nav.route = route; });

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
    if (conn.library.open && !conn.state) return; // vänta på tävlingens läge
    landed = true;
    if (!conn.library.open && route === '') location.hash = '#/tavlingar';
    // Med en öppen tävling: översikten, utom när tävlingen redan är igång.
    else if (conn.library.open && route === '' && conn.state && !running) location.hash = '#/oversikt';
  });
  /** Alpin tävling: egna vyer för förberedelse, tidtagning, speaker och resultat; inget tidsschema. */
  const alpine = $derived(conn.state?.form === 'alpine');
  const ALPINE: Partial<Record<Route, { title: string; view: typeof Timing }>> = {
    '': { title: 'Tidtagning', view: AlpineTimingView },
    start: { title: 'Tävling', view: AlpinePrepare },
    anmalda: { title: 'Anmälda', view: AlpinePrepare },
    speaker: { title: 'Speaker', view: AlpineSpeaker },
    live: { title: 'Resultat', view: AlpineResults },
  };
  const titleOf = (k: Route) => (alpine ? ALPINE[k] ?? routes[k] : routes[k]).title;
  /** Andra datorer (bara läsning): en enkel meny som förut. */
  const menu = $derived(visible.filter(([k]) => !(alpine && k === 'schema') && !(!alpine && k === 'diskning')).map(([k]) => [k, titleOf(k as Route)] as const));
  const r = $derived(alpine ? ALPINE[route] ?? routes[route] : routes[route]);

  // ── Faser (Hampus 2026-12-10): Förbered → Kör → Efter, och utrustning under kugghjulet. ──
  const PAGES: Record<'alpine' | 'psl', Record<Phase, Route[]>> = {
    alpine: { forbered: ['oversikt', 'start', 'anmalda', 'klasser', 'lottning'], kor: ['oversikt', '', 'diskning', 'speaker', 'live'], efter: ['oversikt', 'live', 'diskning', 'speaker'] },
    psl: { forbered: ['oversikt', 'start', 'anmalda', 'ranking', 'klassordning', 'schema'], kor: ['oversikt', '', 'speaker', 'schema', 'live'], efter: ['oversikt', 'live', 'schema'] },
  };
  /** Sidan man kommer till när man klickar på fasen. */
  const MAIN: Record<Phase, Route> = { forbered: 'oversikt', kor: '', efter: 'live' };
  const GEAR: Route[] = ['tavlingar', 'utrustning', 'skylt'];
  const pages = $derived(PAGES[alpine ? 'alpine' : 'psl']);
  const current = $derived(phaseOf(conn.state));
  const running = $derived(!!conn.state && (conn.state.alpine ? conn.state.alpine.run > 0 : conn.state.started) && current === 'kor');
  const hasComp = $derived(!!conn.library?.open && !!conn.state?.competitionId);
  /** Fasen man tittar på: den senast valda om sidan finns där, annars tävlingens fas, annars den första som har sidan. */
  let lastPhase = $state<Phase | null>(null);
  const shownPhase = $derived.by((): Phase | 'gear' => {
    if (GEAR.includes(route) || route === 'logga-in') return 'gear';
    if (lastPhase && pages[lastPhase].includes(route)) return lastPhase;
    if (pages[current].includes(route)) return current;
    return PHASES.find(p => pages[p].includes(route)) ?? current;
  });
  $effect(() => { const p = shownPhase; if (p !== 'gear' && conn.state) lastPhase = p; });
  const subtabs = $derived(shownPhase === 'gear' ? GEAR : pages[shownPhase]);
  const subTitle = (k: Route) => (k === 'utrustning' ? 'Klocka' : titleOf(k));
  const phaseDone = (p: Phase) => PHASES.indexOf(p) < PHASES.indexOf(current);
  /** Förbereds flikar hålls kvar i bakgrunden, så att inlästa filer och osparade ändringar finns kvar mellan flikarna. */
  const PREP: Record<'alpine' | 'psl', Route[]> = { alpine: ['start', 'anmalda', 'klasser', 'lottning'], psl: ['start', 'anmalda', 'ranking', 'klassordning'] };
  const onPrep = $derived(PREP[alpine ? 'alpine' : 'psl'].includes(route));
  const status = $derived(prepStatus(conn.state));
  function gotoPhase(p: Phase) { lastPhase = p; location.hash = `#/${MAIN[p]}`; }
  const bridgeOk = $derived(conn.bridge?.connected ?? false);
</script>

<header>
  <div class="brand">
    <img class="logo" src={logo} alt="Sundsvalls Slalomklubb" />
    {#if external}
      <span class="comp">{conn.state?.name || 'Ingen tävling'}</span>
    {:else}
      <a class="comp btnlike" href="#/tavlingar" title="Byt eller skapa tävling">{hasComp ? conn.state?.name || openInfo(conn.library)?.name || 'Namnlös tävling' : 'Ingen tävling öppen'} <span aria-hidden="true">▾</span></a>
    {/if}
  </div>
  {#if external}
    <nav aria-label="Vyer">
      {#each menu as [key, title]}
        <a href={`#/${key}`} aria-current={route === key ? 'page' : undefined}>{title}</a>
      {/each}
    </nav>
  {:else if hasComp}
    <nav class="phases" aria-label="Faser">
      {#each PHASES as p, i}
        {#if i > 0}<span class="arrow" aria-hidden="true">›</span>{/if}
        <button class="ph" class:done={phaseDone(p)} class:cur={shownPhase === p} aria-current={shownPhase === p ? 'step' : undefined} onclick={() => gotoPhase(p)}>
          <span class="n" aria-hidden="true">{phaseDone(p) ? '✓' : i + 1}</span>{PHASE_NAME[p]}
        </button>
      {/each}
    </nav>
  {/if}
  <div class="status">
    {#if !external && conn.state?.alpine && (conn.state.alpine.locked.start || conn.state.alpine.locked.finish)}
      <a class="lockpill" href="#/" title="Spärrar i tidtagningen">⛔ {[conn.state.alpine.locked.start ? 'START SPÄRRAD' : '', conn.state.alpine.locked.finish ? 'MÅL SPÄRRAT' : ''].filter(Boolean).join(' · ')}</a>
    {/if}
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
    {#if !external}<a class="gear" class:on={shownPhase === 'gear'} href="#/utrustning" title="Utrustning: klocka, skylt och tävlingar" aria-label="Utrustning">⚙</a>{/if}
  </div>
</header>
{#if !external && (hasComp || shownPhase === 'gear')}
  <nav class="sub" aria-label={shownPhase === 'gear' ? 'Utrustning' : PHASE_NAME[shownPhase]}>
    {#each subtabs as k (k)}
      {@const st = shownPhase === 'forbered' ? status[k] : undefined}
      <a href={`#/${k}`} aria-current={route === k ? 'page' : undefined}>{#if st}<span class="st" class:ok={st.ok} aria-label={st.ok ? 'klar' : 'inte klar'}>{st.ok ? '✓' : '!'}</span>{/if}{subTitle(k)}{#if st?.count}<span class="cnt">{st.count}</span>{/if}</a>
    {/each}
  </nav>
{/if}

{#if external}
  {#if conn.library && !conn.library.open}<div class="banner">Ingen tävling är öppen just nu.</div>{/if}
{:else if conn.library && !conn.library.open && route !== 'tavlingar' && route !== 'utrustning'}
  <div class="banner">Ingen tävling är öppen. <a href="#/tavlingar">Skapa eller öppna en tävling</a>.</div>
{:else if conn.state?.readonly}
  <div class="banner">Avslutad tävling: den kan visas och skrivas ut men inte ändras. <a href="#/tavlingar">Öppna för ändring under Tävlingar</a>.</div>
{/if}

<svelte:head><title>{r.title} · AlpinTiming</title></svelte:head>

<!-- Vyer som ändrar visas först när servern sagt vem man är. -->
{#if PUBLIC.includes(route) || (conn.cloud !== null && !external)}
  {#if !external && hasComp && !conn.state?.readonly}
    {#key conn.state?.competitionId}
      <div class="prep" hidden={!onPrep}>{#if alpine}<AlpinePrepare {conn} />{:else}<Setup {conn} />{/if}</div>
    {/key}
  {/if}
  {#if !onPrep || external || !hasComp || conn.state?.readonly}<r.view {conn} />{/if}
{/if}

<style>
  header { background: var(--ink); color: #fff; padding: 10px 24px; display: flex; flex-wrap: wrap; gap: 10px 28px; align-items: center; justify-content: space-between; }
  .brand { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  .logo { height: 48px; width: 48px; border-radius: 50%; background: #fff; display: block; }
  .comp { color: #d5dbe5; }
  nav { display: flex; gap: 4px; flex-wrap: wrap; }
  nav a { color: #d5dbe5; text-decoration: none; padding: 8px 12px; border-radius: 8px; font-weight: 600; }
  nav a[aria-current='page'] { background: #fff; color: var(--ink); }
  .comp.btnlike { color: #fff; font-weight: 600; text-decoration: none; padding: 6px 10px; border: 1px solid #3a4558; border-radius: 8px; }
  .comp.btnlike:hover { border-color: #6b778a; }
  .phases { display: flex; align-items: center; gap: 6px; }
  .ph { display: flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 10px; color: #d5dbe5; font-weight: 600; font-size: 17px; background: none; border: 0; cursor: pointer; font-family: inherit; }
  .ph:hover { background: rgb(255 255 255 / .08); }
  .ph .n { width: 24px; height: 24px; border-radius: 50%; border: 2px solid #6b778a; display: grid; place-items: center; font-size: 13px; }
  .ph.done .n { background: #34d399; border-color: #34d399; color: var(--ink); }
  .ph.cur { background: #fff; color: var(--ink); }
  .ph.cur .n { border-color: var(--ink); }
  .ph.cur.done .n { border-color: #34d399; }
  .ph:focus-visible, .gear:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .arrow { color: #6b778a; }
  .gear { color: #d5dbe5; text-decoration: none; font-size: 20px; line-height: 1; padding: 6px 9px; border: 1px solid #3a4558; border-radius: 8px; margin-left: 6px; }
  .gear.on { background: #fff; color: var(--ink); }
  nav.sub { display: flex; gap: 4px; flex-wrap: wrap; padding: 0 24px; border-bottom: 1px solid var(--line); background: var(--bg-2); }
  nav.sub a { padding: 12px 14px; font-weight: 600; color: var(--muted); text-decoration: none; border-bottom: 3px solid transparent; border-radius: 0; }
  nav.sub a[aria-current='page'] { color: var(--ink); border-bottom-color: var(--ink); background: none; }
  nav.sub a:hover { color: var(--ink); }
  nav.sub a { display: inline-flex; align-items: center; gap: 7px; }
  .st { width: 18px; height: 18px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 11px; font-weight: 700; border: 2px solid var(--warn); color: var(--amber); background: var(--warn-bg); }
  .st.ok { border: 0; background: #dcfce7; color: var(--green); }
  .cnt { font-weight: 400; color: var(--muted); font-size: 14px; }
  @media print { nav.sub, .gear, .phases { display: none; } }
  .lockpill { font-weight: 700; font-size: 13px; padding: 4px 10px; border-radius: 999px; background: var(--red); color: #fff; letter-spacing: .03em; text-decoration: none; white-space: nowrap; }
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
