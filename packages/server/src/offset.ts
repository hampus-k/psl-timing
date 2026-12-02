/**
 * Uppskattning av klockans tid relativt serverns klocka.
 *
 * offset = klocktid − Date.now() i µs. TBoxen räknar lokal tid sedan 2001,
 * så offset blir ett stort tal; det gör inget, bara skillnader används. Varje mottagen impuls ger ett prov
 * (stämpel − mottagningstid) = offset − fördröjning. Fördröjningen är aldrig
 * negativ, så största provet i ett glidande fönster är bästa skattningen.
 * Prover äldre än fönstret släpps så att klockdrift följs.
 */
export class OffsetEstimator {
  private samples: { atUs: number; value: number }[] = [];
  constructor(private windowUs = 10 * 60 * 1_000_000) {}

  add(stampUs: number, receivedLocalUs: number): void {
    this.samples.push({ atUs: receivedLocalUs, value: stampUs - receivedLocalUs });
    const cutoff = receivedLocalUs - this.windowUs;
    while (this.samples.length > 1 && this.samples[0]!.atUs < cutoff) this.samples.shift();
  }

  /** null tills första provet kommit. */
  get offsetUs(): number | null {
    if (!this.samples.length) return null;
    let best = -Infinity;
    for (const s of this.samples) if (s.value > best) best = s.value;
    return best;
  }

  clear(): void { this.samples = []; }
}
