import { createContext, forwardRef, useContext } from 'react';
import {
  StyleSheet,
  Text as RNText,
  TextInput as RNTextInput,
  type TextInputProps,
  type TextProps,
  type TextStyle,
} from 'react-native';

import { BODY_FONT, DISPLAY_FONT, type FontWeightKey } from '@/constants/typography';

// Text/TextInput do app inteiro - trocam a fonte do sistema pelas fontes da
// marca (Manrope pro texto, Sora pra títulos/números de destaque com a classe
// "font-display"). Importar SEMPRE daqui, nunca direto de 'react-native'.
//
// Fonte customizada no React Native é um arquivo por peso: fontWeight sozinho
// não escolhe o arquivo certo no Android (ele "engorda" a Regular
// artificialmente, fica borrado). Por isso o peso pedido (classe font-bold,
// font-semibold... ou style.fontWeight) é traduzido aqui pra família do peso
// certo, e o fontWeight vai como 'normal' pra ninguém engrossar em dobro.

const WEIGHT_BY_CLASS: Record<string, FontWeightKey> = {
  thin: 400,
  extralight: 400,
  light: 400,
  normal: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
  black: 800,
};

const WEIGHT_CLASS_RE = /(?:^|\s)font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)(?=\s|$)/g;
const DISPLAY_CLASS_RE = /(?:^|\s)font-display(?=\s|$)/;

function weightFromStyle(fontWeight: TextStyle['fontWeight']): FontWeightKey | null {
  if (fontWeight === undefined || fontWeight === null) return null;
  if (fontWeight === 'normal') return 400;
  if (fontWeight === 'bold') return 700;
  const n = Number(fontWeight);
  if (!Number.isFinite(n)) return null;
  if (n <= 400) return 400;
  if (n <= 500) return 500;
  if (n <= 600) return 600;
  if (n <= 700) return 700;
  return 800;
}

function weightFromClassName(className: string | undefined): FontWeightKey | null {
  if (!className) return null;
  let last: string | null = null;
  for (const match of className.matchAll(WEIGHT_CLASS_RE)) last = match[1];
  return last ? WEIGHT_BY_CLASS[last] : null;
}

function familyFor(weight: FontWeightKey, display: boolean) {
  if (!display) return BODY_FONT[weight];
  // A Sora só é carregada a partir do SemiBold - título mais leve que isso
  // não existe no app, e carregar menos arquivos deixa a abertura mais rápida.
  return DISPLAY_FONT[weight === 400 || weight === 500 ? 600 : weight];
}

type FontContextValue = { weight: FontWeightKey; display: boolean };

// Um <Text> dentro de outro herda a fonte do de fora (igual sempre foi no
// RN) - sem isso, um trecho sem peso próprio dentro de um título em negrito
// voltaria pro Regular.
const FontContext = createContext<FontContextValue | null>(null);

export const Text = forwardRef<RNText, TextProps>(function Text({ style, className, ...rest }, ref) {
  const parent = useContext(FontContext);
  const flat = StyleSheet.flatten(style) as TextStyle | undefined;

  // Fonte escolhida à mão (ex: monoespaçada) - não mexe em nada.
  if (flat?.fontFamily) {
    return <RNText ref={ref} className={className} style={style} {...rest} />;
  }

  const ownWeight = weightFromStyle(flat?.fontWeight) ?? weightFromClassName(className);
  const ownDisplay = DISPLAY_CLASS_RE.test(className ?? '');

  // Aninhado e sem nada próprio: deixa herdar do <Text> de fora.
  if (parent && ownWeight === null && !ownDisplay) {
    return <RNText ref={ref} className={className} style={style} {...rest} />;
  }

  const weight = ownWeight ?? parent?.weight ?? 400;
  const display = ownDisplay || (parent?.display ?? false);
  const fontStyle: TextStyle = { fontFamily: familyFor(weight, display), fontWeight: 'normal' };

  return (
    <FontContext.Provider value={{ weight, display }}>
      <RNText ref={ref} className={className} style={[style, fontStyle]} {...rest} />
    </FontContext.Provider>
  );
});

export const TextInput = forwardRef<RNTextInput, TextInputProps>(function TextInput(
  { style, className, ...rest },
  ref
) {
  const flat = StyleSheet.flatten(style) as TextStyle | undefined;
  if (flat?.fontFamily) {
    return <RNTextInput ref={ref} className={className} style={style} {...rest} />;
  }
  const weight = weightFromStyle(flat?.fontWeight) ?? weightFromClassName(className) ?? 400;
  const fontStyle: TextStyle = { fontFamily: familyFor(weight, false), fontWeight: 'normal' };
  return <RNTextInput ref={ref} className={className} style={[style, fontStyle]} {...rest} />;
});

// Mesmo nome também como tipo, pra `useRef<TextInput>(null)` continuar
// funcionando igual ao import do react-native.
export type Text = RNText;
export type TextInput = RNTextInput;
