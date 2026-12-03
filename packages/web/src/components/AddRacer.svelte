<script lang="ts">
  import type { ManualInput } from '../lib/roster';

  let { classes, suggestBib, withTimes, onadd }: {
    classes: string[];
    /** Förslag på nummerlapp (nästa lediga i serierna). */
    suggestBib: number | null;
    /** Visa fält för SL-tider (MSR). */
    withTimes: boolean;
    /** Returnerar ett felmeddelande, eller null om åkaren lades till. */
    onadd: (m: ManualInput) => string | null;
  } = $props();

  let firstName = $state('');
  let lastName = $state('');
  let club = $state('');
  let className = $state('');
  let bib = $state('');
  let run1 = $state('');
  let run2 = $state('');
  let msg = $state('');
  let err = $state(false);

  function add(e: SubmitEvent) {
    e.preventDefault();
    const n = Number(bib || suggestBib);
    if (!firstName.trim() || !lastName.trim()) { msg = 'Fyll i förnamn och efternamn.'; err = true; return; }
    if (!className.trim()) { msg = 'Välj eller skriv en klass.'; err = true; return; }
    if (!Number.isInteger(n) || n < 1) { msg = 'Ange en nummerlapp.'; err = true; return; }
    const fail = onadd({ firstName, lastName, club, className, bib: n, run1, run2 });
    if (fail) { msg = fail; err = true; return; }
    msg = `${firstName.trim()} ${lastName.trim()} (nr ${n}) är tillagd i ${className.trim()}.`; err = false;
    firstName = ''; lastName = ''; club = ''; bib = ''; run1 = ''; run2 = '';
  }
</script>

<form class="add" onsubmit={add}>
  <label>Förnamn<input bind:value={firstName} autocomplete="off" /></label>
  <label>Efternamn<input bind:value={lastName} autocomplete="off" /></label>
  <label>Klubb<input bind:value={club} autocomplete="off" /></label>
  <label>Klass<input bind:value={className} list="psl-klasser" size="10" /></label>
  <datalist id="psl-klasser">{#each classes as c}<option value={c}></option>{/each}</datalist>
  <label>Nr<input bind:value={bib} inputmode="numeric" size="4" placeholder={suggestBib ? String(suggestBib) : ''} /></label>
  {#if withTimes}
    <label>Åk 1<input bind:value={run1} inputmode="decimal" size="6" placeholder="ss,hh" /></label>
    <label>Åk 2<input bind:value={run2} inputmode="decimal" size="6" placeholder="ss,hh" /></label>
  {/if}
  <button class="btn" type="submit">Lägg till</button>
</form>
{#if msg}<p class={err ? 'note' : 'muted'} role="status">{msg}</p>{/if}

<style>
  .add { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; margin: 8px 0; }
  .add input { min-width: 0; width: 100%; }
  .add label { flex: 1 1 120px; }
  .add label:has(input[size]) { flex: 0 1 90px; }
</style>
