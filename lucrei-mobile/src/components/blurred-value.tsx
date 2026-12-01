import { View } from 'react-native';

// Placeholder sólido no lugar de um valor financeiro escondido (pagamento em
// atraso, limite de vendas estourado) - reaproveitado em toda tela que
// mostra faturamento/lucro, em vez de cada uma reimplementar o próprio.
export function BlurredValue({ width, height = 14 }: { width: number; height?: number }) {
  // Canto proporcional à altura (pílula nas linhas de texto, cantos suaves
  // nos blocos grandes que substituem gráfico/anel).
  const borderRadius = Math.min(height / 2, 10);
  return <View style={{ width, height, borderRadius, opacity: 0.28 }} className="bg-lucrei-textMuted" />;
}
