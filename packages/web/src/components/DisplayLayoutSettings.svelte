<script lang="ts">
  // Hur skylten visar texten (Hampus 2026-12-10). Inspirerat av SSF Timings resultattavla:
  // rader för åkare på start, i banan och i mål, ledaren, +tid, (plats), förnamn med en bokstav,
  // tid som står still efter målgång och resultatvisning som bläddrar.
  import type { AlpineRowKind, DisplayLayout, DisplayMode } from '@psl/server';
  import type { Connection } from '../lib/conn.svelte';

  let { conn }: { conn: Connection } = $props();
  const m = $derived(conn.displayMode);
  const L = $derived(m?.layout);
  const alpine = $derived(conn.state?.form === 'alpine');

  const set = (patch: Partial<DisplayLayout>) => { if (m) conn.setDisplayMode({ ...m, layout: { ...m.layout, ...patch } }).catch(() => {}); };
  const setMode = (patch: Partial<DisplayMode>) => { if (m) conn.setDisplayMode({ ...m, ...patch }).catch(() => {}); };
  const val = (e: Event) => (e.currentTarget as HTMLSelectElement | HTMLInputElement).value;
  const rowKinds: { id: AlpineRowKind; label: string }[] = [
    { id: 'banan', label: 'I banan (med rullande tid)' },
    { id: 'start', label: 'På start' },
    { id: 'mal', label: 'Senast i mål' },
    { id: 'ledare', label: 'Ledaren i klassen' },
    { id: 'tom', label: 'Tom rad' },
  ];
  const setRow = (i: 0 | 1, k: AlpineRowKind) => { if (L) set({ alpineRows: i === 0 ? [k, L.alpineRows[1]] : [L.alpineRows[0], k] }); };
</script>

{#if m && L}
  <section class="card">
    <h2>Hur det visas</h2>
    <p class="muted">Gäller alla tävlingar på den här datorn. Ändringar syns direkt på skylten och i kopian.</p>

    <h3>Namn och plats</h3>
    <div class="row">
      <label>Namn
        <select value={L.name} onchange={e => set({ name: val(e) as DisplayLayout['name'] })}>
          <option value="efternamn-fornamn">EFTERNAMN Förnamn (som SSF Timing)</option>
          <option value="efternamn">EFTERNAMN</option>
          <option value="efternamn-f">EFTERNAMN F (förnamn en bokstav)</option>
          <option value="f-efternamn">F EFTERNAMN</option>
          <option value="fornamn-e">Förnamn E (efternamn en bokstav)</option>
        </select></label>
      <label>Före namnet
        <select value={L.mark} onchange={e => set({ mark: val(e) as DisplayLayout['mark'] })}>
          <option value="plats">Plats (startnummer på start och i banan)</option>
          <option value="startnr">Startnummer</option>
          <option value="inget">Inget</option>
        </select></label>
      <label class="check"><input type="checkbox" checked={L.parens} onchange={e => set({ parens: (e.currentTarget as HTMLInputElement).checked })} /> Plats inom parentes (3)</label>
    </div>
    <p class="muted small">Med tid på raden får plats och namn 11 tecken; resten kapas. Tiden står till höger (x = 4A), som hos SSF Timing.</p>

    <div class="forms">
      <div class="form" class:current={alpine}>
        <h3>Alpint, tävlingsläge {#if alpine}<span class="tag">Den här tävlingen</span>{/if}</h3>
        <div class="row">
          <label>Rad 1<select value={L.alpineRows[0]} onchange={e => setRow(0, val(e) as AlpineRowKind)}>{#each rowKinds as k}<option value={k.id}>{k.label}</option>{/each}</select></label>
          <label>Rad 2<select value={L.alpineRows[1]} onchange={e => setRow(1, val(e) as AlpineRowKind)}>{#each rowKinds as k}<option value={k.id}>{k.label}</option>{/each}</select></label>
        </div>
        <div class="row">
          <label>Rullande tid
            <select value={L.rolling} onchange={e => set({ rolling: val(e) as DisplayLayout['rolling'] })}>
              <option value="sekunder">Hela sekunder</option>
              <option value="tiondelar">Tiondelar</option>
              <option value="av">Av</option>
            </select></label>
          <label>Senast i mål visar
            <select value={L.finishTime} onchange={e => set({ finishTime: val(e) as DisplayLayout['finishTime'] })}>
              <option value="tid">Åktid (åk 2: totaltid)</option>
              <option value="diff">+tid efter ledaren</option>
            </select></label>
          <label>Efter målgång
            <select value={String(L.holdS)} onchange={e => set({ holdS: Number(val(e)) })}>
              <option value="0">Visa raderna ovan direkt</option>
              {#each [4, 6, 8, 10, 15, 20] as s}<option value={String(s)}>Målgång och ledare i {s} s</option>{/each}
            </select></label>
        </div>
        <p class="muted small">Efter en målgång visas åkaren som kom i mål (plats och tid) på rad 1 och ledaren i klassen på rad 2 (tvåan om åkaren leder), som när tiden står still i SSF Timing. Klasser utan placering (U8) visar aldrig tid eller plats. Vändpunktsskylten hinner inte med tiondelar särskilt bra; hela sekunder rekommenderas.</p>
      </div>

      <div class="form" class:current={!alpine && !!conn.state}>
        <h3>PSL, tävlingsläge {#if !alpine && conn.state}<span class="tag">Den här tävlingen</span>{/if}</h3>
        <div class="row">
          <label>Före start
            <select value={m.preStart} onchange={e => setMode({ preStart: val(e) as DisplayMode['preStart'] })}>
              <option value="banor">Namn och bana (rad 1 röd, rad 2 blå)</option>
              <option value="heat">Heatnummer och startnummer</option>
            </select></label>
        </div>
        <p class="muted small">Efter åket: plats 1/2, VANN eller VIDARE för vinnaren och marginalen för den andra (i åk 2 sammanlagt med påslaget). Står kvar tills nästa åk startas.</p>
      </div>
    </div>

    <h3>Resultatvisning</h3>
    <div class="row">
      <label>Byt sida var
        <select value={String(L.pageS)} onchange={e => set({ pageS: Number(val(e)) })}>
          {#each [2, 3, 4, 5, 6, 8, 10, 15] as s}<option value={String(s)}>{s} s</option>{/each}
        </select></label>
      <label class="check"><input type="checkbox" checked={L.classHeader} onchange={e => set({ classHeader: (e.currentTarget as HTMLInputElement).checked })} /> Klassens namn som egen sida (alpint)</label>
    </div>
    <p class="muted small">Alpint: klass för klass, två åkare per sida (åk 1, eller totalt när åk 2 körs). PSL: de senaste åken, ett per sida.</p>
  </section>
{/if}

<style>
  h2 { font-size: 20px; margin-bottom: 6px; }
  h3 { font-size: 16px; margin: 14px 0 4px; display: flex; gap: 8px; align-items: center; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 6px 0; }
  .check { flex-direction: row; align-items: center; gap: 6px; font-weight: 400; }
  .forms { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 12px; margin-top: 8px; }
  .form { border: 1px solid var(--line); border-radius: 10px; padding: 4px 14px 10px; }
  .form.current { border: 2px solid var(--blue); }
  .tag { font-size: 12px; font-weight: 700; padding: 1px 8px; border-radius: 999px; background: #eef4ff; color: var(--blue); }
  .small { font-size: 14px; }
</style>
