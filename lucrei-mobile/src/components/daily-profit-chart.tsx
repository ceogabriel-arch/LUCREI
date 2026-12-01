import { useId, useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Defs, Line, LinearGradient, Rect, Stop } from 'react-native-svg';

import { Text } from '@/components/text';
import { formatBRL } from '@/lib/format';
import { useColors } from '@/lib/theme';

type DayPoint = { date: string; profit: number };

// "2026-10-19" -> "19/10" direto da string, igual sparkline.tsx - new
// Date("YYYY-MM-DD") é interpretado como meia-noite UTC, que no fuso do
// Brasil (UTC-3) cai no dia ANTERIOR, então o rótulo mostrava 18/10.
function formatShortDate(isoDate: string) {
  const [, month, day] = isoDate.split('-');
  return `${day}/${month}`;
}

export function DailyProfitChart({ data, height = 140 }: { data: DayPoint[]; height?: number }) {
  const Colors = useColors();
  const [selected, setSelected] = useState(data.length > 0 ? data[data.length - 1] : null);
  // Um id por instância pros degradês do SVG, sem ":" (ver sparkline.tsx).
  const gradientId = useId().replace(/[^a-zA-Z0-9]/g, '');

  if (data.length === 0) {
    return <Text className="text-sm text-lucrei-textMuted">Sem pedidos nesse período pra montar o gráfico.</Text>;
  }

  const maxAbs = Math.max(...data.map((d) => Math.abs(d.profit)), 1);
  const padX = 4;
  const gap = 3;
  const width = 296;
  const barWidth = Math.max((width - padX * 2 - gap * (data.length - 1)) / data.length, 3);
  const zeroY = height / 2;
  const scale = (height / 2 - 8) / maxAbs;

  return (
    <View>
      <View className="flex-row items-baseline justify-between">
        <Text className="text-[11px] font-semibold uppercase tracking-widest text-lucrei-textMuted">
          {selected ? formatShortDate(selected.date) : ''}
        </Text>
        <Text
          className="text-base font-bold"
          style={{ color: selected && selected.profit < 0 ? Colors.danger : Colors.success }}>
          {selected ? formatBRL(selected.profit) : ''}
        </Text>
      </View>

      <View style={{ width, height, marginTop: 8 }}>
        <Svg width={width} height={height}>
          <Defs>
            {/* Lucro: mais forte na ponta de cima, some em direção ao zero. */}
            <LinearGradient id={`${gradientId}up`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={Colors.success} stopOpacity={1} />
              <Stop offset="1" stopColor={Colors.success} stopOpacity={0.35} />
            </LinearGradient>
            {/* Prejuízo: espelhado, mais forte na ponta de baixo. */}
            <LinearGradient id={`${gradientId}down`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={Colors.danger} stopOpacity={0.35} />
              <Stop offset="1" stopColor={Colors.danger} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          {/* Grade sutil nos limites de cima e de baixo + linha do zero. */}
          {[8, height - 8].map((y) => (
            <Line
              key={y}
              x1={0}
              y1={y}
              x2={width}
              y2={y}
              stroke={Colors.text}
              strokeWidth={1}
              strokeDasharray="2 6"
              opacity={0.1}
            />
          ))}
          <Line x1={0} y1={zeroY} x2={width} y2={zeroY} stroke={Colors.text} strokeWidth={1} opacity={0.18} />
          {data.map((d, i) => {
            const barHeight = Math.max(Math.abs(d.profit) * scale, 2);
            const x = padX + i * (barWidth + gap);
            const y = d.profit >= 0 ? zeroY - barHeight : zeroY;
            const isSelected = selected?.date === d.date;
            return (
              <Rect
                key={d.date}
                x={x}
                y={y}
                width={barWidth}
                height={barHeight}
                rx={Math.min(4, barWidth / 2, barHeight / 2)}
                fill={`url(#${gradientId}${d.profit >= 0 ? 'up' : 'down'})`}
                opacity={isSelected ? 1 : 0.5}
              />
            );
          })}
        </Svg>

        {data.map((d, i) => (
          <Pressable
            key={d.date}
            onPress={() => setSelected(d)}
            style={{ position: 'absolute', left: padX + i * (barWidth + gap), top: 0, width: barWidth, height }}
          />
        ))}
      </View>
    </View>
  );
}
