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
