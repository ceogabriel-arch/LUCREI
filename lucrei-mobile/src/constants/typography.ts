import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from '@expo-google-fonts/manrope';
import { Sora_600SemiBold, Sora_700Bold, Sora_800ExtraBold } from '@expo-google-fonts/sora';

export type FontWeightKey = 400 | 500 | 600 | 700 | 800;

// Texto do app inteiro.
export const BODY_FONT: Record<FontWeightKey, string> = {
  400: 'Manrope_400Regular',
  500: 'Manrope_500Medium',
  600: 'Manrope_600SemiBold',
  700: 'Manrope_700Bold',
  800: 'Manrope_800ExtraBold',
};

// Títulos de tela e números de destaque (classe "font-display") - mais larga
// e geométrica, conversa com o letreiro da logo.
export const DISPLAY_FONT: Record<600 | 700 | 800, string> = {
  600: 'Sora_600SemiBold',
  700: 'Sora_700Bold',
  800: 'Sora_800ExtraBold',
};

// Passado pro useFonts em _layout.tsx - as chaves são os nomes de família
// usados acima.
export const APP_FONTS = {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
  Sora_600SemiBold,
  Sora_700Bold,
  Sora_800ExtraBold,
};
