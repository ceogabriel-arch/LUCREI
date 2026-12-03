import { Platform } from 'react-native';

// WhatsApp obrigatório só na web e no Android. No iOS não: a Apple recusa app
// que exige telefone pra criar conta (guideline 5.1.1), e lá o pagamento é
// pela própria Apple. O backend aceita conta sem telefone em qualquer caso.
export const PHONE_REQUIRED = Platform.OS !== 'ios';

export const PHONE_PLACEHOLDER = '(11) 98765-4321';
export const PHONE_INVALID_MESSAGE = 'Telefone inválido. Use DDD + número, ex: (11) 98765-4321.';

/**
 * Mesma regra de lucrei-backend/src/lib/phone.ts (mudar um, mudar o outro):
 * devolve só dígitos com DDI ("5511968575255") ou null se não for um telefone
 * brasileiro válido (DDD + 9 dígitos começando com 9, ou 8 dígitos fixo 2-5).
 */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, '').replace(/^0+/, '');

  let national: string;
  if (digits.length === 10 || digits.length === 11) {
    national = digits;
  } else if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    national = digits.slice(2);
  } else {
    return null;
  }

  if (!/^[1-9]{2}/.test(national)) return null;
  const subscriber = national.slice(2);
  if (subscriber.length === 9 && !subscriber.startsWith('9')) return null;
  if (subscriber.length === 8 && !/^[2-5]/.test(subscriber)) return null;

  return `55${national}`;
}

/** Máscara progressiva pro campo enquanto a pessoa digita: "(11) 98765-4321". */
export function maskPhoneInput(text: string): string {
  let digits = text.replace(/\D/g, '');
  // Colou "+55 11 9..." - o DDI não cabe na máscara, tira.
  if (digits.length > 11 && digits.startsWith('55')) digits = digits.slice(2);
  digits = digits.slice(0, 11);

  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  const ddd = digits.slice(0, 2);
  const rest = digits.slice(2);
  // 8 dígitos = fixo (4+4), 9 = celular (5+4).
  const split = rest.length > 8 ? 5 : 4;
  if (rest.length <= split) return `(${ddd}) ${rest}`;
  return `(${ddd}) ${rest.slice(0, split)}-${rest.slice(split)}`;
}

/** Número salvo ("5511968575255") pra exibir: "(11) 96857-5255". */
export function formatPhone(stored: string | null | undefined): string {
  if (!stored) return '';
  return maskPhoneInput(stored);
}
