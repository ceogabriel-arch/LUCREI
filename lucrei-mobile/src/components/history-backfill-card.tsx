import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { GlassCard } from '@/components/glass-card';
import { Text } from '@/components/text';
import { ApiError, getSyncHistoryStatus, startSyncHistory } from '@/lib/api';
import { showAlert } from '@/lib/alert';
import { marketplaceLabel, type Marketplace } from '@/lib/marketplace';
import { useColors } from '@/lib/theme';

// Backfill existe de verdade no backend pra Shopee (último ano, em janelas de
// 15 dias), Mercado Livre e TikTok Shop (histórico inteiro, sem janela). Na
// iFood ele é um no-op - a API dela só expõe pedidos recentes - então o card
// não aparece pra loja iFood (mostrar o botão só gerava um "0 pedidos"
// confuso).
export function supportsHistoryBackfill(provider: Marketplace): boolean {
  return provider === 'shopee' || provider === 'mercado_livre' || provider === 'tiktok_shop';
}

// Botão + acompanhamento de progresso do backfill de histórico (varre até 1
// ano pra trás, em blocos de 15 dias - limite da própria API da Shopee).
// Extraído do card de Relatórios pra poder aparecer também na Início
// (reportado ao vivo: a pessoa não achava esse botão, achando que os
// pedidos antigos simplesmente não apareciam no Lucrei).
export function HistoryBackfillCard({
  token,
  shopId,
  provider,
  onSynced,
  prominent = false,
}: {
  token: string;
  shopId: string;
  provider: Marketplace;
  // Chamado quando o backfill termina com sucesso, pra tela dona recarregar
  // os próprios dados (ex: o resumo do período em Relatórios).
  onSynced?: () => void;
  // Versão maior/chamativa pra Início - Relatórios continua com o link
  // discreto de sempre, já dentro de um card de relatório mais denso.
  prominent?: boolean;
}) {
  const Colors = useColors();
  const [backfilling, setBackfilling] = useState(false);
  const [backfillSynced, setBackfillSynced] = useState(0);
  const [backfillProgress, setBackfillProgress] = useState({ done: 0, total: 0 });
  const label = marketplaceLabel(provider);
  // Só a Shopee limita a busca ao último ano (limite da própria API dela) -
  // ML/TikTok Shop varrem o histórico inteiro do vendedor.
  const rangeLabel = provider === 'shopee' ? 'do último ano' : 'do histórico';

  const pollBackfillUntilDone = useCallback(async () => {
    setBackfilling(true);
    // O backfill roda solto no servidor por minutos - uma queda de internet
    // passageira no meio do polling (comum em rede de celular/wifi instável)
    // não pode derrubar o acompanhamento inteiro, já que o trabalho continua
    // rodando do outro lado independente da conexão do navegador. Só desiste
    // depois de várias falhas seguidas (~1min sem conseguir nem consultar).
    const MAX_CONSECUTIVE_FAILURES = 15;
    let consecutiveFailures = 0;
    try {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        await new Promise((r) => setTimeout(r, 4000));
        let status;
        try {
          status = await getSyncHistoryStatus(token, shopId);
        } catch (err) {
          consecutiveFailures++;
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            showAlert(
              'Não foi possível acompanhar a sincronização',
              err instanceof ApiError ? err.message : 'Verifique sua internet e tente de novo.'
            );
            break;
          }
          continue;
        }
        consecutiveFailures = 0;
        setBackfillSynced(status.ordersSynced);
        setBackfillProgress({ done: status.windowsDone, total: status.windowsTotal });
        if (status.status === 'done') {
          const base =
            status.ordersSynced === 0
              ? `Nenhum pedido novo encontrado ${rangeLabel}.`
              : `${status.ordersSynced} pedido(s) ${rangeLabel} foram trazidos pro Lucrei.`;
          showAlert('Histórico sincronizado', status.error ? `${base}\n\n${status.error}` : base);
          onSynced?.();
          break;
        }
        if (status.status === 'error') {
          showAlert('Não foi possível sincronizar o histórico', status.error ?? 'Tenta de novo em instantes.');
          break;
        }
      }
    } finally {
      setBackfilling(false);
    }
  }, [token, shopId, onSynced, rangeLabel]);

  // Se a tela recarregar (ou a pessoa voltar pra essa tela) no meio de um
  // backfill que já estava rodando, volta a acompanhar em vez de deixar o
  // botão parado sem refletir o que já está acontecendo no servidor.
  useEffect(() => {
    getSyncHistoryStatus(token, shopId)
      .then((status) => {
        if (status.status === 'running') {
          setBackfillSynced(status.ordersSynced);
          setBackfillProgress({ done: status.windowsDone, total: status.windowsTotal });
          pollBackfillUntilDone();
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopId]);

  async function handleBackfill() {
    // Trava o botão JÁ AQUI, antes do await - senão sobra uma janela (a
    // duração da própria chamada de rede) em que o clique ainda não voltou
    // e o botão continua parecendo destravado, dando pra clicar de novo.
    setBackfilling(true);
    let status;
    try {
      status = await startSyncHistory(token, shopId);
    } catch (err) {
      setBackfilling(false);
      showAlert('Não foi possível sincronizar o histórico', err instanceof ApiError ? err.message : 'Tenta de novo em instantes.');
      return;
    }
    setBackfillSynced(status.ordersSynced);
    setBackfillProgress({ done: status.windowsDone, total: status.windowsTotal });
    pollBackfillUntilDone();
  }

  if (backfilling) {
    const progress = (
      <>
        <View className="flex-row items-center justify-between gap-3">
          <Text className={prominent ? 'flex-1 text-sm font-semibold text-lucrei-text' : 'flex-1 text-xs text-lucrei-textMuted'}>
            Buscando histórico {provider === 'shopee' ? 'na' : 'no'} {label}...
          </Text>
          <Text className="text-xs font-bold text-lucrei-gold">
            {backfillProgress.total > 0 ? `${Math.round((backfillProgress.done / backfillProgress.total) * 100)}%` : ''}
          </Text>
        </View>
        <View className="mt-2 h-2 overflow-hidden rounded-full" style={{ backgroundColor: `${Colors.text}14` }}>
          <LinearGradient
            colors={[Colors.goldDeep, Colors.gold, Colors.goldBright]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{
              width: `${backfillProgress.total > 0 ? (backfillProgress.done / backfillProgress.total) * 100 : 0}%`,
              height: '100%',
              borderRadius: 999,
            }}
          />
        </View>
        <Text className="mt-2 text-xs font-medium text-lucrei-textMuted">
          {backfillSynced} {backfillSynced === 1 ? 'pedido encontrado' : 'pedidos encontrados'} até agora
        </Text>
        <Text className="mt-2 text-xs leading-4 text-lucrei-textMuted">
          Pode levar bastante tempo em lojas com muitas vendas — pode sair dessa tela e voltar depois, o progresso
          continua no servidor.
        </Text>
      </>
    );
    return prominent ? (
      <GlassCard className="p-4" borderRadius={16} style={{ borderColor: `${Colors.gold}59` }}>
        {progress}
      </GlassCard>
    ) : (
      <View className="mt-2 px-1 py-2">{progress}</View>
    );
  }

  if (prominent) {
    return (
      <GlassCard
        onPress={handleBackfill}
        className="flex-row items-center gap-3 p-4"
        borderRadius={16}
        style={{ borderColor: `${Colors.gold}59` }}>
        <View
          className="h-10 w-10 items-center justify-center rounded-full border"
          style={{ backgroundColor: `${Colors.gold}1F`, borderColor: `${Colors.gold}40` }}>
          <Ionicons name="time-outline" size={19} color={Colors.gold} />
        </View>
        <View className="flex-1">
          <Text className="text-sm font-bold text-lucrei-text">Puxar pedidos antigos {provider === 'shopee' ? 'da' : 'do'} {label}</Text>
          <Text className="mt-0.5 text-xs leading-4 text-lucrei-textMuted">
            Conectar a loja só traz pedido novo daqui pra frente. Toque aqui pra buscar{' '}
            {provider === 'shopee' ? 'o último ano de vendas' : 'seu histórico de vendas'} de uma vez.
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={Colors.textMuted} />
      </GlassCard>
    );
  }

  return (
    <View className="mt-2">
      <Pressable
        onPress={handleBackfill}
        className="min-h-[44px] flex-row items-center justify-center gap-2 rounded-2xl border px-4 py-3"
        style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
        <Ionicons name="time-outline" size={16} color={Colors.textMuted} />
        <Text className="text-xs font-semibold text-lucrei-textMuted">Sincronizar histórico completo{provider === 'shopee' ? ' (último ano)' : ''}</Text>
      </Pressable>
      <Text className="mt-1.5 text-center text-xs leading-4 text-lucrei-textMuted">
        Busca pedido por pedido {provider === 'shopee' ? 'na' : 'no'} {label} - em lojas com muitas vendas pode demorar vários minutos.
      </Text>
    </View>
  );
}
