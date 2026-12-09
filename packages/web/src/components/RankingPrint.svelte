<script lang="ts">
  import type { ClassRanking, RankRule, SlEntry, SlRun } from '@psl/psl';
  import { formatSeconds } from '@psl/core';
  import { parseCellRunTime } from '../lib/import';
  import PrintLogo from './PrintLogo.svelte';

  $effect(() => {
    document.body.classList.add('ranking-print');
    return () => document.body.classList.remove('ranking-print');
  });

  let { mode, title, meta = '', rule, rankings, prequalText }: {
    /** Datum, backe och klubb. */
    meta?: string;
    mode: 'list' | 'report';
    title: string;
    rule: RankRule;
    /** I nummerlappsordning, med nummerlappen i `bib`. */
    rankings: ClassRanking[];
    prequalText: Record<string, string>;
  } = $props();

  const printed = new Date().toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
  const t = (e: SlEntry, r: SlRun) => (r.status === 'OK' && r.timeUs ? formatSeconds(r.timeUs, 2).replace('.', ',') : e.manual ? '–' : r.status);
  const pq = (id: string) => parseCellRunTime(prequalText[id]);
  const prequalResult = (c: ClassRanking) => {
    const cont = c.ranked.filter(r => r.prequal);
    const timed = cont.filter(r => pq(r.id) !== undefined).sort((a, b) => pq(a.id)! - pq(b.id)! || a.rank - b.rank);
    return { cont, inIds: new Set(timed.slice(0, c.prequalSlots).map(r => r.id)), anyTime: timed.length > 0 };
  };
</script>

<div class="print-area">
  <PrintLogo />
  <div class="phead">
    <h1>{title || 'Parallellslalom'}</h1>
    {#if meta}<div class="meta">{meta}</div>{/if}
    <div>{mode === 'list' ? 'Rankinglista för nummerlappar' : 'Rankingrapport'} · {rule === 'msr' ? 'MSR PSL' : 'Standard (efter startnummer)'} · utskriven {printed}</div>
  </div>

  {#each rankings as c (c.className)}
    {@const q = c.ladderSize / 4}
    {@const cols = mode === 'list' ? 5 : rule === 'msr' ? 7 : 5}
    {#snippet title()}
      <tr class="title"><th colspan={cols}><h2>{c.className}</h2> <span class="meta">{c.ranked.length} rankade · {c.ranked.length >= 2 ? `${c.ladderSize}-stege` : 'för få för en stege'}{mode === 'report' && rule === 'msr' && c.ranked.length >= 2 ? ` · ${q} platser per steg (stegens storlek / 4)` : ''}{c.prequalSlots ? ` · förkval om ${c.prequalSlots} platser` : ''}{c.excluded.length ? ` · ${c.excluded.length} ej med` : ''}</span></th></tr>
    {/snippet}
    <!-- Ryms klassen på en sida hålls den ihop; annars får den börja direkt och delas, med rubriken upprepad. -->
    <section class="cls" class:keep={c.ranked.length + c.excluded.length <= (mode === 'list' ? 34 : 20)}>
      {#if mode === 'list'}
        <table>
          <thead>{@render title()}<tr><th class="n">Rank</th><th class="n">Nr</th><th>Namn</th><th>Klubb</th><th class="chk">Hämtad</th></tr></thead>
          <tbody>
            {#each c.ranked as r (r.id)}
              <tr><td class="n">{r.rank}</td><td class="n big">{r.bib}</td><td>{r.lastName}, {r.firstName}{#if r.prequal} <em>(förkval)</em>{/if}</td><td>{r.club}</td><td class="chk"><span class="box"></span></td></tr>
            {/each}
          </tbody>
        </table>
      {:else}
        {@const p = prequalResult(c)}
        <table>
          <thead>{@render title()}<tr><th class="n">Rank</th><th class="n">Nr</th><th>Namn</th><th>Klubb</th>{#if rule === 'msr'}<th class="n">Åk 1</th><th class="n">Åk 2</th>{/if}<th>Hur rankad</th></tr></thead>
          <tbody>
            {#each c.ranked as r (r.id)}
              <tr class:pq={r.prequal}><td class="n">{r.rank}</td><td class="n">{r.bib}</td><td>{r.lastName}, {r.firstName}{#if r.manual} <em>(för hand)</em>{:else if r.slBib && r.slBib !== r.bib} <em>(SL-nr {r.slBib})</em>{/if}</td><td>{r.club}</td>
                {#if rule === 'msr'}<td class="n">{t(r, r.run1)}</td><td class="n">{t(r, r.run2)}</td>{/if}
                <td>{r.explain}{#if r.prequal && p.anyTime}. Förkval {pq(r.id) !== undefined ? formatSeconds(pq(r.id)!, 2).replace('.', ',') : 'utan tid'}: {p.inIds.has(r.id) ? 'till stegen' : 'ut'}{/if}</td></tr>
            {/each}
          </tbody>
        </table>
        {#if c.excluded.length}
          <h3>{c.className}: ej med i rankingen</h3>
          <table>
            <tbody>
              {#each c.excluded as x (x.entry.id)}
                <tr><td class="n">–</td><td class="n">{x.entry.bib}</td><td>{x.entry.lastName}, {x.entry.firstName}</td><td>{x.entry.club}</td>{#if rule === 'msr'}<td class="n">{t(x.entry, x.entry.run1)}</td><td class="n">{t(x.entry, x.entry.run2)}</td>{/if}<td>{x.reason}</td></tr>
              {/each}
            </tbody>
          </table>
        {/if}
      {/if}
    </section>
  {/each}

  {#if mode === 'report'}
    <section class="rules">
      <h2>Regelverk</h2>
      {#if rule === 'msr'}
        <p>MSR PSL. Underlag är slalomtävlingen (SL). Bara åkare som startat i SL och är anmälda till parallellen rankas; strukna och avanmälda tas bort och alla under flyttas upp. Stegens storlek: 2–4 åkare → 4, 5–8 → 8, 9–16 → 16, 17 eller fler → 32. Med q = stegens storlek / 4:</p>
        <ol>
          <li>De q bästa på åk 1.</li>
          <li>De q bästa på åk 2 bland ej rankade.</li>
          <li>De q bästa på åk 1 bland ej rankade.</li>
          <li>Resterande med tid i åk 2, efter åk 2.</li>
          <li>Övriga lottas efter lägst startnummer i SL. Åkare inlagda för hand utan SL-tid placeras sist.</li>
        </ol>
        <p>Lika tid avgörs av lägst startnummer i SL. Fler än 32 åkare: de 2k sämst rankade (k = antal − 32) kör förkval, och de k snabbaste tar platserna 33−k till 32.
          Tolkning: steg 4 tar alla kvarvarande med tid i åk 2, inte bara q.</p>
      {:else}
        <p>Standard. Åkarna rankas efter startnummer i startlistan, lägst nummer får rank 1. Strukna och avanmälda tas bort.</p>
      {/if}
      <p>Nummerlappar delas ut löpande efter rankingen, med början på lägsta klassen (yngst, damklass före herrklass).</p>
    </section>
  {/if}
</div>

<style>
  @media screen { .print-area { display: none; } }
  @media print {
    /* Bara när rankingutskriften är monterad (CSS:en laddas alltid). */
    :global(body.ranking-print header) { display: none !important; }
    :global(body.ranking-print main > :not(.print-area)) { display: none !important; }
    :global(body.ranking-print main) { padding: 0 !important; max-width: none !important; }
    .print-area { display: block; font-size: 11pt; color: #000; }
  }
  .phead .meta { font-weight: 700; }
  .phead { border-bottom: 2px solid #000; margin-bottom: 10px; padding-bottom: 6px; }
  h1 { font-size: 18pt; }
  h2 { font-size: 14pt; margin: 0; display: inline; }
  .cls { margin-top: 14px; }
  .cls.keep { break-inside: avoid; page-break-inside: avoid; }
  tr.title th { border-bottom: none; padding: 0 0 2px; font-weight: 700; }
  h3 { font-size: 11pt; margin: 8px 0 2px; }
  .meta { margin: 0 0 4px 8px; color: #333; font-weight: 400; font-size: 10pt; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border-bottom: 1px solid #bbb; padding: 3px 6px; text-align: left; vertical-align: top; }
  tr { break-inside: avoid; }
  th { border-bottom: 1.5px solid #000; }
  .n { text-align: right; white-space: nowrap; width: 1%; }
  .big { font-size: 13pt; font-weight: 700; }
  .chk { width: 1%; text-align: center; }
  .box { display: inline-block; width: 14px; height: 14px; border: 1px solid #000; }
  tr.pq td { background: #f2f2f2; }
  .rules { break-before: auto; margin-top: 16px; }
  .rules ol { margin: 4px 0 4px 20px; }
</style>
