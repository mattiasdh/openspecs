import { describe, expect, it } from 'vitest';
import { joinThousands, numberParts, readNumber } from '../src/number.ts';

describe('readNumber', () => {
  it.each<[string, string, string, string]>([
    ['1000', '', '1000', ''], ['1.000', '', '1000', ''], ['1 000', '', '1000', ''], ['1.000.000', '', '1000000', ''], ['2,5', '', '2', '5'],
    ['2.5', '', '2', '5'], ['0.035', '', '0', '035'], ['1.000,50', '', '1000', '50'], [' -1,125 ', '-', '1', '125'], ['1.125', '', '1125', ''],
    ['1234.567', '', '1234', '567'], ['1.234.567', '', '1234567', ''], ['1 234.567', '', '1234', '567'], ['00.035', '', '00', '035'], ['05.000', '', '05', '000'], ['100 000 000', '', '100000000', ''],
  ])('reads %j', (text, sign, whole, decimals) => expect(readNumber(text)).toEqual({ sign, whole, decimals }));
  it.each(['', 'a', '1.2.3', '02.01.2027', '1,000.5', '1,5.000', '1.000 000', '1234.567.890', '0.035.000', '1.5.000', '00 035', '0 000', '2,5 000 000', '10 20', 'EI1 120', '5.', '.5', '12 m'])('%j is no number', (text) => {
    expect(readNumber(text)).toBeNull();
  });
});

describe('what it is made of', () => {
  it('joins the blanks that part thousands', () => {
    expect(joinThousands('0 035 · 00 035 · 0 100 000 · EI1 120 000 · 1234 567 000')).toBe('0 035 · 00 035 · 0 100000 · EI1 120000 · 1234 567000');
    expect(joinThousands('1\u00a0000\u202f000,5 mm · EI1 120 · 2,5 000 · 1&nbsp;000')).toBe('1000000,5 mm · EI1 120 · 2,5 000 · 1000');
  });
  it('parts a token at its decimal signs', () => {
    expect([numberParts('1.000,5'), numberParts('0.035'), numberParts('02.01.2027')]).toEqual([['1000', '5'], ['0', '035'], ['02', '01', '2027']]);
  });
});
