export type DevelopmentStage = 'lancamento' | 'em_obras' | 'pronto' | 'futuro_lancamento'

export interface Development {
  id: string
  name: string
  builder?: string
  developer?: string
  city: string
  neighborhood?: string
  address?: string
  state?: string
  zip_code?: string
  region?: string
  lat?: number | null
  lng?: number | null
  stage?: DevelopmentStage
  launch_year?: number | null
  delivery_date?: string
  notes?: string
  website_url?: string
  created_by_name?: string
  created: string
  updated: string
  // Virtual / enriquecido no cliente
  latest_table?: DevelopmentSalesTable | null
  tables_count?: number
}

export type SalesTableSourceType = 'manual' | 'import_csv' | 'import_excel'

export type UnitStatus = 'disponivel' | 'vendida' | 'reservada' | 'outros'

export interface SalesUnitItem {
  id: string
  category: string // ex: "Minha Casa Minha Vida", "SBPE", "Médio Padrão", "Vertical", etc.
  typology: string // ex: "2 dorms / 45 m² / 1 vaga"
  private_area: number // m²
  table_price: number // R$ preço de tabela
  promotional_price?: number // R$ promocional
  sold_price?: number // R$ efetivamente vendido
  unit_identifier?: string // ex: "Torre A - 104"
  status?: UnitStatus
  notes?: string
  // Quantas unidades esta linha representa (tabelas por tipologia/estoque).
  // Ausente = 1 unidade. É o peso da linha na média ponderada.
  quantity?: number
}

export interface DevelopmentSalesTable {
  id: string
  development_id: string
  version_name: string
  reference_date: string // YYYY-MM-DD
  source_type: SalesTableSourceType
  source_file_name?: string
  units_count: number
  units_data: SalesUnitItem[]
  notes?: string
  created_by_name?: string
  created: string
  updated: string
}

// Estatísticas agregadas calculadas por tipo de preço (Tabela, Promocional, Vendido)
export interface MetricSummary {
  count: number // unidades com preço (soma das quantidades) — base da média de valor
  sqmCount: number // unidades com preço e área — base do R$/m²
  developmentsCount: number // quantidade de empreendimentos distintos
  avgSqm: number // média por m² ponderada pelas unidades
  medianSqm: number // mediana por m²
  minSqm: number // mínimo por m²
  maxSqm: number // máximo por m²
  avgTotal: number // média de valor total ponderada pelas unidades
}

export interface CategoryRegionAnalysis {
  category: string
  city: string
  neighborhood: string // '' ou nome do bairro
  latestTableDate?: string // data da tabela mais recente deste recorte
  developmentsCount: number
  unitsCount: number
  tablePriceStats: MetricSummary | null
  promotionalPriceStats: MetricSummary | null
  soldPriceStats: MetricSummary | null
}

export type MarketAnalysisGroup = CategoryRegionAnalysis

// ==========================================
// Mercado v2 — Etapa 1 (dados): tipologias + série mensal por tipologia
// ==========================================

/** De onde vem a área privativa informada (NBR 12721) */
export type AreaOrigem = 'coberta' | 'total'

export interface TypologyRecord {
  id: string
  development_id: string
  name: string
  dormitorios?: number
  suites?: number
  vagas?: number
  area_coberta?: number
  area_varanda?: number
  area_descoberta?: number
  area_terreno?: number
  area_origem?: AreaOrigem
  unidades_total?: number
  is_archived?: boolean
  archived_at?: string
  archived_reason?: string
  created: string
  updated: string
}

export interface TypologyMonthlyRecord {
  id: string
  typology_id: string
  mes_referencia: string
  preco_tabela?: number
  ticket_liquido?: number
  estoque?: number
  vendas_mes?: number
  lancadas_mes?: number
  distratos_mes?: number
  source_hash?: string
  source_file_name?: string
  is_archived?: boolean
  archived_at?: string
  archived_reason?: string
  created: string
  updated: string
}
