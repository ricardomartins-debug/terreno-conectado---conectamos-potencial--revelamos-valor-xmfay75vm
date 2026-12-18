// Parser da planilha de municípios (Tabela de Municípios / MCMV) — apenas
// estrutura: nenhum dado de município vive neste arquivo; as linhas entram
// SOMENTE pela importação do usuário na interface.
//
// Colunas esperadas (TABELA MUNICÍPIOS oficial, Res. CCFGTS):
//   B = SG_UF, D = NO_MUNICIPIO, I = POPULAÇÃO - ESTIMATIVA,
//   AA = VLR_LIMITE_HAB_POPULAR_ATE_5000            → teto Faixas 1 e 2 (renda até R$ 5.000)
//   AB = VLR_LIMITE_HAB_POPULAR_ACIMA_5000_ATÉ_9600 → teto Faixa 3
//   R  = VR_LIMITE_OP_ESPECIAIS_CLASSE_MEDIA        → teto Faixa 4 (Classe Média)
// O teto vem sempre da planilha; R$ 600.000 só é usado se a coluna da Faixa 4 faltar.
import { parseFlexibleNumber, normalizeHeader } from '@/services/salesTableImportService'

export interface MunicipalityColumnMapping {
  name: number
  uf: number
  population: number
  faixa2: number
  faixa3: number
  faixa4: number
}

/** Teto Faixa 4 usado apenas quando a planilha não traz a coluna de Classe Média */
export const MCMV_FAIXA4_FALLBACK = 600000

export interface MunicipalityParsedRow {
  name: string
  uf: string
  population: number
  mcmv_faixa2_limit: number
  mcmv_faixa3_limit: number
  mcmv_faixa4_limit: number
  /** Recorte MCMV (A–D) — coluna CO_RECORTE da Tabela oficial */
  mcmv_recorte?: string
  /** Grupo regional MCMV (1–4) — coluna CO_GRUPO_REGIONAL */
  mcmv_grupo?: number
  /** Período da tabela (AAAAMMDD) — coluna CO_PERIODO */
  mcmv_periodo?: string
}

export interface MunicipalityFilePreview {
  headers: string[]
  rows: string[][]
  headerRowIndex: number
  mapping: MunicipalityColumnMapping
  validRows: MunicipalityParsedRow[]
  invalidCount: number
  invalidSamples: { row: number; reason: string }[]
}

const FIELD_KEYWORDS: Record<keyof MunicipalityColumnMapping, string[]> = {
  name: ['municipio', 'cidade', 'nome do municipio', 'nome'],
  uf: ['uf', 'estado', 'sigla uf', 'unidade federativa'],
  population: ['populacao', 'pop', 'habitantes', 'pop. estimada', 'populacao estimada'],
  faixa2: [
    'faixa 2',
    'faixa2',
    'teto faixa 2',
    'mcmv faixa 2',
    'limite faixa 2',
    'limite_hab_popular_ate_5000',
  ],
  faixa3: [
    'faixa 3',
    'faixa3',
    'teto faixa 3',
    'mcmv faixa 3',
    'limite faixa 3',
    'limite_hab_popular_acima_5000',
  ],
  faixa4: [
    'faixa 4',
    'faixa4',
    'teto faixa 4',
    'mcmv faixa 4',
    'limite faixa 4',
    'classe_media',
    'classe media',
  ],
}

/**
 * Cabeçalhos exatos da planilha oficial (normalizados) — têm prioridade sobre as
 * palavras-chave. Sem isso, "municipio" casava CO_MUNICIPIO_COP (código numérico)
 * no lugar de NO_MUNICIPIO, e "pop" casava VR_LIMITE_HAB_POPULAR_ANTERIOR no lugar
 * da população.
 */
const OFFICIAL_HEADERS: Partial<Record<keyof MunicipalityColumnMapping, (h: string) => boolean>> = {
  name: (h) => h === 'no_municipio',
  uf: (h) => h === 'sg_uf',
  population: (h) => h.startsWith('populacao'),
  faixa2: (h) => h === 'vlr_limite_hab_popular_ate_5000',
  faixa3: (h) => h.startsWith('vlr_limite_hab_popular_acima_5000'),
  faixa4: (h) => h.startsWith('vr_limite_op_especiais_classe_media'),
}

/** Cabeçalhos que nunca são o campo, mesmo contendo a palavra-chave */
const EXCLUDED_HEADERS: Partial<Record<keyof MunicipalityColumnMapping, (h: string) => boolean>> = {
  name: (h) => h.startsWith('co_') || h.includes('codigo'),
  population: (h) => h.includes('limite') || h.includes('popular'),
}

/** Índice de uma letra de coluna (A=0, B=1, ... AA=26, AB=27). */
function colLetterToIndex(letters: string): number {
  let idx = 0
  for (const ch of letters.toUpperCase()) {
    idx = idx * 26 + (ch.charCodeAt(0) - 64)
  }
  return idx - 1
}

/** Heurística própria: termos de município/UF/população/teto MCMV em pt-BR. */
function municipalityHeaderScore(cells: string[]): number {
  let score = 0
  let filled = 0
  for (const c of cells) {
    const v = String(c || '').trim()
    if (!v) continue
    filled++
    const n = normalizeHeader(v)
    if (n.length > 60) continue
    if (n.includes('municipio') || n.includes('cidade')) score += 3
    else if (n === 'uf' || n.includes('estado')) score += 2
    else if (n.includes('populacao')) score += 2
    else if (n.includes('faixa')) score += 2
  }
  if (filled >= 4) score += 1
  return score
}

/** Detecta a linha de cabeçalho (0-based) varrendo as primeiras linhas. */
export function detectMunicipalityHeaderRow(rows: string[][]): number {
  let bestIdx = 0
  let bestScore = -1
  const limit = Math.min(rows.length, 20)
  for (let i = 0; i < limit; i++) {
    const score = municipalityHeaderScore(rows[i] || [])
    if (score > bestScore) {
      bestScore = score
      bestIdx = i
    }
  }
  return bestScore >= 3 ? bestIdx : 0
}

/** Sugere o mapeamento de colunas a partir dos cabeçalhos (com fallback por posição). */
export function guessMunicipalityMapping(
  headers: string[],
  headerRowIndex: number,
  rows: string[][],
): MunicipalityColumnMapping {
  const normalized = headers.map((h) => normalizeHeader(h))
  const mapping: MunicipalityColumnMapping = {
    name: -1,
    uf: -1,
    population: -1,
    faixa2: -1,
    faixa3: -1,
    faixa4: -1,
  }

  // 1) Por similaridade de cabeçalho
  ;(Object.keys(FIELD_KEYWORDS) as (keyof MunicipalityColumnMapping)[]).forEach((field) => {
    const official = OFFICIAL_HEADERS[field]
    const officialIdx = official ? normalized.findIndex((h) => !!h && official(h)) : -1
    if (officialIdx >= 0) {
      mapping[field] = officialIdx
      return
    }
    const keywords = FIELD_KEYWORDS[field]
    const excluded = EXCLUDED_HEADERS[field]
    let best = -1
    let bestLen = -1
    normalized.forEach((h, i) => {
      if (!h || excluded?.(h)) return
      if (keywords.some((k) => h === k || h.includes(k)) && h.length > bestLen) {
        best = i
        bestLen = h.length
      }
    })
    if (best >= 0) mapping[field] = best
  })

  // Evitar colisão: se dois campos apontam para a mesma coluna, mantém o mais específico
  const seen: Record<number, keyof MunicipalityColumnMapping | undefined> = {}
  ;(['name', 'uf', 'population', 'faixa2', 'faixa3', 'faixa4'] as const).forEach((f) => {
    const idx = mapping[f]
    if (idx >= 0) {
      if (seen[idx]) {
        mapping[f] = -1
      } else {
        seen[idx] = f
      }
    }
  })

  // 2) Fallback por posição da planilha oficial: B=UF, D=Município, I=População, AA/Faixa2, AB/Faixa3
  const probeRow = rows[headerRowIndex + 1] || rows[headerRowIndex] || []
  const hasLetters = (idx: number) =>
    idx >= 0 && idx < headers.length && headers[idx].trim().length > 0
  if (mapping.name < 0 && hasLetters(colLetterToIndex('D'))) mapping.name = colLetterToIndex('D')
  if (mapping.uf < 0 && hasLetters(colLetterToIndex('B'))) mapping.uf = colLetterToIndex('B')
  if (mapping.population < 0) {
    const idxI = colLetterToIndex('I')
    const looksNumeric =
      probeRow[idxI] &&
      !isNaN(parseFlexibleNumber(probeRow[idxI])) &&
      parseFlexibleNumber(probeRow[idxI]) > 0
    if (hasLetters(idxI) && (looksNumeric || headers[idxI].toLowerCase().includes('pop'))) {
      mapping.population = idxI
    }
  }
  if (mapping.faixa2 < 0 && hasLetters(colLetterToIndex('AA')))
    mapping.faixa2 = colLetterToIndex('AA')
  if (mapping.faixa3 < 0 && hasLetters(colLetterToIndex('AB')))
    mapping.faixa3 = colLetterToIndex('AB')
  if (mapping.faixa4 < 0 && hasLetters(colLetterToIndex('R')))
    mapping.faixa4 = colLetterToIndex('R')

  return mapping
}

/** Normaliza a UF para a sigla de 2 letras quando possível. */
export function normalizeUf(raw: string): string {
  const v = String(raw || '')
    .trim()
    .toUpperCase()
  const UF_SET = new Set([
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
  ])
  if (UF_SET.has(v)) return v
  const NAMES: Record<string, string> = {
    ACRE: 'AC',
    ALAGOAS: 'AL',
    AMAPA: 'AP',
    AMAZONAS: 'AM',
    BAHIA: 'BA',
    CEARA: 'CE',
    'DISTRITO FEDERAL': 'DF',
    'ESPIRITO SANTO': 'ES',
    GOIAS: 'GO',
    MARANHAO: 'MA',
    'MATO GROSSO': 'MT',
    'MATO GROSSO DO SUL': 'MS',
    'MINAS GERAIS': 'MG',
    PARA: 'PA',
    PARAIBA: 'PB',
    PARANA: 'PR',
    PERNAMBUCO: 'PE',
    PIAUI: 'PI',
    'RIO DE JANEIRO': 'RJ',
    'RIO GRANDE DO NORTE': 'RN',
    'RIO GRANDE DO SUL': 'RS',
    RONDONIA: 'RO',
    RORAIMA: 'RR',
    'SANTA CATARINA': 'SC',
    'SAO PAULO': 'SP',
    SERGIPE: 'SE',
    TOCANTINS: 'TO',
  }
  const key = normalizeHeader(v)
  return NAMES[key] || ''
}

/** Constrói a prévia: linhas válidas + amostra de erros, a partir do mapeamento. */
export function buildMunicipalityPreview(
  grid: string[][],
  headerRowIndex: number,
  mapping: MunicipalityColumnMapping,
): MunicipalityFilePreview {
  const safeIdx = Math.max(0, Math.min(headerRowIndex, Math.max(grid.length - 1, 0)))
  const width = grid.reduce((m, r) => Math.max(m, r.length), 0)
  const headerLine = grid[safeIdx] || []
  const headers = Array.from({ length: width }, (_, i) => (headerLine[i] || '').trim())
  const dataRows = grid.slice(safeIdx + 1)

  // Colunas oficiais sem mapeamento manual (só existem na Tabela de Municípios)
  const normHeaders = headers.map((h) => normalizeHeader(h))
  const recorteIdx = normHeaders.indexOf('co_recorte')
  const grupoIdx = normHeaders.indexOf('co_grupo_regional')
  const periodoIdx = normHeaders.indexOf('co_periodo')

  const validRows: MunicipalityParsedRow[] = []
  const invalidSamples: { row: number; reason: string }[] = []
  let invalidCount = 0

  dataRows.forEach((row, i) => {
    const name = String(mapping.name >= 0 ? row[mapping.name] || '' : '').trim()
    const ufRaw = String(mapping.uf >= 0 ? row[mapping.uf] || '' : '').trim()
    const population =
      mapping.population >= 0 ? Math.round(parseFlexibleNumber(row[mapping.population])) : 0
    const faixa2 = mapping.faixa2 >= 0 ? parseFlexibleNumber(row[mapping.faixa2]) : 0
    const faixa3 = mapping.faixa3 >= 0 ? parseFlexibleNumber(row[mapping.faixa3]) : 0
    const faixa4Raw = mapping.faixa4 >= 0 ? parseFlexibleNumber(row[mapping.faixa4]) : 0
    const faixa4 = faixa4Raw > 0 ? faixa4Raw : MCMV_FAIXA4_FALLBACK

    if (!name) {
      invalidCount++
      if (invalidSamples.length < 10) invalidSamples.push({ row: i + 1, reason: 'Município vazio' })
      return
    }
    const uf = normalizeUf(ufRaw)
    if (!uf) {
      invalidCount++
      if (invalidSamples.length < 10)
        invalidSamples.push({ row: i + 1, reason: `UF inválida: "${ufRaw || '(vazia)'}"` })
      return
    }

    validRows.push({
      name,
      uf,
      population,
      mcmv_faixa2_limit: faixa2,
      mcmv_faixa3_limit: faixa3,
      mcmv_faixa4_limit: faixa4,
      mcmv_recorte:
        recorteIdx >= 0
          ? String(row[recorteIdx] || '')
              .trim()
              .toUpperCase()
          : '',
      mcmv_grupo: grupoIdx >= 0 ? Math.round(parseFlexibleNumber(row[grupoIdx])) || 0 : 0,
      mcmv_periodo: periodoIdx >= 0 ? String(row[periodoIdx] || '').replace(/\D/g, '') : '',
    })
  })

  return {
    headers,
    rows: dataRows,
    headerRowIndex: safeIdx,
    mapping,
    validRows,
    invalidCount,
    invalidSamples,
  }
}
