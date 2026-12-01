// Helpers puros do campo de custo (tela Produtos). O vendedor digita do
// jeito que está acostumado - "12,50", "12.50", "R$ 12,50" ou "1.234,56" -
// e tudo vira o mesmo número que já ia pra API antes (costPrice: number).

// Remove o que não é dígito/vírgula/ponto enquanto digita (ex: "R$" colado
// junto, espaço, sinal de menos) - custo negativo nunca foi aceito.
export function sanitizeCostTyping(text: string) {
  return text.replace(/[^\d.,]/g, '');
}

// null = vazio ou inválido. Com vírgula, a vírgula é o decimal e o ponto é
// separador de milhar ("1.234,56"). Sem vírgula, o ponto é o decimal
// ("12.50"), igual sempre foi (Number("12.50")).
export function parseCostInput(raw: string): number | null {
  let s = raw.replace(/R\$/gi, '').replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

// Valor salvo mostrado no campo, no formato brasileiro ("12,50").
export function formatCostInput(value: number | null) {
  return value != null ? value.toFixed(2).replace('.', ',') : '';
}
