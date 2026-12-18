import pb from '@/lib/pocketbase/client'
import type {
  Development,
  DevelopmentSalesTable,
  CategoryRegionAnalysis,
  MetricSummary,
  SalesUnitItem,
} from '@/types/market'
import {
  isTableValid,
  latestTablePerDevelopment,
  tableAgeDays,
  unitWeight,
} from '@/lib/salesTableValidity'

// ==========================================
// Funções Estatísticas Puras (Média, Mediana, Mín, Máx)
// Regra: nunca misturar categorias nem inventar dados
// ==========================================

export function calculateMedian(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 !== 0) {
    return sorted[mid]
  }
  return (sorted[mid - 1] + sorted[mid]) / 2
}

/** Mediana ponderada: valor onde o peso acumulado atinge metade do total. */
export function calculateWeightedMedian(items: Array<{ value: number; weight: number }>): number {
  const list = items.filter((i) => i.weight > 0)
  if (!list.length) return 0
  const sorted = [...list].sort((a, b) => a.value - b.value)
  const total = sorted.reduce((acc, i) => acc + i.weight, 0)
  const half = total / 2
  let acc = 0
  for (let k = 0; k < sorted.length; k++) {
    acc += sorted[k].weight
    if (acc > half) return sorted[k].value
    if (acc === half) return (sorted[k].value + sorted[k + 1].value) / 2
  }
  return sorted[sorted.length - 1].value
}

export interface PriceSample {
  totalPrice: number // preço da unidade (> 0)
  area: number // área privativa (0 = sem área: entra no valor médio, não no R$/m²)
  weight: number // unidades que a linha representa
  developmentId: string
}

/**
 * Média ponderada pelas unidades: cada unidade conta uma vez (linha que
 * representa N unidades pesa N). Valor médio usa todas as unidades com preço;
 * R$/m² usa as que também têm área.
 */
export function computeMetricSummary(samples: PriceSample[]): MetricSummary | null {
  const priced = samples.filter((s) => s.totalPrice > 0 && s.weight > 0)
  if (priced.length === 0) return null

  const round2 = (v: number) => Math.round(v * 100) / 100
  const devIds = new Set(priced.map((s) => s.developmentId))

  const count = priced.reduce((acc, s) => acc + s.weight, 0)
  const avgTotal = round2(priced.reduce((acc, s) => acc + s.totalPrice * s.weight, 0) / count)

  const withArea = priced
    .filter((s) => s.area > 0)
    .map((s) => ({ value: s.totalPrice / s.area, weight: s.weight }))
  const sqmCount = withArea.reduce((acc, s) => acc + s.weight, 0)
  const avgSqm = sqmCount
    ? round2(withArea.reduce((acc, s) => acc + s.value * s.weight, 0) / sqmCount)
    : 0

  return {
    count,
    sqmCount,
    developmentsCount: devIds.size,
    avgSqm,
    medianSqm: round2(calculateWeightedMedian(withArea)),
    minSqm: withArea.length ? Math.min(...withArea.map((s) => s.value)) : 0,
    maxSqm: withArea.length ? Math.max(...withArea.map((s) => s.value)) : 0,
    avgTotal,
  }
}

/** Amostras de um tipo de preço a partir das unidades. */
function toSamples(
  units: SalesUnitItem[],
  price: (u: SalesUnitItem) => number | undefined,
  developmentId: string,
): PriceSample[] {
  return units
    .map((u) => ({
      totalPrice: price(u) ?? 0,
      area: u.private_area > 0 ? u.private_area : 0,
      weight: unitWeight(u),
      developmentId,
    }))
    .filter((s) => s.totalPrice > 0)
}

// ==========================================
// Resumo de preços de UM empreendimento
// (versão vigente da tabela — mesma regra e mesmo
// cálculo usados na Análise de Mercado)
// ==========================================

export interface DevelopmentPriceSummary {
  latestTable: DevelopmentSalesTable | null
  tableAgeDays: number | null // idade da última tabela (dias desde reference_date)
  isStale: boolean // última tabela com mais de 90 dias (ou sem data): fora dos cálculos
  unitCount: number // unidades na versão vigente (soma das quantidades)
  tableCount: number // unidades com preço de tabela (base da média)
  tableAvg: number // valor médio de tabela, ponderado pelas unidades
  tableAvgSqm: number // R$/m² médio de tabela, ponderado pelas unidades com área
  tableSqmCount: number // unidades com preço e área (base do R$/m²)
  tableMin: number // mínimo de tabela
  tableMax: number // máximo de tabela
  soldCount: number // unidades com preço vendido
  soldAvg: number // valor médio vendido
  soldAvgSqm: number // R$/m² médio vendido
}

/**
 * Resumo de valores do empreendimento a partir da ÚLTIMA tabela de
 * preço/estoque (maior reference_date). Médias ponderadas pelas unidades.
 * Se a última tabela tiver mais de 90 dias, o resumo vem com isStale = true:
 * os números servem só de histórico e ficam fora de médias e do MCMV.
 */
export function computeDevelopmentPriceSummary(
  tables: DevelopmentSalesTable[],
): DevelopmentPriceSummary | null {
  if (!tables || tables.length === 0) return null

  const latest = [...tables].sort((a, b) =>
    (b.reference_date || '').localeCompare(a.reference_date || ''),
  )[0]
  const ageDays = tableAgeDays(latest.reference_date)
  const units = Array.isArray(latest.units_data) ? latest.units_data : []

  const tableSamples = toSamples(units, (u) => u.table_price, latest.development_id)
  const soldSamples = toSamples(units, (u) => u.sold_price, latest.development_id)
  const tableStats = computeMetricSummary(tableSamples)
  const soldStats = computeMetricSummary(soldSamples)

  return {
    latestTable: latest,
    tableAgeDays: ageDays,
    isStale: !isTableValid(latest.reference_date),
    unitCount: units.reduce((acc, u) => acc + unitWeight(u), 0),
    tableCount: tableStats?.count ?? 0,
    tableAvg: tableStats?.avgTotal ?? 0,
    tableAvgSqm: tableStats?.avgSqm ?? 0,
    tableSqmCount: tableStats?.sqmCount ?? 0,
    tableMin: tableSamples.length ? Math.min(...tableSamples.map((s) => s.totalPrice)) : 0,
    tableMax: tableSamples.length ? Math.max(...tableSamples.map((s) => s.totalPrice)) : 0,
    soldCount: soldStats?.count ?? 0,
    soldAvg: soldStats?.avgTotal ?? 0,
    soldAvgSqm: soldStats?.avgSqm ?? 0,
  }
}

// ==========================================
// Serviço de Empreendimentos e Tabelas de Vendas
// ==========================================

export const developmentsService = {
  async getAll(): Promise<Development[]> {
    const list = await pb.collection('developments').getFullList<Development>({
      sort: '-created',
    })
    return list
  },

  async listAll(): Promise<Development[]> {
    return this.getAll()
  },

  async getById(id: string): Promise<Development> {
    return await pb.collection('developments').getOne<Development>(id)
  },

  async create(data: Partial<Development>, userName = 'Usuário'): Promise<Development> {
    const payload = {
      ...data,
      created_by_name: userName,
    }
    return await pb.collection('developments').create<Development>(payload)
  },

  async update(id: string, data: Partial<Development>): Promise<Development> {
    return await pb.collection('developments').update<Development>(id, data)
  },

  async delete(id: string): Promise<boolean> {
    return await pb.collection('developments').delete(id)
  },
}

export const developmentSalesTablesService = {
  async getByDevelopment(developmentId: string): Promise<DevelopmentSalesTable[]> {
    const list = await pb
      .collection('development_sales_tables')
      .getFullList<DevelopmentSalesTable>({
        filter: `development_id = "${developmentId}"`,
        sort: '-reference_date',
      })
    return list.map((item) => ({
      ...item,
      units_data:
        typeof item.units_data === 'string' ? JSON.parse(item.units_data) : item.units_data || [],
    }))
  },

  async getAllTables(): Promise<DevelopmentSalesTable[]> {
    const list = await pb
      .collection('development_sales_tables')
      .getFullList<DevelopmentSalesTable>({
        sort: '-reference_date',
      })
    return list.map((item) => ({
      ...item,
      units_data:
        typeof item.units_data === 'string' ? JSON.parse(item.units_data) : item.units_data || [],
    }))
  },

  async listAll(): Promise<DevelopmentSalesTable[]> {
    return this.getAllTables()
  },

  async create(
    data: Partial<DevelopmentSalesTable>,
    userName = 'Usuário',
  ): Promise<DevelopmentSalesTable> {
    const units = data.units_data || []
    const payload = {
      ...data,
      units_count: units.length,
      units_data: units,
      created_by_name: userName,
    }
    return await pb.collection('development_sales_tables').create<DevelopmentSalesTable>(payload)
  },

  async delete(id: string): Promise<boolean> {
    return await pb.collection('development_sales_tables').delete(id)
  },
}

export const salesTablesService = developmentSalesTablesService

// ==========================================
// Serviço de Inteligência de Mercado
// ==========================================

export interface MarketFilter {
  city?: string
  neighborhood?: string
  category?: string
  stage?: string
  onlyLatestPerDevelopment?: boolean // se true, considera apenas a versão mais recente de tabela de cada empreendimento
  includeStale?: boolean // se true, inclui tabelas com mais de 90 dias (padrão: excluídas)
}

export interface UnitSamplePoint {
  unit: SalesUnitItem
  developmentId: string
  developmentName: string
  city: string
  neighborhood: string
  stage?: string
  tableId: string
  tableName: string
  referenceDate: string
}

export function calculateMarketAnalysis(
  developments: Development[],
  tables: DevelopmentSalesTable[],
  filters: MarketFilter = {},
) {
  return marketIntelligenceService.buildAnalysis(developments, tables, filters)
}

export const marketIntelligenceService = {
  /**
   * Agrupa todas as unidades válidas cadastradas por categoria e região
   * e computa estatísticas separadas para Preço de Tabela, Preço Promocional e Preço Vendido.
   */
  buildAnalysis(
    developments: Development[],
    tables: DevelopmentSalesTable[],
    filters: MarketFilter = {},
  ): {
    groups: CategoryRegionAnalysis[]
    samples: UnitSamplePoint[]
    distinctCategories: string[]
    distinctCities: string[]
    distinctNeighborhoods: string[]
  } {
    const devMap = new Map<string, Development>()
    developments.forEach((d) => devMap.set(d.id, d))

    // Regra: somente a última tabela de preço/estoque de cada empreendimento
    // (onlyLatestPerDevelopment, padrão) e só tabelas com até 90 dias.
    const effectiveTables: DevelopmentSalesTable[] =
      filters.onlyLatestPerDevelopment !== false
        ? Array.from(latestTablePerDevelopment(tables).values())
        : [...tables]
    const validTables = filters.includeStale
      ? effectiveTables
      : effectiveTables.filter((t) => isTableValid(t.reference_date))

    const allSamples: UnitSamplePoint[] = []
    const catSet = new Set<string>()
    const citySet = new Set<string>()
    const neighSet = new Set<string>()

    for (const table of validTables) {
      const dev = devMap.get(table.development_id)
      if (!dev) continue

      const units = Array.isArray(table.units_data) ? table.units_data : []
      for (const unit of units) {
        const cat = (unit.category || 'Geral').trim()
        const city = (dev.city || 'Não informada').trim()
        const neigh = (dev.neighborhood || '').trim()

        if (cat) catSet.add(cat)
        if (city) citySet.add(city)
        if (neigh) neighSet.add(neigh)

        // Aplicar filtros de busca
        if (filters.city && city.toLowerCase() !== filters.city.toLowerCase()) continue
        if (filters.neighborhood && neigh.toLowerCase() !== filters.neighborhood.toLowerCase())
          continue
        if (filters.category && cat.toLowerCase() !== filters.category.toLowerCase()) continue
        if (filters.stage && dev.stage !== filters.stage) continue

        allSamples.push({
          unit,
          developmentId: dev.id,
          developmentName: dev.name,
          city,
          neighborhood: neigh,
          stage: dev.stage,
          tableId: table.id,
          tableName: table.version_name,
          referenceDate: table.reference_date,
        })
      }
    }

    // Agrupar por [categoria + cidade + bairro]
    const groupedMap = new Map<string, UnitSamplePoint[]>()
    for (const s of allSamples) {
      const key = `${s.unit.category || 'Geral'}___${s.city}___${s.neighborhood || ''}`
      const arr = groupedMap.get(key) || []
      arr.push(s)
      groupedMap.set(key, arr)
    }

    const groups: CategoryRegionAnalysis[] = []

    groupedMap.forEach((points, key) => {
      const [category, city, neighborhood] = key.split('___')
      const devIds = new Set(points.map((p) => p.developmentId))

      // Encontrar a data de tabela mais recente deste grupo
      let latestDate = ''
      points.forEach((p) => {
        if (p.referenceDate && (!latestDate || p.referenceDate > latestDate)) {
          latestDate = p.referenceDate
        }
      })

      // Amostras ponderadas pelas unidades (valor médio: todas com preço;
      // R$/m²: as que também têm área)
      const samplesOf = (price: (u: SalesUnitItem) => number | undefined): PriceSample[] =>
        points
          .map((p) => ({
            totalPrice: price(p.unit) ?? 0,
            area: p.unit.private_area > 0 ? p.unit.private_area : 0,
            weight: unitWeight(p.unit),
            developmentId: p.developmentId,
          }))
          .filter((x) => x.totalPrice > 0)
      const tableSamples = samplesOf((u) => u.table_price)
      const promoSamples = samplesOf((u) => u.promotional_price)
      const soldSamples = samplesOf((u) => u.sold_price)

      groups.push({
        category,
        city,
        neighborhood,
        latestTableDate: latestDate,
        developmentsCount: devIds.size,
        unitsCount: points.reduce((acc, p) => acc + unitWeight(p.unit), 0),
        tablePriceStats: computeMetricSummary(tableSamples),
        promotionalPriceStats: computeMetricSummary(promoSamples),
        soldPriceStats: computeMetricSummary(soldSamples),
      })
    })

    // Ordenar grupos por cidade, depois bairro, depois categoria
    groups.sort((a, b) => {
      if (a.city !== b.city) return a.city.localeCompare(b.city)
      if (a.neighborhood !== b.neighborhood) return a.neighborhood.localeCompare(b.neighborhood)
      return a.category.localeCompare(b.category)
    })

    return {
      groups,
      samples: allSamples,
      distinctCategories: Array.from(catSet).sort(),
      distinctCities: Array.from(citySet).sort(),
      distinctNeighborhoods: Array.from(neighSet).sort(),
    }
  },
}
