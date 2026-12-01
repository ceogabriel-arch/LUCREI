import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { showAlert } from '@/lib/alert';
import { useAuth } from '@/lib/auth';
import {
  CONNECTION_ERROR_MESSAGES,
  finalizeMarketplaceConnection,
  isAuthSessionInFlight,
} from '@/lib/marketplace-connection';
import { useSelectedShop } from '@/lib/selected-shop';

// Rotas de volta "/shopee-connected", "/mercadolivre-connected" e
// "/tiktokshop-connected" no fluxo novo (flow=finalize, ver
// lib/marketplace-connection.ts). Normalmente quem finaliza a conexão é o
// próprio connectXxxStore, com o resultado do openAuthSessionAsync - a rota só
// precisa fazer isso quando NINGUÉM está esperando esse resultado:
// - web sem window.opener: o marketplace abriu a volta numa aba cheia (popup
//   bloqueado, navegador de celular, ou a página do marketplace cortou o
//   vínculo com a janela que abriu) - antes a loja já era vinculada no
//   callback e a pessoa só via uma página em branco; agora sem isso a
//   conexão ficaria pendente pra sempre;
// - nativo sem sessão de autenticação aberta: o app foi fechado pelo sistema
//   enquanto a pessoa autorizava, e o deep link reabriu direto nesta rota.
// Devolve true quando esta rota assumiu a finalização.
export function useConnectionLanding(marketplaceLabel: string): boolean {
  const { state } = useAuth();
  const { refresh } = useSelectedShop();
  const params = useLocalSearchParams<{ status?: string; code?: string }>();
  const code = params.status === 'pending' && typeof params.code === 'string' && params.code ? params.code : null;

  const [handledHere] = useState(() => {
    if (!code) return false;
    if (Platform.OS === 'web') return typeof window !== 'undefined' && !window.opener;
    return !isAuthSessionInFlight();
  });

  const token = state.status === 'authenticated' ? state.token : null;

  useEffect(() => {
    if (!handledHere || !code || !token) return;
    finalizeMarketplaceConnection(token, code).then(async (result) => {
      if (result.status === 'success') {
        showAlert('Loja conectada!', `Sua loja ${marketplaceLabel} foi conectada com sucesso.`);
        await refresh().catch(() => {});
        return;
      }
      const connectionError = result.reason ? CONNECTION_ERROR_MESSAGES[result.reason] : undefined;
      if (connectionError) {
        showAlert(connectionError.title, connectionError.message);
      } else if (result.reason === 'shop_taken') {
        showAlert(
          'Loja já conectada em outra conta',
          `Essa loja ${marketplaceLabel} já está conectada em outra conta Lucrei. Peça para desconectá-la lá (em Configurações) antes de conectar aqui.`
        );
      } else {
        showAlert('Não foi possível conectar', 'Tente novamente em instantes.');
      }
    });
    // Só uma vez por chegada nesta rota - o código é de uso único.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handledHere, code, token]);

  return handledHere;
}
