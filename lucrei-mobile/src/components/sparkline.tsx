import { useId, useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';

import { Text } from '@/components/text';
import { formatBRL } from '@/lib/format';
import { useColors } from '@/lib/theme';

type TrendPoint = { date: string; profit: number; ordersCount: number };

type SparklineProps = {
  // Aceita tanto o dado real (com dia/pedidos, habilita a dica ao passar o
  // mouse) quanto uma lista simples de números (usado só decorativamente nas
  // telas de login/cadastro, sem dia nenhum pra mostrar) - sem dois
  // componentes quase iguais pra manter.
  data: number[] | TrendPoint[];
  width?: number;
  height?: number;
};

function buildSmoothPath(points: { x: number; y: number }[]) {
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = (p0.x + p1.x) / 2;
    const midY = (p0.y + p1.y) / 2;
    d += ` Q ${p0.x} ${p0.y} ${midX} ${midY}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

// "2026-10-19" -> "19/10", sem passar por Date (evita o dia mudar por causa
// de fuso horário - a string já vem no dia certo do servidor).
function formatShortDate(isoDate: string) {
  const [, month, day] = isoDate.split('-');
  return `${day}/${month}`;
}

export function Sparkline({ data, width = 296, height = 56 }: SparklineProps) {
  const Colors = useColors();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  // Um id por instância pros degradês do SVG (duas Sparklines na mesma
  // página não podem dividir o mesmo id). Sem ":" - nem todo renderizador
  // de SVG aceita em url(#...).
  const gradientId = useId().replace(/[^a-zA-Z0-9]/g, '');
  if (data.length < 2) return null;

  const isInteractive = typeof data[0] === 'object';
  const values = isInteractive ? (data as TrendPoint[]).map((t) => t.profit) : (data as number[]);

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const padX = 10;
  const padY = 10;
  const stepX = (width - padX * 2) / (values.length - 1);

  const points = values.map((value, i) => ({
    x: padX + i * stepX,
    y: padY + (height - padY * 2) * (1 - (value - min) / range),
  }));

  const last = points[points.length - 1];
  const linePath = buildSmoothPath(points);
  // Mesma curva, fechada até a base do gráfico - área em degradê embaixo da
  // linha. Só desenho: os pontos (e a dica) continuam os mesmos.
  const areaPath = `${linePath} L ${last.x} ${height} L ${points[0].x} ${height} Z`;
  // Com muitos pontos (30 dias) as bolinhas de cada dia viram ruído em cima
  // da linha - ficam menores e mais apagadas.
  const dense = points.length > 14;
  const hovered = hoveredIndex !== null ? points[hoveredIndex] : null;

  // Caixa de ~120px, grudada acima do ponto - perto das bordas horizontais
  // inverte a posição pra não cortar fora da área do gráfico. Quando o
  // ponto está perto do topo (pico do gráfico), não cabe acima sem
  // sobrepor a própria curva - vira embaixo do ponto nesse caso (achado ao
  // vivo: a dica nascia por cima do pico).
  const tooltipWidth = 120;
  const tooltipHeight = 56;
  const tooltipGap = 22;
  const tooltipLeft = hovered ? Math.min(Math.max(hovered.x - tooltipWidth / 2, 0), width - tooltipWidth) : 0;
  const fitsAbove = hovered ? hovered.y - tooltipHeight - tooltipGap >= 0 : true;
  const tooltipTop = hovered ? (fitsAbove ? hovered.y - tooltipHeight - tooltipGap : hovered.y + tooltipGap) : 0;

  return (
    // overflow visible + zIndex quando tem dica aberta - mesmo motivo do
    // StatTile (ver lá): a dica é mais alta que o gráfico em si, e sem
    // "subir" o container inteiro, a fileira seguinte do card (os anéis,
    // desenhada depois, mesmo nível) pinta por cima e escondia a dica
    // (reportado ao vivo no celular, onde o gráfico é bem baixinho).
    <View style={{ width, height, overflow: 'visible', zIndex: hovered ? 20 : 1 }}>
      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id={`${gradientId}area`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={Colors.gold} stopOpacity={0.32} />
            <Stop offset="0.6" stopColor={Colors.gold} stopOpacity={0.08} />
            <Stop offset="1" stopColor={Colors.gold} stopOpacity={0} />
          </LinearGradient>
          {/* userSpaceOnUse: com o padrão (caixa do próprio traço) uma linha
              perfeitamente reta - todo dia com o mesmo lucro - tem caixa de
              altura zero e o degradê simplesmente não pinta. */}
          <LinearGradient id={`${gradientId}line`} gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={width} y2={0}>
            <Stop offset="0" stopColor={Colors.goldDeep} stopOpacity={0.85} />
            <Stop offset="0.6" stopColor={Colors.gold} stopOpacity={1} />
            <Stop offset="1" stopColor={Colors.goldBright} stopOpacity={1} />
          </LinearGradient>
        </Defs>

        {/* Grade sutil: topo, meio e base da área do gráfico. */}
        {[padY, height / 2, height - padY].map((y) => (
          <Line
            key={y}
            x1={padX}
            y1={y}
            x2={width - padX}
            y2={y}
            stroke={Colors.text}
            strokeWidth={1}
            strokeDasharray="2 6"
            opacity={0.1}
          />
        ))}

        <Path d={areaPath} fill={`url(#${gradientId}area)`} stroke="none" />
        <Path
          d={linePath}
          fill="none"
          stroke={`url(#${gradientId}line)`}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {points.slice(0, -1).map((p, i) => (
          <Circle key={i} cx={p.x} cy={p.y} r={dense ? 1.5 : 2.5} fill={Colors.gold} opacity={dense ? 0.35 : 0.55} />
        ))}

        <Circle cx={last.x} cy={last.y} r={10} fill={Colors.gold} opacity={0.18} />
        <Circle cx={last.x} cy={last.y} r={5} fill={Colors.goldBright} stroke={Colors.bg} strokeWidth={2} />

        {hovered && (
          <>
            <Line
              x1={hovered.x}
              y1={padY}
              x2={hovered.x}
              y2={height - padY}
              stroke={Colors.gold}
              strokeWidth={1}
              strokeDasharray="3 3"
              opacity={0.6}
            />
            <Circle cx={hovered.x} cy={hovered.y} r={10} fill={Colors.gold} opacity={0.2} />
            <Circle cx={hovered.x} cy={hovered.y} r={6} fill={Colors.goldBright} stroke={Colors.bg} strokeWidth={2} />
          </>
        )}
      </Svg>

      {isInteractive && (
        <View className="absolute inset-0 flex-row">
          {points.map((_, i) => (
            <Pressable
              key={i}
              style={{ width: stepX, marginLeft: i === 0 ? padX - stepX / 2 : 0 }}
              className="h-full"
              // Só onPress (sem hover) - mesmo motivo do StatTile: num
              // dispositivo híbrido (touchscreen com mouse também
              // disponível) o navegador reporta suporte a hover mesmo
              // tocando na tela, e a versão anterior desligava o toque
              // errado por causa disso.
              onPress={() => setHoveredIndex((v) => (v === i ? null : i))}
            />
          ))}
        </View>
      )}

      {hovered && isInteractive && (
        <View
          pointerEvents="none"
          className="absolute rounded-xl border bg-lucrei-bg px-2.5 py-1.5"
          style={{
            borderColor: `${Colors.gold}59`,
            width: tooltipWidth,
            left: tooltipLeft,
            top: tooltipTop,
            shadowColor: '#000',
            shadowOpacity: 0.35,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 3 },
            elevation: 10,
            zIndex: 40,
          }}>
          <Text className="text-[11px] text-lucrei-textMuted">{formatShortDate((data as TrendPoint[])[hoveredIndex!].date)}</Text>
          <Text className="text-xs font-bold text-lucrei-text">{formatBRL((data as TrendPoint[])[hoveredIndex!].profit)}</Text>
          <Text className="text-[11px] text-lucrei-textMuted">
            {(data as TrendPoint[])[hoveredIndex!].ordersCount} {(data as TrendPoint[])[hoveredIndex!].ordersCount === 1 ? 'pedido' : 'pedidos'}
          </Text>
        </View>
      )}
    </View>
  );
}
