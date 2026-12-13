// Enquadramento MCMV de um empreendimento.
//
// Regras de negócio:
// - A base é SEMPRE o PREÇO MÉDIO de tabela da versão vigente — nunca o valor
//   "a partir de" (menor unidade), que puxa o enquadramento para baixo.
// - Os tetos vêm SEMPRE da Tabela de Municípios oficial importada
//   (coleção municipalities), por município + UF:
//     mcmv_faixa2_limit → VLR_LIMITE_HAB_POPULAR_ATE_5000 (Faixas 1 e 2)
//     mcmv_faixa3_limit → VLR_LIMITE_HAB_POPULAR_ACIMA_5000_ATÉ_9600 (Faixa 3)
//     mcmv_faixa4_limit → VR_LIMITE_OP_ESPECIAIS_CLASSE_MEDIA (Faixa 4)
// - Preço igual ao teto ainda está dentro da faixa (limite "até").
// - Pelo preço não dá para separar Faixa 1 de Faixa 2 (mesmo teto); o rótulo
//   usado é "Faixa 2", como nas planilhas de mercado.

export interface McmvLimits {
  mcmv_faixa2_limit: number
  mcmv_faixa3_limit: number
  mcmv_faixa4_limit: number
}

export type McmvFaixa = 'Faixa 2' | 'Faixa 3' | 'Faixa 4' | 'Acima do MCMV'

export interface McmvClassification {
  faixa: McmvFaixa
  /** Teto da faixa encontrada (0 quando acima do MCMV) */
  teto: number
  /** Preço usado na classificação (preço médio) */
  precoMedio: number
}

/**
 * Classifica o preço médio nas faixas do MCMV do município.
 * Retorna null quando não há preço médio ou o município não tem tetos importados.
 */
export function classifyMcmvFaixa(
  precoMedio: number,
  limits: McmvLimits | null | undefined,
): McmvClassification | null {
  if (!limits || !(precoMedio > 0)) return null
  const tiers: [McmvFaixa, number][] = [
    ['Faixa 2', limits.mcmv_faixa2_limit],
    ['Faixa 3', limits.mcmv_faixa3_limit],
    ['Faixa 4', limits.mcmv_faixa4_limit],
  ]
  if (!tiers.some(([, teto]) => teto > 0)) return null
  for (const [faixa, teto] of tiers) {
    if (teto > 0 && precoMedio <= teto) return { faixa, teto, precoMedio }
  }
  return { faixa: 'Acima do MCMV', teto: 0, precoMedio }
}
