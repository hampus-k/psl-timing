<script lang="ts">
  import type { Connection } from '../lib/conn.svelte';
  import type { Checkpoint } from '@psl/server';
  import { racerName, resultText } from '../lib/format';
  import { bracketOf, multiClass } from '../lib/classes';
  import { longDate } from '../lib/meta';
  import Accounts from '../components/Accounts.svelte';
  import { FORM_LABEL, formOf, timeSv, type CompetitionForm } from '@psl/core';
  import { runTimeUs } from '@psl/alpine';
  import { fullName, rideOf, statusText } from '../lib/alpine';

  let { conn }: { conn: Connection } = $props();
  const lib = $derived(conn.library);
  const open = $derived(lib?.list.find(c => c.id === lib.open) ?? null);
  let newName = $state('');
  const today = () => new Date().toLocaleDateString('sv-SE');
  const latest = $derived([...(lib?.list ?? [])].sort((a, b) => b.createdAt - a.createdAt)[0]);
  let newDate = $state(today());
  let newVenue = $state<string | null>(null);
  let newClub = $state<string | null>(null);
  const venueValue = $derived(newVenue ?? latest?.venue ?? 'Södra Berget');
  const clubValue = $derived(newClub ?? latest?.club ?? 'Sundsvalls Slalomklubb');
  let editing = $state(false);
  let eDate = $state(''), eVenue = $state(''), eClub = $state('');
  function startEdit() {
    if (!open) return;
    eDate = open.date ?? ''; eVenue = open.venue ?? ''; eClub = open.club ?? ''; editing = true;
  }
  async function saveDetails(e: Event) {
    e.preventDefault();
    if (!open) return;
    await act({ op: 'details', id: open.id, date: eDate, venue: eVenue, club: eClub });
    if (!conn.error) editing = false;
  }
  let busy = $state(false);
  let ask = $state<'finish' | null>(null);
  /** Tävlingen som väntar på "Ja, radera". */
  let askDelete = $state<string | null>(null);

  const date = (ms: number) => new Date(ms).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
  async function act(a: Parameters<Connection['libraryAction']>[0]) {
    busy = true;
    try { await conn.libraryAction(a); ask = null; } catch { /* conn.error visas */ } finally { busy = false; }
  }
  const st = $derived(conn.state);
  const points = $derived([...(st?.history ?? [])].reverse());
  const lastPoint = $derived(st?.history.at(-1)?.eventId ?? null);
  let target = $state<number | null>(null);
  const time = (ms: number) => new Date(ms).toLocaleTimeString('sv-SE');
  const alpine = $derived(st?.alpine ?? null);
  /** Antal heat (PSL) eller klara åkare (alpint) efter punkten. */
  const after = (p: Checkpoint) => (st?.history ?? []).filter(x => x.eventId > p.eventId && (x.finished || x.alpine?.racerId) && !x.voided).length;
  function pointText(p: Checkpoint): string {
    if (p.alpine) {
      const { run, racerId } = p.alpine;
      if (run === 0) return 'Lottningen (före åk 1)';
      if (!racerId) return `Åk ${run} startat`;
      const r = alpine?.setup.racers.find(x => x.id === racerId);
      const cls = alpine?.setup.classes.find(c => c.id === r?.classId);
      return `Åk ${run} · ${r ? `${r.bib} ${fullName(r)}` : racerId}${cls ? ` · ${cls.name}` : ''}`;
    }
    const f = p.finished;
    if (!f) return 'Före första heatet (stegarna skapade)';
    return `Heat ${f.heatNo} · ${multiClass(st) ? `${f.className} · ` : ''}${f.heatLabel} · åk ${f.runIndex + 1}`;
  }
  function sideText(p: Checkpoint, lane: 'red' | 'blue'): string {
    const f = p.finished!;
    const me = f[lane], other = f[lane === 'red' ? 'blue' : 'red'];
    if (!me.racerId) return 'Ensamåk';
    const r = resultText(me.result, other.result);
    return `${racerName(bracketOf(st, f.classId), me.racerId, 'short')} ${r.text === '—' ? '' : r.text}`;
  }
  /** Alpint: åkarens tid eller status i åket vid punkten (som den är nu). */
  function alpineResult(p: Checkpoint): string {
    const a = p.alpine;
    if (!a?.racerId || a.run === 0) return '';
    const ride = rideOf(alpine, a.run, a.racerId);
    const t = runTimeUs(ride);
    return statusText(ride) || (t !== null ? timeSv(t) : '');
  }
  async function rollback(p: Checkpoint) {
    try { await conn.send({ t: 'rollback', toEventId: p.eventId }); target = null; } catch { /* conn.error visas */ }
  }
  async function restore(id: number) {
    try { await conn.send({ t: 'restore', rollbackEventId: id }); } catch { /* conn.error visas */ }
  }

  let newForm = $state<CompetitionForm>('psl');

  async function create(e: Event) {
    e.preventDefault();
    await act({ op: 'create', name: newName, form: newForm, date: newDate, venue: venueValue, club: clubValue });
    if (!conn.error) { newName = ''; newDate = today(); newVenue = newClub = null; location.hash = '#/start'; }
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
        <p class="meta">{[open.date ? longDate(open.date) : 'Inget datum', open.venue || 'Ingen backe angiven', open.club || 'Ingen klubb angiven'].join(' · ')}
          {#if !editing}<button class="btn small" disabled={busy} onclick={startEdit}>Ändra uppgifter</button>{/if}</p>
        {#if editing}
          <form class="row" onsubmit={saveDetails}>
            <label class="field">Datum<input type="date" bind:value={eDate} /></label>
            <label class="grow">Backe<input bind:value={eVenue} maxlength="80" /></label>
            <label class="grow">Klubb<input bind:value={eClub} maxlength="80" /></label>
            <button class="btn primary" type="submit" disabled={busy}>Spara</button>
            <button class="btn" type="button" onclick={() => (editing = false)}>Avbryt</button>
          </form>
        {/if}
        <p class="muted">{open.racers ?? 0} åkare · {open.heatsDone ?? 0} av {open.heatsTotal ?? 0} {formOf(open) === 'alpine' ? 'åk' : 'heat'} körda · skapad {date(open.createdAt)}</p>
        <div class="row">
          {#if open.status === 'aktiv'}
            <a class="btn primary" href="#/">Till tidtagningen</a>
            <a class="btn" href="#/start">{formOf(open) === 'alpine' ? 'Förbered' : 'Startlista'}</a>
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

    {#if open && open.status === 'aktiv' && points.length}
      <section class="card">
        <h2>Gå tillbaka till en känd punkt</h2>
        {#if alpine}
          <p class="muted">Om något blev fel utan att det märktes: välj den senaste åkaren där allt var rätt. Tävlingen blir som den var direkt efter att åkaren gick i mål eller fick status. Inget raderas: det som hände efter punkten återkallas men finns kvar i loggen, och klocktiderna efter punkten läggs bland oparade tider så att de kan tilldelas igen.</p>
        {:else}
          <p class="muted">Om något blev fel utan att det märktes: välj det senaste heatet där allt var rätt. Tävlingen blir som den var direkt efter det heatet. Inget raderas: heaten efter punkten återkallas men finns kvar i loggen, och deras klocktider läggs bland oparade tider så att de kan tilldelas igen. En säkerhetskopia sparas efter varje heat.</p>
        {/if}
        {#each (st?.rollbacks ?? []).filter(r => r.canRestore) as rb (rb.eventId)}
          <div class="ask">Tävlingen gick tillbaka kl. {time(rb.at)} ({alpine ? `${rb.revoked} händelser` : `${rb.revokedHeats} heat`} återkallade).
            <button class="btn small" onclick={() => restore(rb.eventId)}>Ångra återgången</button></div>
        {/each}
        <div class="scroll">
          <table>
            <thead><tr><th>Punkt</th>{#if alpine}<th>Tid</th>{:else}<th>Röd</th><th>Blå</th>{/if}<th>{alpine ? 'Klockan' : 'Bekräftat'}</th><th></th></tr></thead>
            <tbody>
              {#each points as p (p.eventId)}
                <tr class:voided={p.voided} class:now={p.eventId === lastPoint}>
                  <td>{pointText(p)}{#if p.voided} <span class="muted">(omkört)</span>{/if}</td>
                  {#if alpine}
                    <td class="tabular">{alpineResult(p)}</td>
                  {:else}
                    <td>{p.finished ? sideText(p, 'red') : ''}</td>
                    <td>{p.finished ? sideText(p, 'blue') : ''}</td>
                  {/if}
                  <td class="tabular">{time(p.at)}</td>
                  <td>{#if p.eventId === lastPoint}<span class="muted">Senaste</span>{:else}<button class="btn small" onclick={() => (target = p.eventId)}>Gå tillbaka hit</button>{/if}</td>
                </tr>
                {#if target === p.eventId}
                  <tr><td colspan={alpine ? 4 : 5}><div class="ask">
                    {#if alpine}
                      <strong>Gå tillbaka till: {pointText(p)}?</strong> {after(p)} åkare blev klara efter punkten. Alla åkare får tillbaka läget de hade vid punkten (i startkön, i banan eller i mål), och klocktiderna efter punkten blir oparade. Det går att ångra så länge inga nya tider eller handgrepp har kommit.
                    {:else}
                      <strong>Gå tillbaka till: {pointText(p)}?</strong> {after(p)} heat efter punkten återkallas och nästa heat ställs på start. Det går att ångra så länge inget nytt heat har körts.
                    {/if}
                    <div class="row">
                      <button class="btn primary small" onclick={() => rollback(p)}>Gå tillbaka hit</button>
                      <button class="btn small" onclick={() => (target = null)}>Avbryt</button>
                    </div></div></td></tr>
                {/if}
              {/each}
            </tbody>
          </table>
        </div>
      </section>
    {/if}

    <section class="card">
      <h2>Ny tävling</h2>
      <form class="row" onsubmit={create}>
        <fieldset class="forms">
          <legend>Tävlingsform</legend>
          <label class="form-opt"><input type="radio" name="form" value="psl" bind:group={newForm} /> <span><strong>{FORM_LABEL.psl}</strong><br /><span class="muted small">Två banor, stegar och heat.</span></span></label>
          <label class="form-opt"><input type="radio" name="form" value="alpine" bind:group={newForm} /> <span><strong>{FORM_LABEL.alpine}</strong><br /><span class="muted small">SL och GS med ett eller två åk. Startkö, i banan, mål.</span></span></label>
        </fieldset>
        <label class="grow">Namn<input bind:value={newName} placeholder="t.ex. Klubbslalom 2027 eller MSR PSL" /></label>
        <label class="field">Datum<input type="date" bind:value={newDate} /></label>
        <label class="grow">Backe<input value={venueValue} oninput={e => (newVenue = e.currentTarget.value)} maxlength="80" /></label>
        <label class="grow">Klubb<input value={clubValue} oninput={e => (newClub = e.currentTarget.value)} maxlength="80" /></label>
        <button class="btn go" type="submit" disabled={busy || !newName.trim()}>Skapa och öppna</button>
      </form>
      {#if open}<p class="muted small">{open.name} stängs och sparas när den nya öppnas.</p>{/if}
    </section>

    <section class="card">
      <h2>Alla tävlingar</h2>
      {#if lib.list.length}
        <table>
          <thead><tr><th>Namn</th><th>Form</th><th>Datum</th><th>Backe</th><th>Status</th><th>Åkare</th><th>Heat</th><th>Skapad</th><th>Senast ändrad</th><th></th></tr></thead>
          <tbody>
            {#each lib.list as c (c.id)}
              <tr class:current={c.id === lib.open}>
                <td><strong>{c.name}</strong></td>
                <td><span class="form-tag">{formOf(c) === 'psl' ? 'PSL' : 'Alpint'}</span></td>
                <td class="tabular">{c.date ?? '–'}</td>
                <td>{c.venue || '–'}</td>
                <td>{c.id === lib.open ? 'Öppen · ' : ''}{c.status === 'avslutad' ? 'Avslutad' : 'Pågår'}</td>
                <td class="tabular">{c.racers ?? '–'}</td>
                <td class="tabular">{c.heatsTotal ? `${c.heatsDone} av ${c.heatsTotal}` : '–'}</td>
                <td class="tabular">{date(c.createdAt)}</td>
                <td class="tabular">{date(c.updatedAt)}</td>
                <td class="acts">{#if c.id !== lib.open}
                  {#if askDelete === c.id}
                    <span class="askdel">Radera {c.name}?
                      <button class="btn small danger" disabled={busy} onclick={async () => { await act({ op: 'delete', id: c.id }); askDelete = null; }}>Ja, radera</button>
                      <button class="btn small" onclick={() => (askDelete = null)}>Avbryt</button></span>
                  {:else}
                    <button class="btn small" disabled={busy} onclick={() => act({ op: 'open', id: c.id })}>{c.status === 'avslutad' ? 'Öppna för utskrift' : 'Öppna'}</button>
                    <button class="btn small" disabled={busy} onclick={() => (askDelete = c.id)}>Radera</button>
                  {/if}
                {/if}</td>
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
  {#if conn.cloud && conn.user?.role === 'admin'}<Accounts {conn} />{/if}
</main>

<style>
  .acts { white-space: nowrap; }
  .acts .btn + .btn { margin-left: 4px; }
  .askdel { display: inline-flex; gap: 6px; align-items: center; font-weight: 600; white-space: normal; }
  .danger { background: var(--red); color: #fff; border-color: var(--red); }
  main { padding: 24px; display: flex; flex-direction: column; gap: 20px; max-width: 1100px; margin: 0 auto; }
  h2 { margin: 0 0 10px; font-size: 18px; }
  .big { font-size: 20px; margin: 0 0 4px; display: flex; gap: 12px; align-items: center; }
  .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-end; margin-top: 10px; }
  .row a.btn { display: inline-flex; align-items: center; text-decoration: none; }
  .field { display: flex; flex-direction: column; gap: 4px; font-weight: 600; }
  .meta { margin: 0 0 6px; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; font-weight: 600; }
  .grow { flex: 1; display: flex; flex-direction: column; gap: 4px; font-weight: 600; }
  .tag { font-size: 13px; padding: 2px 10px; border-radius: 999px; background: #e8f8ee; color: var(--green); font-weight: 700; }
  .tag.done { background: var(--line-2); color: var(--ink-2); }
  .ask { margin-top: 12px; background: #fff4d6; border: 1px solid #f0c75e; border-radius: 10px; padding: 12px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--line-2); }
  tr.current, tr.now { background: #e8f8ee; }
  tr.voided td:not(:last-child) { text-decoration: line-through; color: var(--muted); }
  .scroll { max-height: 480px; overflow: auto; margin-top: 10px; }
  .ask .btn { margin-left: 8px; }
  .small { font-size: 13px; }
  .forms { flex-basis: 100%; border: 0; margin: 0; padding: 0; display: flex; gap: 10px; flex-wrap: wrap; }
  .forms legend { font-weight: 600; margin-bottom: 6px; }
  .form-opt { display: flex; flex-direction: row; gap: 8px; align-items: flex-start; border: 1px solid #b8c0cc; border-radius: 10px; padding: 10px 12px; min-width: 240px; font-weight: 400; }
  .form-opt input { min-height: 0; margin-top: 4px; }
  .form-opt:has(input:checked) { border: 2px solid var(--blue); }
  .form-tag { font-size: 13px; font-weight: 700; padding: 2px 10px; border-radius: 999px; background: #fdecef; color: var(--red-ink); }
</style>
