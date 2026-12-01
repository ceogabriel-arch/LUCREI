import { Redirect } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';

import { useConnectionLanding } from '@/lib/use-connection-landing';

export default function MercadoLivreConnectedRoute() {
  // Fluxo novo (flow=finalize): finaliza a conexão aqui quando ninguém mais
  // vai fazer isso - ver lib/use-connection-landing.ts.
  const handledHere = useConnectionLanding('Mercado Livre');

  useEffect(() => {
    // Quando esta aba mesma finaliza, não devolve a URL pra outra janela -
    // senão a aba original também tentaria finalizar o mesmo código.
    if (Platform.OS === 'web' && !handledHere) {
      WebBrowser.maybeCompleteAuthSession();
    }
  }, [handledHere]);

  if (Platform.OS === 'web' && !handledHere) return null;
  return <Redirect href="/" />;
}
