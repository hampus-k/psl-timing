import { describe, expect, it } from 'vitest';
import { emitAllLit, emitFrame, emitOff, emitOn, emitRows, emitText, parseAddresses, parseEmit, templateFrame } from '../src/emit.js';

const hex = (b: number[]) => b.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');

describe('EMIT-protokollet (avlyssnat från SSF Timing)', () => {
  it('"Display På" och "Display Av" byte för byte', () => {
    expect(hex(emitOn(6))).toBe('FF 06 A2 D2 00 D3 00 D4 70 20 D2 00 D3 12 D4 70 20 CC FF');
    expect(hex(emitOff(6))).toBe('FF 06 A2 D2 00 D3 00 D4 70 20 D2 4A D3 00 D4 70 20 20 20 20 20 D2 00 D3 12 D4 70 20 9F FF');
  });
  it('klockan till adress 06 och 07 byte för byte', () => {
    const seg = (t: string) => [{ x: 0, y: 0, font: 0x6b, text: t }];
    expect(hex(emitFrame(6, seg('   22:06:16')))).toBe('FF 06 A2 D2 00 D3 00 D4 6B 20 20 20 32 32 3A 30 36 3A 31 36 91 FF');
    expect(hex(emitFrame(7, seg('   22:06:16')))).toBe('FF 07 A2 D2 00 D3 00 D4 6B 20 20 20 32 32 3A 30 36 3A 31 36 92 FF');
    expect(hex(emitFrame(6, seg('   22:06:20')))).toBe('FF 06 A2 D2 00 D3 00 D4 6B 20 20 20 32 32 3A 30 36 3A 32 30 8C FF');
  });
  it('displaymotionering byte för byte', () => {
    expect(hex(emitAllLit(6))).toBe('FF 06 A2 D2 00 D3 00 D4 63 94 18 FF');
  });
  it('två rader med namn på x 00 och tid på x 4A, som SSF Timings resultat', () => {
    const b = emitRows(6, [{ left: ' TESTSSON', right: '0:01' }, { left: '1 PROVARE', right: '0:08.61' }]);
    expect(hex(b)).toBe(hex([0xff, 0x06, 0xa2,
      0xd2, 0x00, 0xd3, 0x00, 0xd4, 0x70, ...emitText(' TESTSSON'), 0xd2, 0x4a, 0xd3, 0x00, 0xd4, 0x70, ...emitText('0:01'),
      0xd2, 0x00, 0xd3, 0x12, 0xd4, 0x70, ...emitText('1 PROVARE'), 0xd2, 0x4a, 0xd3, 0x12, 0xd4, 0x70, ...emitText('0:08.61'),
      b[b.length - 2]!, 0xff]));
    expect(parseEmit(b)[0]!.checksumOk).toBe(true);
  });
  it('en tom rad blir ett mellanslag, som SSF Timing', () => {
    expect(hex(emitRows(6, [{ left: '', right: '' }, { left: '', right: '' }]))).toBe(hex(emitOn(6)));
  });
  it('ÅÄÖ som svensk ISO 646', () => {
    expect(String.fromCharCode(...emitText('SÖDER KÄRR ÅSA åäö'))).toBe('S\\DER K[RR ]SA }{|');
  });
  it('läser tillbaka ramar för kopian av skylten', () => {
    const f = parseEmit([...emitRows(6, [{ left: '1 ÖSTLUND', right: 'VANN' }, { left: '2 ÅBERG', right: '+0,148' }]), ...emitAllLit(7)]);
    expect(f).toHaveLength(2);
    expect(f[0]!.segments.map(s => [s.x, s.y, s.text])).toEqual([[0, 0, '1 ÖSTLUND'], [0x4a, 0, 'VANN'], [0, 0x12, '2 ÅBERG'], [0x4a, 0x12, '+0,148']]);
    expect(f[1]).toMatchObject({ address: 7, checksumOk: true, segments: [{ font: 0x63, text: '█' }] });
  });
  it('undviker summan FF', () => {
    for (let c = 0x20; c < 0x7f; c++) {
      const b = emitFrame(6, [{ x: 0, y: 0, font: 0x6b, text: `A${String.fromCharCode(c)}  ` }]);
      expect(b.slice(1, -1)).not.toContain(0xff);
    }
  });
  it('adresser i hex', () => {
    expect(parseAddresses('06, 07')).toEqual([6, 7]);
    expect(parseAddresses('')).toEqual([6]);
  });
});

describe('Egen mall', () => {
  it('ersätter raderna och styrtecknen, Latin-1 för ÅÄÖ', () => {
    expect(templateFrame('\\x02{1}\\r{2}\\x03', ['AB Å', 'C'])).toEqual([2, 65, 66, 32, 0xc5, 13, 67, 3]);
  });
  it('ASCII-läge byter ÅÄÖ och tankstreck', () => {
    expect(String.fromCharCode(...templateFrame('{1}|{2}\\n', ['RÖD 45 – BLÅ 52', 'ö'], true))).toBe('ROD 45 - BLA 52|o\n');
  });
});
