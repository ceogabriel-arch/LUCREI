// Mesmo mapeamento do backend (ver apple-iap.ts em lucrei-backend/src/lib) -
// "enterprise" é sob consulta e nunca vendido via IAP, por isso fica de fora.
export const PLAN_KEY_TO_APPLE_SKU: Record<string, string> = {
  start: 'com.lucreiapp.mobile.sub.start',
  start_annual: 'com.lucreiapp.mobile.sub.start_annual',
  pro: 'com.lucreiapp.mobile.sub.pro',
  pro_annual: 'com.lucreiapp.mobile.sub.pro_annual',
  master: 'com.lucreiapp.mobile.sub.master',
  master_annual: 'com.lucreiapp.mobile.sub.master_annual',
};

export const APPLE_SKUS = Object.values(PLAN_KEY_TO_APPLE_SKU);

export const APPLE_SKU_TO_PLAN_KEY: Record<string, string> = Object.fromEntries(
  Object.entries(PLAN_KEY_TO_APPLE_SKU).map(([planKey, sku]) => [sku, planKey])
);

// Duração da oferta introdutória "Grátis" configurada no App Store Connect
// (só no Start mensal, com.lucreiapp.mobile.sub.start). A Apple não tem
// opção de 15 dias - por isso no iOS o teste é de 14 (2 semanas), diferente
// dos 15 do teste próprio do Lucrei no site/Android. Se mudar a duração no
// App Store Connect, mudar aqui também: a App Review reprova quando o texto
// do app não bate com a oferta configurada (guideline 3.1.2(c)).
export const APPLE_FREE_TRIAL_LABEL = '14 dias';

// O que a App Store devolve sobre os planos pro Apple ID logado no aparelho -
// preço já formatado na moeda dele e quais planos ainda dão direito ao teste
// grátis da Apple (a própria Apple decide: uma vez por Apple ID por grupo de
// assinaturas). Só planos com a oferta "Grátis" configurada de verdade no
// App Store Connect entram em freeTrialPlanKeys - nunca promete teste que a
// compra não vai dar.
export type AppleCatalog = {
  prices: Record<string, { display: string; amount: number | null }>;
  freeTrialPlanKeys: string[];
};
