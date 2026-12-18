// Média de R$/m² por Região + Categoria dos empreendimentos (marcos no Mapa).
// Mesma fórmula do R$/m² do popup: média ponderada pelas unidades da ÚLTIMA
// tabela de cada empreendimento, só se ela tiver até 90 dias
// (private_area > 0 e table_price > 0).
// Sem dado de exemplo: região/categoria/tabela vêm do banco.

import type { Development, DevelopmentSalesTable } from '@/types/market'
import { normalizeDevelopmentRegion } from '@/lib/developmentRegions'
import { latestValidTablePerDevelopment, unitWeight } from '@/lib/salesTableValidity'

export interface RegionCategoryAverage {
  region: string
  category: string
  avgSqm: number
  developmentsCount: number
  unitsCount: number
  minSqm: number
  maxSqm: number
}

export interface RegionAverageMarker {
  region: string
  lat: number
  lng: number
  developmentsCount: number
  categories: RegionCategoryAverage[]
}

interface SqmSample {
  value: number // R$/m² da unidade
  weight: number // unidades que a linha representa
}

export function buildRegionAverages(
  developments: Development[],
  tables: DevelopmentSalesTable[],
): RegionAverageMarker[] {
  // Última tabela de cada empreendimento, somente se tiver até 90 dias.
  const latestByDev = latestValidTablePerDevelopment(tables)

  // Agrupa empreendimentos elegíveis: região preenchida + categoria definida
  // + tabela vigente com unidades com preço de tabela.
  // key = região normalizada + categoria principal do empreendimento.
  const groups = new Map<
    string,
    { region: string; category: string; devs: Development[]; sqmSamples: SqmSample[] }
  >()

  for (const dev of developments) {
    const region = normalizeDevelopmentRegion(dev.region)
    if (!region) continue
    const table = latestByDev.get(dev.id)
    if (!table) continue
    const units = Array.isArray(table.units_data) ? table.units_data : []
    if (!units.length) continue

    const counts = new Map<string, number>()
    for (const u of units) {
      const cat = (u.category || '').trim()
      if (cat) counts.set(cat, (counts.get(cat) || 0) + unitWeight(u))
    }
    let best = ''
    let bestCount = 0
    for (const [c, n] of counts) {
      if (n > bestCount || (n === bestCount && (!best || c < best))) {
        best = c
        bestCount = n
      }
    }
    if (!best) continue

    const samples = units
      .filter((u) => u.private_area > 0 && u.table_price > 0)
      .map((u) => ({ value: u.table_price / u.private_area, weight: unitWeight(u) }))
    if (!samples.length) continue

    const key = `${region}|||${best}`
    const entry = groups.get(key) || { region, category: best, devs: [], sqmSamples: [] }
    entry.devs.push(dev)
    entry.sqmSamples.push(...samples)
    groups.set(key, entry)
  }

  // Centroide por região (média simples das posições dos empreendimentos
  // elegíveis daquela região, qualquer categoria).
  const byRegion = new Map<string, Development[]>()
  groups.forEach((g) => {
    const arr = byRegion.get(g.region) || []
    byRegion.set(g.region, [...arr, ...g.devs])
  })

  const markers: RegionAverageMarker[] = []
  byRegion.forEach((devs, region) => {
    const withCoords = devs.filter((d) => typeof d.lat === 'number' && typeof d.lng === 'number')
    const lat = withCoords.reduce((acc, d) => acc + (d.lat as number), 0) / (withCoords.length || 1)
    const lng = withCoords.reduce((acc, d) => acc + (d.lng as number), 0) / (withCoords.length || 1)
    if (!withCoords.length) return

    const categories: RegionCategoryAverage[] = Array.from(groups.values())
      .filter((g) => g.region === region)
      .map((g) => ({
        region,
        category: g.category,
        developmentsCount: g.devs.length,
        unitsCount: g.sqmSamples.reduce((a, s) => a + s.weight, 0),
        avgSqm:
          Math.round(
            (g.sqmSamples.reduce((a, s) => a + s.value * s.weight, 0) /
              g.sqmSamples.reduce((a, s) => a + s.weight, 0)) *
              100,
          ) / 100,
        minSqm: Math.round(Math.min(...g.sqmSamples.map((s) => s.value)) * 100) / 100,
        maxSqm: Math.round(Math.max(...g.sqmSamples.map((s) => s.value)) * 100) / 100,
      }))
      .sort((a, b) => b.avgSqm - a.avgSqm)

    markers.push({ region, lat, lng, developmentsCount: withCoords.length, categories })
  })

  return markers.sort((a, b) => a.region.localeCompare(b.region))
}
