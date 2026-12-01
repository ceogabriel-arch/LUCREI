import Ionicons from '@expo/vector-icons/Ionicons';
import { View } from 'react-native';

import { Text } from '@/components/text';
import { useColors } from '@/lib/theme';

type DeltaBadgeProps = {
  label: string;
  direction: 'up' | 'down';
  /** Whether an increase is favorable for this metric (false for cost-like metrics). */
  positiveIsGood?: boolean;
};

export function DeltaBadge({ label, direction, positiveIsGood = true }: DeltaBadgeProps) {
  const Colors = useColors();
  const isGood = (direction === 'up') === positiveIsGood;
  const color = isGood ? Colors.success : Colors.danger;
  const backgroundColor = `${color}1F`;

  return (
    <View
      className="mt-3 flex-row items-center self-start gap-1 rounded-full border px-2.5 py-1"
      style={{ backgroundColor, borderColor: `${color}40` }}>
      <Ionicons name={direction === 'down' ? 'arrow-down' : 'arrow-up'} size={12} color={color} />
      <Text className="text-xs font-semibold" style={{ color }}>
        {label}
      </Text>
    </View>
  );
}
