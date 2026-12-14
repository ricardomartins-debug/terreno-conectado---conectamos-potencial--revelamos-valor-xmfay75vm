import { useEffect, useState } from 'react'
import { findMunicipalityLimits } from '@/services/municipalitiesService'
import type { MunicipalityRecord } from '@/services/municipalitiesService'

/** Chave município+UF usada no mapa de tetos ("londrina|pr") */
export function municipalityKey(city?: string, uf?: string): string {
  const norm = (v?: string) =>
    String(v || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .trim()
  return `${norm(city)}|${norm(uf)}`
}

// Cache da sessão: cada município é buscado uma única vez (lista, mapa, modal)
const cache = new Map<string, Promise<MunicipalityRecord | null>>()

function lookup(city: string, uf?: string): Promise<MunicipalityRecord | null> {
  const key = municipalityKey(city, uf)
  let p = cache.get(key)
  if (!p) {
    p = findMunicipalityLimits(city, uf).then((m) => {
      // Não encontrado: não guarda o null para sempre (a base pode ser reimportada)
      if (!m) cache.delete(key)
      return m
    })
    cache.set(key, p)
  }
  return p
}

/**
 * Tetos MCMV (Tabela de Municípios importada) para todos os municípios de uma
 * lista de empreendimentos. Retorna Map municipalityKey → registro (ou null).
 */
export function useMcmvLimitsMap(
  places: { city?: string; state?: string }[],
): Map<string, MunicipalityRecord | null> {
  const [limits, setLimits] = useState<Map<string, MunicipalityRecord | null>>(new Map())

  const unique = new Map<string, { city: string; state?: string }>()
  for (const p of places) {
    if (!p.city?.trim()) continue
    const key = municipalityKey(p.city, p.state)
    if (!unique.has(key)) unique.set(key, { city: p.city, state: p.state })
  }
  const signature = Array.from(unique.keys()).sort().join(';')

  useEffect(() => {
    let cancelled = false
    const entries = Array.from(unique.entries())
    if (entries.length === 0) {
      setLimits(new Map())
      return
    }
    Promise.all(entries.map(([key, p]) => lookup(p.city, p.state).then((m) => [key, m] as const)))
      .then((pairs) => {
        if (!cancelled) setLimits(new Map(pairs))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])

  return limits
}
