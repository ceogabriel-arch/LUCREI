// Telefone brasileiro (celular ou fixo) normalizado pra só dígitos com DDI:
// "55" + DDD (2) + número (9 dígitos celular começando com 9, ou 8 dígitos
// fixo começando com 2-5) = 13 ou 12 dígitos. Mesma regra espelhada no app
// em lucrei-mobile/src/lib/phone.ts - mudar um, mudar o outro.

export const PHONE_INVALID_MESSAGE = 'WhatsApp inválido. Use DDD + número, ex: (11) 98765-4321.';

/**
 * Normaliza qualquer formato digitado ("(11) 96857-5255", "11968575255",
 * "+55 11 96857-5255", "011 96857-5255") pra "5511968575255". Devolve null
 * quando não é um telefone brasileiro válido.
 */
export function normalizeBrazilianPhone(input: string): string | null {
  let digits = input.replace(/\D/g, '');
  // Prefixo de operadora/tronco ("0" ou "0xx") não faz parte do número.
  digits = digits.replace(/^0+/, '');

  let national: string;
  if (digits.length === 10 || digits.length === 11) {
    national = digits;
  } else if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    national = digits.slice(2);
  } else {
    return null;
  }

  // DDD: dois dígitos de 1 a 9 (não existe DDD com 0).
  if (!/^[1-9]{2}/.test(national)) return null;

  const subscriber = national.slice(2);
  if (subscriber.length === 9 && !subscriber.startsWith('9')) return null;
  if (subscriber.length === 8 && !/^[2-5]/.test(subscriber)) return null;

  return `55${national}`;
}
