/**
 * Rounding of numeric literals on their lexical form, so that large or
 * precise values keep every digit (a JavaScript number keeps about 16).
 */

export interface DecimalParts {
  negative: boolean;
  /** Integer digits, without leading zeros ("0" for none). */
  int: string;
  /** Fraction digits as written (may end in zeros). */
  frac: string;
}

/**
 * Read a decimal or double lexical form ("12.5", "-.5", "1.5E-9") into its
 * digits. Returns null for anything else (NaN, INF, text).
 */
export function parseDecimal(lexical: string): DecimalParts | null {
  const m = /^\s*([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?\s*$/.exec(lexical);
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) return null;
  const exp = m[4] ? parseInt(m[4], 10) : 0;
  if (Math.abs(exp) > 400) return null;
  const intPart = m[2] || '';
  let digits = intPart + (m[3] || '');
  let point = intPart.length + exp;
  if (point < 0) {
    digits = '0'.repeat(-point) + digits;
    point = 0;
  }
  if (point > digits.length) {
    digits = digits + '0'.repeat(point - digits.length);
  }
  return {
    negative: m[1] === '-',
    int: digits.slice(0, point).replace(/^0+/, '') || '0',
    frac: digits.slice(point),
  };
}

/**
 * Round to `places` fraction digits, half away from zero, as text.
 * `exact` tells whether no non-zero digit was dropped.
 */
export function toFixedDecimal(parts: DecimalParts, places: number): { text: string; exact: boolean } {
  let int = parts.int;
  let frac = parts.frac;
  const dropped = frac.slice(places);
  frac = frac.padEnd(places, '0').slice(0, places);
  const exact = !/[1-9]/.test(dropped);
  if (dropped !== '' && dropped[0] >= '5') {
    const all = (int + frac).split('').map(Number);
    let i = all.length - 1;
    while (i >= 0) {
      if (all[i] === 9) {
        all[i] = 0;
        i -= 1;
      } else {
        all[i] += 1;
        break;
      }
    }
    let joined = all.join('');
    if (i < 0) joined = '1' + joined;
    int = joined.slice(0, joined.length - places) || '0';
    frac = joined.slice(joined.length - places);
  }
  const isZero = !/[1-9]/.test(int + frac);
  const sign = parts.negative && !isZero ? '-' : '';
  return { text: sign + int + (places > 0 ? '.' + frac : ''), exact };
}
