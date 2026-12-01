import Ionicons from '@expo/vector-icons/Ionicons';
import { createElement, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';

import { Button } from '@/components/button';
import { GlassCard } from '@/components/glass-card';
import { PageHeader } from '@/components/page-header';
import { Reveal } from '@/components/reveal';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { showAlert } from '@/lib/alert';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { resizeLabelPdf } from '@/lib/labels';
import { fullscreenOverlayStyle, webCapWidth } from '@/lib/responsive';
import { useColors } from '@/lib/theme';

type Marketplace = 'shopee' | 'mercado_livre';

const MARKETPLACES: { key: Marketplace; label: string }[] = [
  { key: 'shopee', label: 'Shopee' },
  { key: 'mercado_livre', label: 'Mercado Livre' },
];

export default function EtiquetasScreen() {
  const { state } = useAuth();
  const token = state.status === 'authenticated' ? state.token : null;
  const Colors = useColors();
  // O redimensionamento em si é o mesmo pras duas (detecta a área de
  // conteúdo real do PDF, não assume nada específico de marketplace) - o
  // botão separado é só pra deixar claro que funciona pras duas etiquetas,
  // já que só rastreamos qual está carregando pra mostrar o spinner certo.
  const [resizing, setResizing] = useState<Marketplace | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  function closePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
  }

  async function handleFileSelected(marketplace: Marketplace, file: File) {
    if (!token) return;
    setResizing(marketplace);
    try {
      const blob = await resizeLabelPdf(token, file);
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (err) {
      showAlert('Não foi possível redimensionar', err instanceof ApiError ? err.message : 'Tenta de novo em instantes.');
    } finally {
      setResizing(null);
    }
  }

  // Feito na unha (sem <input> no JSX) pra não puxar tipos de DOM pra dentro
  // da árvore RN - mesmo truque já usado no export de CSV de Relatórios.
  function pickFile(marketplace: Marketplace) {
    if (Platform.OS !== 'web' || resizing !== null || !token) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf';
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) handleFileSelected(marketplace, file);
    };
    input.click();
  }

  return (
    <Screen>
      <View style={webCapWidth()}>
      <Reveal>
        <PageHeader
          title="Etiquetas"
          subtitle="Envie o PDF de etiqueta de envio baixado da Shopee ou do Mercado Livre e a gente devolve pronto no tamanho 100x150mm (padrão 10x15 das etiquetadoras térmicas), mantendo a proporção original pra não distorcer o código de barras."
        />
      </Reveal>

      <Reveal delay={80} className="mt-6">
        <GlassCard className="p-4">
          {/* Zona de envio: borda tracejada de vidro, ícone num círculo
              dourado e as ações embaixo. */}
          <View
            className="items-center rounded-2xl px-5 py-8"
            style={{
              borderWidth: 1.5,
              borderStyle: 'dashed',
              borderColor: `${Colors.text}33`,
              backgroundColor: `${Colors.surfaceAlt}66`,
            }}>
            <View
              className="h-16 w-16 items-center justify-center rounded-full"
              style={{
                backgroundColor: `${Colors.gold}1F`,
                borderWidth: 1,
                borderColor: `${Colors.gold}40`,
              }}>
              <Ionicons name="print-outline" size={28} color={Colors.gold} />
            </View>
            <Text className="mt-4 max-w-[460px] text-center text-sm leading-5 text-lucrei-text">
              Aceita PDFs com várias etiquetas (uma por página) — cada página sai redimensionada pra 100x150mm.
            </Text>

            {Platform.OS === 'web' ? (
              <View className="mt-5 w-full max-w-[520px] flex-row gap-2.5">
                {MARKETPLACES.map((marketplace) => (
                  // O botão que está gerando não fica "disabled" (só os
                  // outros apagam, como antes) - o próprio pickFile já ignora
                  // o clique enquanto resizing !== null.
                  <Button
                    key={marketplace.key}
                    label={resizing === marketplace.key ? 'Gerando...' : `Dimensionar ${marketplace.label}`}
                    onPress={() => pickFile(marketplace.key)}
                    disabled={(resizing !== null && resizing !== marketplace.key) || !token}
                    variant="outline"
                    icon="cloud-upload-outline"
                    className="flex-1">
                    {resizing === marketplace.key ? (
                      <>
                        <ActivityIndicator size="small" color={Colors.gold} />
                        <Text className="text-sm font-bold text-lucrei-gold" numberOfLines={1}>
                          Gerando...
                        </Text>
                      </>
                    ) : undefined}
                  </Button>
                ))}
              </View>
            ) : (
              <Text className="mt-4 text-center text-sm leading-5 text-lucrei-textMuted">
                Por enquanto essa função está disponível só na versão web (app.lucreiapp.com pelo navegador).
              </Text>
            )}
          </View>
        </GlassCard>
      </Reveal>
      </View>

      {previewUrl && Platform.OS === 'web' ? (
        <View style={[fullscreenOverlayStyle, { backgroundColor: '#000' }]}>
          <View
            className="flex-row items-center justify-between border-b bg-lucrei-bg px-5 py-3.5"
            style={{ borderColor: `${Colors.text}1F` }}>
            <View className="flex-row items-center gap-3">
              <View
                className="h-9 w-9 items-center justify-center rounded-full"
                style={{ backgroundColor: `${Colors.success}24` }}>
                <Ionicons name="checkmark" size={18} color={Colors.success} />
              </View>
              <Text className="font-display text-lg font-bold text-lucrei-text">Etiqueta gerada</Text>
            </View>
            <Pressable
              onPress={closePreview}
              hitSlop={8}
              className="h-9 w-9 items-center justify-center rounded-full border"
              style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
              <Ionicons name="close" size={18} color={Colors.text} />
            </Pressable>
          </View>
          {/* <iframe> não existe como componente RN - o visualizador nativo de
              PDF do navegador (com botão de imprimir) só aparece embutindo a
              URL assim, direto no DOM. */}
          {createElement('iframe', { src: previewUrl, style: { flex: 1, border: 'none' } })}
        </View>
      ) : null}
    </Screen>
  );
}
