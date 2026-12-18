// Regra de mercado: os cálculos de preço usam SOMENTE a última tabela de
// preço/estoque de cada produto (empreendimento), e só se ela tiver até
// 90 dias (reference_date). Tabela mais antiga fica fora das médias.
// Mesmo prazo do STALE_DAYS de pocketbase/hooks/market-kpis.pb.js.

import type { DevelopmentSalesTable, SalesUnitItem } from '@/types/market'

export const TABLE_VALIDITY_DAYS = 90

/** Dias entre a reference_date (YYYY-MM-DD) e hoje; null se sem data válida. */
export function tableAgeDays(
  referenceDate: string | undefined,
  now: Date = new Date(),
): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(referenceDate || '')
  if (!m) return null
  const ref = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((today.getTime() - ref.getTime()) / 86_400_000)
}

/** Tabela vale para cálculo se tem data e no máximo 90 dias. */
export function isTableValid(referenceDate: string | undefined, now: Date = new Date()): boolean {
  const days = tableAgeDays(referenceDate, now)
  return days !== null && days <= TABLE_VALIDITY_DAYS
}

/** Última tabela de cada empreendimento (maior reference_date), vencida ou não. */
export function latestTablePerDevelopment(
  tables: DevelopmentSalesTable[],
): Map<string, DevelopmentSalesTable> {
  const map = new Map<string, DevelopmentSalesTable>()
  const sorted = [...tables].sort((a, b) =>
    (b.reference_date || '').localeCompare(a.reference_date || ''),
  )
  for (const t of sorted) {
    if (!map.has(t.development_id)) map.set(t.development_id, t)
  }
  return map
}

/** Última tabela de cada empreendimento, somente as válidas (até 90 dias). */
export function latestValidTablePerDevelopment(
  tables: DevelopmentSalesTable[],
  now: Date = new Date(),
): Map<string, DevelopmentSalesTable> {
  const map = latestTablePerDevelopment(tables)
  for (const [devId, t] of map) {
    if (!isTableValid(t.reference_date, now)) map.delete(devId)
  }
  return map
}

/** Peso da linha na média: quantidade de unidades que ela representa (padrão 1). */
export function unitWeight(u: Pick<SalesUnitItem, 'quantity'>): number {
  const q = Number(u.quantity)
  return Number.isFinite(q) && q > 0 ? q : 1
}
