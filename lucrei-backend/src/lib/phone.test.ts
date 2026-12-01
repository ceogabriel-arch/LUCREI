import { describe, expect, it } from 'vitest';

import { normalizeBrazilianPhone } from './phone';

describe('normalizeBrazilianPhone', () => {
  it.each([
    ['(11) 96857-5255', '5511968575255'],
    ['11968575255', '5511968575255'],
    ['+55 11 96857-5255', '5511968575255'],
    ['5511968575255', '5511968575255'],
    ['011 96857-5255', '5511968575255'],
    ['  (21) 3333-4444 ', '552133334444'],
    ['552133334444', '552133334444'],
    // DDD 55 (RS) sem DDI não pode ser confundido com o DDI.
    ['(55) 99999-8888', '5555999998888'],
  ])('normaliza %s', (input, expected) => {
    expect(normalizeBrazilianPhone(input)).toBe(expected);
  });

  it.each([
    [''],
    ['abc'],
    ['96857-5255'], // sem DDD
    ['(11) 86857-5255'], // celular de 9 dígitos sem começar com 9
    ['(11) 9685-7525'], // fixo começando com 9
    ['(01) 96857-5255'], // DDD inválido
    ['(10) 96857-5255'], // DDD inválido
    ['+1 415 555 2671'], // outro país
    ['5411968575255'], // 13 dígitos sem DDI 55
    ['55119685752551'], // dígitos demais
  ])('rejeita %s', (input) => {
    expect(normalizeBrazilianPhone(input)).toBeNull();
  });
});
