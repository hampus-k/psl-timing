<script lang="ts">
  import { parseEmit } from '@psl/core';
  import type { Connection } from '../lib/conn.svelte';
  /** small: liten kopia i tidtagningen, utan bytes och texter under. */
  let { conn, small = false }: { conn: Connection; small?: boolean } = $props();

  /*
   * Kopia av skylten, ritad ur exakt de bytes som skickas till den.
   * EMIT: varje textstycke ritas på sin x/y-position (bildpunkter på skylten).
   * Skyltens storlek och teckenbredd är uppskattade: 128 × 32 punkter,
   * teckensnitt 70 ca 6 punkter brett (SSF:s kopia rymmer 21 tecken, och tiden på x 4A följer
   * 11 tecken), 6B ca 5,3 (24 tecken på raden).
   */
  const W = 128, H = 32;
  const charW: Record<number, number> = { 0x70: 6, 0x6b: 128 / 24 };
  const frames = $derived(conn.display?.protocol === 'emit' ? parseEmit(conn.display.bytes) : []);
  const addresses = $derived([...new Set(frames.map(f => f.address))]);
  const hex = $derived((conn.display?.bytes ?? []).map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' '));
  const pad = (a: number) => a.toString(16).toUpperCase().padStart(2, '0');
</script>

{#if conn.display}
  {#if conn.display.protocol === 'emit'}
    {#each small ? addresses.slice(0, 1) : addresses as a}
      {@const f = frames.filter(x => x.address === a).at(-1)!}
      <svg class="board" class:small viewBox="0 0 {W} {H}" role="img" aria-label="Skylten visar (adress {pad(a)}): {f.segments.map(g => g.text).join(' ')}">
        <rect width={W} height={H} fill="#000" />
        {#each f.segments as g}
          {#if g.font === 0x63 && g.raw?.includes(0x94)}
            <rect width={W} height={H} fill="#ffe000" />
          {:else if g.font === 0x6b}
            <!-- Klockan: stora siffror över hela skyltens höjd (som på riktiga skylten, Hampus foto 2026-12-09). -->
            <text x={g.x} y={H - 2} font-size={H * 1.25} textLength={g.text.length * 8.7} lengthAdjust="spacingAndGlyphs" xml:space="preserve">{g.text}</text>
          {:else}
            {@const cw = charW[g.font] ?? 6}
            <text x={g.x} y={g.y + 12} font-size={cw / 0.6} xml:space="preserve">{g.text}</text>
          {/if}
        {/each}
      </svg>
      {#if addresses.length > 1}<div class="muted small">Adress {pad(a)}</div>{/if}
      {#if !f.checksumOk}<div class="note small">Fel kontrollsumma i ramen.</div>{/if}
    {/each}
  {:else}
    <div class="emit" aria-label="Skylten visar">
      <div>{conn.display.lines[0]}</div>
      <div>{conn.display.lines[1]}</div>
    </div>
  {/if}
  {#if conn.display.motionUntilMs}<div class="muted small">Motionering pågår</div>
  {:else if conn.display.test}<div class="muted small">Testtext i 15 s</div>{/if}
  {#if !small}<details class="small"><summary class="muted">Bytes till skylten</summary><code>{hex}</code></details>{/if}
{/if}

<style>
  .board { display: block; width: 100%; max-width: 512px; border-radius: 4px; }
  .board.small { max-width: 240px; }
  .board text { fill: #ffe000; font-family: 'Consolas', 'DejaVu Sans Mono', ui-monospace, monospace; font-weight: 700; white-space: pre; }
  .emit { background: #111; color: #ffb000; font-family: ui-monospace, 'Consolas', monospace; font-size: 15px; letter-spacing: 1px;
    padding: 8px 10px; border-radius: 6px; white-space: pre; width: max-content; max-width: 100%; overflow: hidden; }
  .emit div { margin: 0; line-height: 1.35; min-height: 0; }
  .small { font-size: 12px; }
  code { font-size: 11px; word-break: break-all; }
</style>
