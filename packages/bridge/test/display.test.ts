import { describe, expect, it } from 'vitest';
import { renderFrame } from '../src/display.js';

describe('Skylt: ramning från mall', () => {
  it('ersätter raderna och styrtecknen, Latin-1 för ÅÄÖ', () => {
    const b = renderFrame('\\x02{1}\\r{2}\\x03', ['AB Å', 'C']);
    expect([...b]).toEqual([2, 65, 66, 32, 0xc5, 13, 67, 3]);
  });
  it('ASCII-läge byter ÅÄÖ och tankstreck', () => {
    expect(Buffer.from(renderFrame('{1}|{2}\\n', ['RÖD 45 – BLÅ 52', 'ö'], true)).toString('latin1')).toBe('ROD 45 - BLA 52|o\n');
  });
});

import { describeBytes } from '../src/sniff.js';
describe('Avlyssning', () => {
  it('visar styrtecken och hex', () => {
    expect(describeBytes(Uint8Array.from([2, 72, 0xc5, 13, 3]))).toEqual({ hex: '02 48 C5 0D 03', text: '<STX>HÅ<CR><ETX>' });
  });
});

import { emitFrame, emitLines, emitOff, emitOn, parseAddresses, renderDisplay } from '../src/display.js';
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex').toUpperCase().match(/../g)!.join(' ');
describe('EMIT-protokollet (avlyssnat från SSF Timing)', () => {
  it('"Display På" byte för byte', () => {
    expect(hex(emitOn(6))).toBe('FF 06 A2 D2 00 D3 00 D4 70 20 D2 00 D3 12 D4 70 20 CC FF');
  });
  it('"Display Av" byte för byte', () => {
    expect(hex(emitOff(6))).toBe('FF 06 A2 D2 00 D3 00 D4 70 20 D2 4A D3 00 D4 70 20 20 20 20 20 D2 00 D3 12 D4 70 20 9F FF');
  });
  it('klockan till adress 06 och 07 byte för byte', () => {
    const seg = (t: string) => [{ x: 0, y: 0, font: 0x6b, text: t }];
    expect(hex(emitFrame(6, seg('   22:06:16')))).toBe('FF 06 A2 D2 00 D3 00 D4 6B 20 20 20 32 32 3A 30 36 3A 31 36 91 FF');
    expect(hex(emitFrame(7, seg('   22:06:16')))).toBe('FF 07 A2 D2 00 D3 00 D4 6B 20 20 20 32 32 3A 30 36 3A 31 36 92 FF');
    expect(hex(emitFrame(6, seg('   22:06:20')))).toBe('FF 06 A2 D2 00 D3 00 D4 6B 20 20 20 32 32 3A 30 36 3A 32 30 8C FF');
    expect(hex(emitFrame(7, seg('   22:06:39')))).toBe('FF 07 A2 D2 00 D3 00 D4 6B 20 20 20 32 32 3A 30 36 3A 33 39 97 FF');
  });
  it('två rader, ÅÄÖ blir AAO, ingen FF inne i ramen', () => {
    const b = emitLines(6, ['RÖD 45', 'BLÅ 52']);
    expect(Buffer.from(b).toString('latin1')).toContain('ROD 45');
    expect(hex(b)).toContain('D2 00 D3 12 D4 6B');
    expect([...b.slice(1, -1)]).not.toContain(0xff);
    const sum = [...b.slice(1, -2)].reduce((a, c) => (a + c) & 0xff, 0);
    expect(b[b.length - 2]).toBe(sum);
  });
  it('undviker summan FF', () => {
    // Leta upp en text vars summa blir FF och kontrollera att ramen ändå är ren.
    for (let c = 0x20; c < 0x7f; c++) {
      const b = emitFrame(6, [{ x: 0, y: 0, font: 0x6b, text: `A${String.fromCharCode(c)}  ` }]);
      expect([...b.slice(1, -1)]).not.toContain(0xff);
    }
  });
  it('skickar till alla adresser', () => {
    expect(parseAddresses('06, 07')).toEqual([6, 7]);
    const b = renderDisplay({ protocol: 'emit', template: '', ascii: false, addresses: [6, 7] }, ['A', 'B']);
    expect([...b].filter((x, i, a) => x === 0xff && a[i + 1] !== undefined && (a[i + 1] === 6 || a[i + 1] === 7)).length).toBe(2);
  });
});

import { emitAllLit } from '../src/display.js';
describe('EMIT displaymotionering', () => {
  it('alla lysdioder tända byte för byte', () => {
    expect(hex(emitAllLit(6))).toBe('FF 06 A2 D2 00 D3 00 D4 63 94 18 FF');
    expect(hex(emitFrame(6, [{ x: 0, y: 0, font: 0x63, text: ' ' }]))).toBe('FF 06 A2 D2 00 D3 00 D4 63 20 A4 FF');
  });
});
