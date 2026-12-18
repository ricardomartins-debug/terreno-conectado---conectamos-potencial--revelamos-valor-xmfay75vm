// Zoneamento do IPPUL (Londrina): histórico de consultas por terreno e chamadas
// ao endpoint do servidor (/backend/v1/zoning). O navegador nunca consulta o
// IPPUL por polígono — só o servidor (pocketbase/hooks/zoning-ippul.pb.js).
import pb from '@/lib/pocketbase/client'
import type { Geometry } from 'geojson'

export type ZoningStatus = 'ok' | 'parcial' | 'fora_cobertura' | 'erro'

export interface ZoningZone {
  zona: string
  descricao: string
  area_m2: number
  percentual: number
  residual: boolean
}

export interface ZoningMacrozona {
  sigla: string
  nome: string
  area_m2: number
  percentual: number
  residual: boolean
  diretrizes_gerais_url: string
  diretrizes_especificas_url: string
}

export interface ZoningResult {
  fonte: string
  servico_url: string
  area_terreno_m2: number
  zoneamento: ZoningZone[]
  macrozona: ZoningMacrozona[]
  aeis: { sigla: string; lei: string; anexo: string }[]
  incentivo_regiao_central: string[]
  setores_especiais: { setor: string; quadra: string; lote: string }[]
  aeu_ds: string[]
  eixos_comerciais_aeu_ds: string[]
  eixos_expansao_industrial: { zona: string; descricao: string; rodovia: string }[]
  camadas_com_erro: { camada: string; layer_id: number; erro: string }[]
  avisos?: string[]
}

export interface LandZoningQuery {
  id: string
  land_id: string
  status: ZoningStatus
  result: ZoningResult | null
  polygon_source: 'geo_feature' | 'attachment' | ''
  polygon_ref: string
  polygon_label: string
  error_message: string
  queried_by_name: string
  created: string
}

/** Polígono do terreno escolhido para a consulta */
export type ZoningPolygonRef =
  | { source: 'geo_feature'; feature_id: string; label: string }
  | {
      source: 'attachment'
      document_id: string
      feature_index: number
      geometry: Geometry
      label: string
    }

const ENDPOINT = '/backend/v1/zoning'

/** Nomes das camadas como aparecem na tela */
export const ZONING_LAYER_LABELS: Record<string, string> = {
  zoneamento: 'Zoneamento 2024',
  macrozona: 'Macrozoneamento 2022',
  aeis: 'Área Especial de Interesse Social',
  incentivo_regiao_central: 'Incentivo da Região Central',
  setores_especiais: 'Setores Especiais',
  aeu_ds: 'Zonas AEU-DS',
  eixos_comerciais_aeu_ds: 'Eixos Comerciais AEU-DS',
  eixos_expansao_industrial: 'Eixos de Expansão Urbana Industrial',
}

export const zoningService = {
  /** Histórico do terreno, mais recente primeiro */
  async listByLand(landId: string): Promise<LandZoningQuery[]> {
    const res = await pb.collection('land_zoning_queries').getList<LandZoningQuery>(1, 20, {
      filter: pb.filter('land_id = {:id}', { id: landId }),
      sort: '-created',
    })
    return res.items.map((q) => ({
      ...q,
      result: typeof q.result === 'string' ? JSON.parse(q.result) : q.result,
    }))
  },

  /** Consulta o IPPUL pelo servidor e grava no histórico */
  async query(landId: string, polygon: ZoningPolygonRef): Promise<LandZoningQuery> {
    const res = await pb.send<{ query: LandZoningQuery }>(ENDPOINT, {
      method: 'POST',
      body: { action: 'query', land_id: landId, ...polygon },
    })
    return res.query
  },

  /** Lote de terrenos sem consulta válida (somente administradores) */
  async backfill(
    limit = 5,
    skipIds: string[] = [],
  ): Promise<{
    processados: number
    restantes: number
    varios_poligonos: string[]
    relatorio: {
      ok: number
      parcial: number
      fora_cobertura: number
      erro: number
      invalidos: { land_id: string; motivo: string }[]
      erros: { land_id: string; erro: string }[]
    }
  }> {
    return pb.send(ENDPOINT, {
      method: 'POST',
      body: { action: 'backfill', limit, skip_ids: skipIds },
    })
  },

  /** Zona e macrozona num ponto (clique no mapa) */
  async identify(
    lat: number,
    lng: number,
  ): Promise<{
    zoneamento?: { zona: string; descricao: string } | null
    macrozona?: { sigla: string; nome: string } | null
    erro: string
  }> {
    return pb.send(ENDPOINT, { method: 'POST', body: { action: 'identify', lat, lng } })
  },
}

/** Consulta vigente: a mais recente com status ok/parcial/fora_cobertura */
export function currentValidQuery(list: LandZoningQuery[]): LandZoningQuery | null {
  return list.find((q) => q.status !== 'erro') || null
}

/** "12.345,67 m²" */
export function formatSqm(v: number): string {
  return `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m²`
}

/** "dd/mm/aaaa às hh:mm" em America/Sao_Paulo */
export function formatQueryDate(iso: string): string {
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'))
  if (isNaN(d.getTime())) return iso
  const date = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d)
  const time = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d)
  return `${date} às ${time}`
}
