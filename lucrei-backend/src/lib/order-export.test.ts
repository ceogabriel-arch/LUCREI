import { describe, expect, it } from 'vitest';

import { csvField } from './order-export';

describe('csvField', () => {
  it('leaves plain text untouched', () => {
    expect(csvField('Camiseta azul')).toBe('Camiseta azul');
    expect(csvField('250101ABC')).toBe('250101ABC');
  });

  it('quotes fields with the delimiter, quotes or line breaks', () => {
    expect(csvField('a;b')).toBe('"a;b"');
    expect(csvField('diz "oi"')).toBe('"diz ""oi"""');
  });

  it('neutralizes values Excel would run as a formula', () => {
    expect(csvField('=HYPERLINK("http://x","clique")')).toBe('"\'=HYPERLINK(""http://x"",""clique"")"');
    expect(csvField('+1+1')).toBe("'+1+1");
    expect(csvField('-2+3')).toBe("'-2+3");
    expect(csvField('@SUM(A1)')).toBe("'@SUM(A1)");
  });
});
