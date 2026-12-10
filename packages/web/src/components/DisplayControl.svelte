<script lang="ts">
  import type { DisplayMode } from '@psl/server';
  import type { Connection } from '../lib/conn.svelte';
  import DisplayPreview from './DisplayPreview.svelte';

  /* Tidtagarens val av vad skylten visar, med kopian av skylten. */
  /** compact: bara lägesknapparna (i tidtagningen); kopian visas ändå om preview inte är false. */
  let { conn, compact = false, preview = true }: { conn: Connection; compact?: boolean; preview?: boolean } = $props();

  const modes: { id: DisplayMode['mode']; label: string }[] = [
    { id: 'tavling', label: 'Tävling' },
    { id: 'resultat', label: 'Resultat' },
    { id: 'klocka', label: 'Klocka' },
    { id: 'text', label: 'Egen text' },
    { id: 'slackt', label: 'Släckt' },
  ];
  const m = $derived(conn.displayMode);
  let t1 = $state('');
  let t2 = $state('');
  let filled = false;
  $effect(() => {
    if (!m || filled) return;
    filled = true;
    t1 = m.text[0]; t2 = m.text[1];
  });
  const set = (patch: Partial<DisplayMode>) => { if (m) conn.setDisplayMode({ ...m, ...patch }).catch(() => {}); };
  const showText = () => set({ mode: 'text', text: [t1, t2] });
</script>

{#if m}
  <div class="modes" role="radiogroup" aria-label="Skylten visar">
    {#each modes as x}
      <button class="btn small" class:primary={m.mode === x.id} role="radio" aria-checked={m.mode === x.id}
        onclick={() => (x.id === 'text' ? showText() : set({ mode: x.id }))}>{x.label}</button>
    {/each}
  </div>
  {#if compact}
    <!-- Bara knapparna. -->
  {:else if m.mode === 'tavling' && conn.state?.form !== 'alpine'}
    <label class="inline">Före start
      <select value={m.preStart} onchange={e => set({ preStart: (e.currentTarget as HTMLSelectElement).value as DisplayMode['preStart'] })}>
        <option value="banor">Namn och bana</option>
        <option value="heat">Heatnummer och startnummer</option>
      </select>
    </label>
  {:else if m.mode === 'klocka'}
    <label class="inline">Tid från
      <select value={m.clock} onchange={e => set({ clock: (e.currentTarget as HTMLSelectElement).value as DisplayMode['clock'] })}>
        <option value="dator">Datorns klocka</option>
        <option value="tidtagarklocka">Tidtagarklockan</option>
      </select>
    </label>
  {:else if m.mode === 'text'}
    <div class="text">
      <input bind:value={t1} maxlength="21" placeholder="Rad 1, t.ex. PAUS" aria-label="Egen text rad 1" />
      <input bind:value={t2} maxlength="21" placeholder="Rad 2, t.ex. START 13.00" aria-label="Egen text rad 2" />
      <button class="btn small" onclick={showText}>Visa</button>
    </div>
  {/if}
{/if}
{#if preview}<DisplayPreview {conn} />{/if}

<style>
  .modes { display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0 8px; }
  .inline { display: flex; flex-direction: row; align-items: center; gap: 8px; margin: 0 0 8px; font-weight: 400; }
  .text { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 8px; align-items: center; }
  .text input { flex: 1 1 160px; }
</style>
