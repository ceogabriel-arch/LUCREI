import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { BackHandler, Platform, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { useAuth } from '@/lib/auth';
import { maskPhoneInput, normalizePhone, PHONE_INVALID_MESSAGE, PHONE_PLACEHOLDER, PHONE_REQUIRED } from '@/lib/phone';
import { fullscreenOverlayStyle, useModalPresentation } from '@/lib/responsive';
import { useColors } from '@/lib/theme';

// Contas novas sem WhatsApp (login Google/Apple na web/Android, que não passa
// pelo formulário de cadastro) - pede o número uma vez, logo depois de
// entrar. Não fecha sem um número válido, mas sempre deixa sair da conta.
// Nunca no iOS (ver PHONE_REQUIRED em lib/phone.ts).
//
// Só pra conta criada depois que o WhatsApp virou obrigatório (decisão do
// Filipe, 01/12/2026): clientes que já existiam não são cobrados - podem
// informar o número quando quiserem em Configurações.
const PHONE_REQUIRED_SINCE = new Date('2026-12-01T23:30:00Z').getTime();

export function PhoneRequiredGate() {
  const { state } = useAuth();
  if (!PHONE_REQUIRED || state.status !== 'authenticated' || state.user.phone) return null;
  if (new Date(state.user.createdAt).getTime() < PHONE_REQUIRED_SINCE) return null;
  return <PhoneRequiredDialog />;
}

function PhoneRequiredDialog() {
  const { updatePhone, logout } = useAuth();
  const Colors = useColors();
  const modal = useModalPresentation(true);
  const [phone, setPhone] = useState('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalized = normalizePhone(phone);

  // Mesmo motivo do SettingsModal em configuracoes.tsx: overlay na própria
  // árvore em vez de <Modal> nativo, pro teclado do Android empurrar o
  // conteúdo. O "voltar" do Android não pode fechar o diálogo por baixo dele.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, []);

  async function handleSave() {
    setTouched(true);
    if (!normalized) return;
    setError(null);
    setSaving(true);
    const result = await updatePhone(normalized);
    setSaving(false);
    // Deu certo: user.phone preenchido e o PhoneRequiredGate some sozinho.
    if (!result.ok) setError(result.message);
  }

  const fieldError = touched && !normalized ? (phone.length > 0 ? PHONE_INVALID_MESSAGE : 'Informe seu WhatsApp.') : null;

  return (
    <View style={fullscreenOverlayStyle} className={`${modal.overlayClassName} ${modal.overlayBgClassName}`}>
      <KeyboardAvoidingView
        behavior="padding"
        style={{ ...modal.panelWidthStyle, height: '100%', justifyContent: 'center', paddingHorizontal: 16 }}>
        <SafeAreaView
          edges={['bottom']}
          style={{ maxHeight: '85%', ...modal.panelWidthStyle }}
          className={`${modal.panelClassName} bg-lucrei-bg`}>
          <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="p-6" keyboardShouldPersistTaps="handled">
            <View
              className="h-12 w-12 items-center justify-center rounded-full"
              style={{ backgroundColor: `${Colors.gold}1F` }}>
              <Ionicons name="logo-whatsapp" size={22} color={Colors.gold} />
            </View>
            <Text className="mt-4 font-display text-xl font-bold text-lucrei-text">Informe seu WhatsApp</Text>
            <Text className="mb-5 mt-1.5 text-sm leading-5 text-lucrei-textMuted">
              Usamos esse número só para avisos de pagamento e da sua conta.
            </Text>

            <TextField
              label="WhatsApp"
              placeholder={PHONE_PLACEHOLDER}
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              value={phone}
              onChangeText={(text) => setPhone(maskPhoneInput(text))}
              onBlur={() => setTouched(true)}
              onSubmitEditing={handleSave}
            />
            {fieldError || error ? (
              <Text className="-mt-2 mb-4 text-xs text-lucrei-danger">{fieldError ?? error}</Text>
            ) : null}

            <Button label="Salvar" variant="primary" size="lg" onPress={handleSave} disabled={saving} loading={saving} />
            <Button label="Sair da conta" variant="ghost" size="md" className="mt-2" onPress={logout} disabled={saving} />
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </View>
  );
}
