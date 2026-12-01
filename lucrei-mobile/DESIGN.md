# Lucrei — guia visual

Identidade: **preto + dourado**, premium e direto ao ponto, com cara de fintech. O dourado é a cor do lucro e da ação principal; todo o resto é neutro. O app tem tema escuro (principal, é a marca) e claro — os dois têm que funcionar.

## Princípios

1. **Um destaque por tela.** O número mais importante (lucro) e a ação principal são os únicos elementos "acesos" (dourado cheio). O resto fica em vidro e texto neutro.
2. **Profundidade por camadas:** luz ambiente atrás (`Screen` já coloca) → cards de vidro (`GlassCard`) → conteúdo. Nada de bloco chapado `bg-lucrei-surface` solto em cima do fundo quando um `GlassCard` serve.
3. **Hierarquia tipográfica clara:** título de tela e número de destaque em `font-display`; rótulos pequenos em caixa alta com `tracking-widest`; valores em dinheiro sempre com peso (`font-bold`/`font-semibold`).
4. **Ritmo:** espaçamento generoso entre seções (`mt-6`/`mt-8`), interno de card `p-4`/`p-5`, raio 24 para cards grandes e 16 para pequenos. Alvos de toque com pelo menos 44px.
5. **Movimento discreto:** entrada em cascata com `Reveal`, feedback de toque do `Button`. Nada piscando ou em loop.

## Peças (use estas, não reinvente)

| Peça | Arquivo | Uso |
|---|---|---|
| `Text`, `TextInput` | `@/components/text` | **Sempre** daqui, nunca de `react-native`. Aplicam as fontes da marca (Manrope; Sora com a classe `font-display`). Peso por classe (`font-medium`, `font-semibold`, `font-bold`, `font-extrabold`) ou `style.fontWeight`. |
| `Screen` | `@/components/screen` | Raiz de toda tela; já traz a luz ambiente. |
| `PageHeader`, `SectionTitle` | `@/components/page-header` | Título da tela (com `subtitle`, `eyebrow`, `right`, `onBack`) e título de seção. |
| `GlassCard` | `@/components/glass-card` | Superfície de card. `tone="gold"` para **o** destaque da tela. `borderRadius={16}` para cards pequenos. |
| `Button` | `@/components/button` | Todo botão de ação. Variantes: `primary` (dourado cheio, uma por tela/modal), `secondary`, `outline`, `ghost`, `danger`. Tamanhos `sm`/`md`/`lg`. Props `loading`, `disabled`, `icon`, `iconRight`, `fullWidth`. |
| `Reveal` | `@/components/reveal` | Entrada suave de um bloco; `delay` crescente para cascata. |
| `StatTile` | `@/components/stat-tile` | Métrica pequena com variação. |
| `AmbientBackground` | `@/components/ambient-background` | Luz dourada de fundo (só fora de `Screen`, ex: login). |

## Cores

Use as classes `lucrei-*` (`bg-lucrei-bg`, `text-lucrei-text`, `text-lucrei-textMuted`, `text-lucrei-gold`, `border-lucrei-border`, `text-lucrei-success`, `text-lucrei-danger`, `text-lucrei-onGold`) ou `useColors()`/`useAppTheme()` para valores em `style`. Para transparência em `style`, sufixo hex no token: `` `${Colors.gold}26` ``.

- Degradê dourado: `[Colors.goldBright, Colors.gold, Colors.goldDeep]`.
- Borda de vidro: `` `${Colors.text}1F` ``. Preenchimento sutil: `` `${Colors.surfaceAlt}99` ``.
- Verde = bom/lucro subindo, vermelho = ruim/prejuízo. Nunca use dourado para status.
- **Não** escreva cor fixa (`#fff`, `#000`, `white`) em algo que precisa funcionar nos dois temas — só onde o fundo é fixo (ex: tinta sobre dourado = `onGold`; painel de marca do login, sempre escuro).

## Padrões

- **Rótulo + valor:** rótulo `text-xs text-lucrei-textMuted` (ou caixa alta `tracking-widest` para rótulo de seção); valor logo abaixo, maior e com peso.
- **Chip/seletor segmentado** (período, filtro): trilho `rounded-2xl` com borda de vidro e fundo `surfaceAlt` translúcido; item ativo com fundo dourado e tinta `onGold` em `font-bold`; inativos em `textMuted`.
- **Linha de lista** (pedido, produto): dentro de um `GlassCard`, com divisória `` `${Colors.text}14` `` entre linhas, ícone/miniatura à esquerda num quadrado arredondado, valor alinhado à direita em `font-bold`.
- **Estado vazio:** ícone grande dentro de um círculo com `` `${Colors.gold}1F` ``, título em `font-display`, uma frase explicando, e um `Button`.
- **Campo de formulário:** rótulo `text-xs font-semibold uppercase tracking-wider text-lucrei-textMuted`, input `rounded-2xl` com borda de vidro e fundo `surfaceAlt` translúcido.
- **Modal:** mantém `useModalPresentation()`; painel `bg-lucrei-bg` com cabeçalho (título `font-display`, botão fechar num círculo) e ação principal em `Button`.

## Regras de segurança ao mexer no visual

Este código tem muitos ajustes feitos a partir de bugs reportados por usuários reais — os comentários explicam cada um.

- **Só o visual.** Não mude lógica, chamadas de API, estados, condições, navegação nem **nenhum texto mostrado ao usuário**. Em especial, os textos de `planos.tsx` e do FAQ no iOS foram aprovados para a revisão da Apple: não altere uma palavra.
- **Preserve os comentários existentes** e o comportamento que eles protegem (`overflow`/`zIndex` das dicas, `fullscreenOverlayStyle`, `webCapWidth()`, modais sem `<Modal>` nativo, `KeyboardAvoidingView`, larguras fixas de itens em rolagem horizontal, etc.). Se um ajuste visual conflitar com um comentário, o comentário vence.
- **Não troque a estrutura de rolagem** (qual `ScrollView`/`FlatList` rola, `contentContainerStyle`), nem props de desempenho de listas.
- `className` não funciona em `Animated.View` — use `style`, ou envolva numa `View`.
- `Reveal` cria contexto de empilhamento: não envolva blocos cujos filhos precisam sobrepor irmãos de fora (ex: `StatTile` com dica).
- Sem dependências novas.
- Antes de terminar: `npx tsc --noEmit` sem erros, e `npx eslint <seus arquivos>` sem erros novos.
