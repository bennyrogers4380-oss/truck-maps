// TEST FIXTURE values only (synthetic tag strings).
import { describe, expect, it } from 'vitest';
import { parseLimit } from './parse';

describe('parseLimit', () => {
  it.each([
    ['4.2', 4.2], ['4.2 m', 4.2], ['4.2m', 4.2], ['4,2', 4.2], ['4,2 m', 4.2], ['420 cm', 4.2], ['4200 mm', 4.2],
    ["13'6\"", 4.1148], ["13' 6\"", 4.1148], ["13'", 3.9624], ['13 ft 6 in', 4.1148], [' 4.5 ', 4.5],
  ])('length %j = %f m', (raw, want) => expect(parseLimit('maxheight', raw)).toBeCloseTo(want, 3));

  it.each(['default', 'none', 'signed', 'unknown', 'below_default', 'inf', '', '  ', 'abc', '4,,2', '0', '-3',
    "13'14\"", '4.2 km', '4.2 m;3.9 m', '5,000', 'NaN'])('length %j = null (UNKNOWN)', raw => {
    expect(parseLimit('maxheight', raw)).toBeNull();
    expect(parseLimit('maxwidth', raw)).toBeNull();
  });

  it.each([
    ['5', 5], ['5 t', 5], ['5t', 5], ['5 tonnes', 5], ['42.5', 42.5], ['5000 kg', 5], ['5,5 t', 5.5],
    ['10 st', 9.0718], ['11023 lbs', 5.0],
  ])('mass %j = %f t', (raw, want) => expect(parseLimit('maxweight', raw)).toBeCloseTo(want, 2));

  it.each(['inf', 'none', 'default', 'signed', 'unknown', '5 tons', '5,000 kg', '0', 'x', ''])(
    'mass %j = null (UNKNOWN)', raw => {
      expect(parseLimit('maxweight', raw)).toBeNull();
      expect(parseLimit('maxaxleload', raw)).toBeNull();
    });

  it('closure and network never parse to a number', () => {
    expect(parseLimit('closure', '5')).toBeNull();
    expect(parseLimit('network', '5')).toBeNull();
  });

  it('non-string input is UNKNOWN', () => {
    expect(parseLimit('maxheight', undefined as unknown as string)).toBeNull();
  });
});
