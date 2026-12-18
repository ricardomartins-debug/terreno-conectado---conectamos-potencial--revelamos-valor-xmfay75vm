import pb from '@/lib/pocketbase/client'
import { getErrorMessage } from '@/lib/pocketbase/errors'
import { normalizeUf } from '@/services/municipalityImportParser'

/** Registro da coleção municipalities (base carregada só por importação do usuário). */
export interface MunicipalityRecord {
  id: string
  name: string
  uf: string
  population: number
  mcmv_faixa2_limit: number
  mcmv_faixa3_limit: number
  mcmv_faixa4_limit: number
  mcmv_recorte?: string
  mcmv_grupo?: number
  mcmv_periodo?: string
}

export interface MunicipalityListResult {
  page: number
  perPage: number
  total: number
  items: MunicipalityRecord[]
}

export interface MunicipalityImportSummary {
  success: boolean
  total: number
  created: number
  updated: number
  errors: number
  errorDetails: { row: number; name: string; message: string }[]
}

export const UF_LIST = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
]

const BASE = '/backend/v1/municipalities'

/** Busca paginada com filtros (nome, UF, faixa de população) — endpoint dedicado. */
export async function listMunicipalities(params: {
  page?: number
  perPage?: number
  search?: string
  uf?: string
  popMin?: number
  popMax?: number
}): Promise<MunicipalityListResult> {
  const qs = new URLSearchParams()
  if (params.page) qs.set('page', String(params.page))
  if (params.perPage) qs.set('perPage', String(params.perPage))
  if (params.search) qs.set('search', params.search)
  if (params.uf) qs.set('uf', params.uf)
  if (params.popMin !== undefined && params.popMin !== null) qs.set('popMin', String(params.popMin))
  if (params.popMax !== undefined && params.popMax !== null) qs.set('popMax', String(params.popMax))

  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  const res = await pb.send(`${BASE}/list${suffix}`, {
    method: 'GET',
  })
  return res as MunicipalityListResult
}

/**
 * Autocomplete de municípios: filtra por nome (parcial) e opcionalmente por UF.
 * Usado nos cadastros (terreno, empreendimento, praças do parceiro).
 */
export async function autocompleteMunicipalities(
  search: string,
  uf?: string,
  limit = 20,
): Promise<MunicipalityRecord[]> {
  const result = await listMunicipalities({ search, uf, page: 1, perPage: limit })
  return result.items
}

/**
 * Tetos MCMV de um município pelo nome exato (sem acento/caixa) e UF.
 * Retorna null se o município não estiver na base importada ou em caso de erro.
 */
export async function findMunicipalityLimits(
  city: string,
  uf?: string,
): Promise<MunicipalityRecord | null> {
  const norm = (v: string) =>
    String(v || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
  const target = norm(city)
  if (!target) return null
  try {
    // UF pode vir como nome ("Paraná") no cadastro: normaliza para a sigla
    const sigla = uf ? normalizeUf(uf) : ''
    const items = await autocompleteMunicipalities(city.trim(), sigla || undefined, 50)
    return items.find((m) => norm(m.name) === target) || null
  } catch {
    return null
  }
}

/** Verifica se a base de municípios já foi importada (evita autocomplete vazio). */
export async function hasMunicipalityData(): Promise<boolean> {
  try {
    const result = await listMunicipalities({ page: 1, perPage: 1 })
    return result.total > 0
  } catch {
    return false
  }
}

export interface InvalidMunicipalitiesReport {
  total: number
  count: number
  items: { id: string; name: string; uf: string }[]
}

/** Lista municípios com nome puramente numérico (somente Admin no backend). */
export async function findInvalidMunicipalities(): Promise<InvalidMunicipalitiesReport> {
  const res = await pb.send(`${BASE}/invalid`, { method: 'GET' })
  return res as InvalidMunicipalitiesReport
}

/** Remove municípios com nome puramente numérico (somente Admin no backend). */
export async function cleanInvalidMunicipalities(): Promise<{ removed: number; errors: number }> {
  const res = await pb.send(`${BASE}/clean-invalid`, { method: 'POST' })
  const data = res as { removed: number; errors: number }
  return { removed: data.removed || 0, errors: data.errors || 0 }
}

/** Importação em lote (chunks de até 1000 municípios por requisição). */
export async function importMunicipalities(
  items: {
    name: string
    uf: string
    population: number
    mcmv_faixa2_limit: number
    mcmv_faixa3_limit: number
    mcmv_faixa4_limit: number
    mcmv_recorte?: string
    mcmv_grupo?: number
    mcmv_periodo?: string
  }[],
  onProgress?: (done: number, total: number) => void,
): Promise<MunicipalityImportSummary> {
  const CHUNK = 1000
  const summary: MunicipalityImportSummary = {
    success: true,
    total: 0,
    created: 0,
    updated: 0,
    errors: 0,
    errorDetails: [],
  }

  for (let i = 0; i < items.length; i += CHUNK) {
    const chunk = items.slice(i, i + CHUNK)
    try {
      const res = await pb.send(`${BASE}/import`, {
        method: 'POST',
        body: JSON.stringify({ items: chunk }),
        headers: { 'Content-Type': 'application/json' },
      })
      const data = res as MunicipalityImportSummary
      summary.total += data.total || chunk.length
      summary.created += data.created || 0
      summary.updated += data.updated || 0
      summary.errors += data.errors || 0
      if (Array.isArray(data.errorDetails)) {
        summary.errorDetails.push(...data.errorDetails.map((d) => ({ ...d, row: d.row + i })))
      }
    } catch (err) {
      summary.success = false
      summary.errors += chunk.length
      summary.errorDetails.push({
        row: i + 1,
        name: `lote ${Math.floor(i / CHUNK) + 1}`,
        message: getErrorMessage(err),
      })
    }
    onProgress?.(Math.min(i + CHUNK, items.length), items.length)
  }

  if (summary.errors > 0) summary.success = false
  return summary
}
