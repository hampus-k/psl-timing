import { describe, expect, it } from 'vitest';
import { describeBytes } from '../src/sniff.js';

describe('Avlyssning', () => {
  it('visar styrtecken och hex', () => {
    expect(describeBytes(Uint8Array.from([2, 72, 0xc5, 13, 3]))).toEqual({ hex: '02 48 C5 0D 03', text: '<STX>HÅ<CR><ETX>' });
  });
});
