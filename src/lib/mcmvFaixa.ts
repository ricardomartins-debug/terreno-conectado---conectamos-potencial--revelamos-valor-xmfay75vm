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
// - Voto CCFGTS 28/2026 (aprovado em 17/12/2026): tetos novos das Faixas 1/2
//   por recorte (A–D) e grupo regional (1–4), a partir de MCMV_VOTO_28_2026.vigencia.
//   Enquanto a Tabela de Municípios importada for anterior à vigência, o teto da
//   Faixa 2 passa a ser o MAIOR entre o da matriz nova e o atual do município
//   (o Voto só sobe tetos; municípios com teto especial, ex. R$ 264 mil, não caem).
//   Quando for importada uma Tabela com período ≥ vigência, ela vale sozinha.

export interface McmvLimits {
  mcmv_faixa2_limit: number
  mcmv_faixa3_limit: number
  mcmv_faixa4_limit: number
  /** Recorte A–D (CO_RECORTE) */
  mcmv_recorte?: string
  /** Grupo regional 1–4 (CO_GRUPO_REGIONAL) */
  mcmv_grupo?: number
  /** Período da Tabela importada, AAAAMMDD (CO_PERIODO) */
  mcmv_periodo?: string
}

export type McmvFaixa = 'Faixa 2' | 'Faixa 3' | 'Faixa 4' | 'Acima do MCMV'

export interface McmvClassification {
  faixa: McmvFaixa
  /** Teto da faixa encontrada (0 quando acima do MCMV) */
  teto: number
  /** Preço usado na classificação (preço médio) */
  precoMedio: number
  /** Teto da Faixa 2 veio da matriz do Voto 28/2026 */
  porVoto28?: boolean
  /** Enquadramento que passa a valer na vigência do Voto 28/2026, se mudar */
  mudancaPrevista?: { faixa: McmvFaixa; teto: number; vigencia: string }
}

/**
 * Voto CCFGTS nº 28/2026 — tetos das Faixas 1 e 2 (R$) por recorte × grupo
 * regional (grupo 1: mais de 750 mil hab.; 2: 300–750 mil; 3: 100–300 mil;
 * 4: menos de 100 mil). D1 não existe.
 * A CONFIRMAR: data exata de início — o Voto fala em vigência em 2027;
 * 01/01/2027 até a publicação oficial.
 */
export const MCMV_VOTO_28_2026 = {
  vigencia: '2027-01-01',
  tetosFaixa2: {
    A: [290000, 280000, 260000, 245000],
    B: [280000, 270000, 255000, 240000],
    C: [275000, 265000, 250000, 235000],
    D: [0, 245000, 240000, 225000],
  } as Record<string, number[]>,
}

function isoToPeriodo(iso: string): string {
  return iso.replace(/-/g, '')
}

function todayIso(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

/** Teto da Faixa 2 pela matriz do Voto 28/2026; 0 se o município não tem recorte/grupo. */
export function voto28Faixa2Teto(limits: McmvLimits): number {
  const row = MCMV_VOTO_28_2026.tetosFaixa2[(limits.mcmv_recorte || '').toUpperCase()]
  const grupo = Number(limits.mcmv_grupo) || 0
  if (!row || grupo < 1 || grupo > 4) return 0
  return row[grupo - 1] || 0
}

/**
 * Tetos que valem na data informada (padrão: hoje). Aplica o Voto 28/2026 a
 * partir da vigência, salvo se a Tabela importada já for desse período.
 */
export function effectiveMcmvLimits(
  limits: McmvLimits,
  date: Date = new Date(),
): McmvLimits & { porVoto28: boolean } {
  const vigente = todayIso(date) >= MCMV_VOTO_28_2026.vigencia
  const tabelaJaAtualizada =
    !!limits.mcmv_periodo && limits.mcmv_periodo >= isoToPeriodo(MCMV_VOTO_28_2026.vigencia)
  const novo = voto28Faixa2Teto(limits)
  if (vigente && !tabelaJaAtualizada && novo > limits.mcmv_faixa2_limit) {
    return { ...limits, mcmv_faixa2_limit: novo, porVoto28: true }
  }
  return { ...limits, porVoto28: false }
}

function classifyWith(precoMedio: number, limits: McmvLimits): McmvClassification | null {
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

/**
 * Classifica o preço médio nas faixas do MCMV do município, com os tetos que
 * valem na data (padrão: hoje). Antes da vigência do Voto 28/2026, informa em
 * mudancaPrevista se o enquadramento muda quando ele entrar em vigor.
 * Retorna null quando não há preço médio ou o município não tem tetos importados.
 */
export function classifyMcmvFaixa(
  precoMedio: number,
  limits: McmvLimits | null | undefined,
  date: Date = new Date(),
): McmvClassification | null {
  if (!limits || !(precoMedio > 0)) return null
  const eff = effectiveMcmvLimits(limits, date)
  const atual = classifyWith(precoMedio, eff)
  if (!atual) return null
  atual.porVoto28 = eff.porVoto28 && atual.faixa === 'Faixa 2'

  if (todayIso(date) < MCMV_VOTO_28_2026.vigencia) {
    const [y, m, d] = MCMV_VOTO_28_2026.vigencia.split('-').map(Number)
    const futuro = classifyWith(precoMedio, effectiveMcmvLimits(limits, new Date(y, m - 1, d)))
    if (futuro && (futuro.faixa !== atual.faixa || futuro.teto !== atual.teto)) {
      atual.mudancaPrevista = {
        faixa: futuro.faixa,
        teto: futuro.teto,
        vigencia: MCMV_VOTO_28_2026.vigencia,
      }
    }
  }
  return atual
}
