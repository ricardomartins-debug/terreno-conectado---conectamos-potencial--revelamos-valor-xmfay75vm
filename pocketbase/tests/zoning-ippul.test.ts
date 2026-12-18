// Testes do hook pocketbase/hooks/zoning-ippul.pb.js (consulta de zoneamento IPPUL).
// Executa o código real do hook com os globais do PocketBase simulados e o IPPUL
// simulado (fixtures gravadas de respostas reais). Nunca chama o IPPUL.
// Rodar: bun test pocketbase/tests
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HOOK = readFileSync(join(import.meta.dir, '../hooks/zoning-ippul.pb.js'), 'utf8')
const fixture = (name: string) =>
  JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', name), 'utf8'))

type Json = Record<string, any>
type Responder = (form: URLSearchParams, attempt: number) => { statusCode: number; json: any }

// ---------------------------------------------------------------------------
// Simulação mínima do JSVM do PocketBase
// ---------------------------------------------------------------------------
class FakeRecord {
  id: string
  data: Json
  constructor(public collection: string, data: Json = {}, id?: string) {
    this.data = { ...data }
    this.id = id || `${collection}_${Math.random().toString(36).slice(2, 8)}`
  }
  set(k: string, v: any) {
    this.data[k] = v
  }
  getString(k: string) {
    const v = this.data[k]
    if (v === null || v === undefined) return ''
    return typeof v === 'object' ? JSON.stringify(v) : String(v)
  }
  getBool(k: string) {
    return !!this.data[k]
  }
  getInt(k: string) {
    return Number(this.data[k]) || 0
  }
}

function loadHook(responders: Record<number, Responder>) {
  const routes: Record<string, (e: any) => any> = {}
  const calls: { layer: number; form: URLSearchParams }[] = []
  const attempts: Record<number, number> = {}
  let sleeps = 0
  const $http = {
    send(req: { url: string; body: string }) {
      const layer = Number(/\/(\d+)\/query$/.exec(req.url)?.[1])
      const form = new URLSearchParams(req.body)
      calls.push({ layer, form })
      attempts[layer] = (attempts[layer] || 0) + 1
      const r = responders[layer]
      if (!r) return { statusCode: 200, json: { features: [] } }
      return r(form, attempts[layer])
    },
  }
  class ForbiddenError extends Error {}
  // eslint-disable-next-line no-new-func
  new Function(
    'routerAdd',
    'onRecordsListRequest',
    'onRecordViewRequest',
    '$http',
    'Record',
    'sleep',
    'ForbiddenError',
    HOOK,
  )(
    (_m: string, path: string, fn: (e: any) => any) => (routes[path] = fn),
    () => {},
    () => {},
    $http,
    class extends FakeRecord {
      constructor(col: { name: string }) {
        super(col.name)
      }
    },
    () => sleeps++,
    ForbiddenError,
  )
  return { route: routes['/backend/v1/zoning'], calls, sleeps: () => sleeps }
}

interface DbState {
  lands: FakeRecord[]
  geo_features: FakeRecord[]
  land_documents: FakeRecord[]
  land_zoning_queries: FakeRecord[]
}

function makeEvent(body: Json, opts: { role?: string; superuser?: boolean; db: DbState }) {
  const { db } = opts
  const out: { status?: number; body?: any } = {}
  const byId = (col: keyof DbState, id: string) => {
    const r = db[col].find((x) => x.id === id)
    if (!r) throw new Error('not found')
    return r
  }
  const e = {
    hasSuperuserAuth: () => !!opts.superuser,
    auth: opts.superuser
      ? null
      : new FakeRecord('users', { role: opts.role || 'gestor', name: 'Teste' }, 'user1'),
    requestInfo: () => ({ body }),
    json: (status: number, payload: any) => {
      out.status = status
      out.body = payload
      return payload
    },
    app: {
      findRecordById: (col: keyof DbState, id: string) => byId(col, id),
      findCollectionByNameOrId: (name: string) => ({ name }),
      save: (rec: FakeRecord) => {
        db[rec.collection as keyof DbState].push(rec)
      },
      findRecordsByFilter: (col: keyof DbState) =>
        db[col].filter((r) => r.data.land_id && r.data.geom_type === 'Polygon'),
      findFirstRecordByFilter: (col: keyof DbState, _f: string, p: { id: string }) => {
        const r = db[col].find(
          (x) =>
            x.data.land_id === p.id && ['ok', 'parcial', 'fora_cobertura'].includes(x.data.status),
        )
        if (!r) throw new Error('not found')
        return r
      },
    },
  }
  return { e, out }
}

// ---------------------------------------------------------------------------
// Geometrias de teste (centro de Londrina)
// ---------------------------------------------------------------------------
const rect = (w: number, s: number, e: number, n: number) => [
  [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ],
]
const polygon = (w: number, s: number, e: number, n: number) => ({
  type: 'Polygon',
  coordinates: rect(w, s, e, n),
})
// Terreno de ~100 m × ~100 m dentro da ZC-1 real
const TERRENO = polygon(-51.1633, -23.3108, -51.1623, -23.3099)

const zoneFeature = (zona: string, descricao: string, rings: number[][][]) => ({
  attributes: { ZONA: zona, DESCRICAO: descricao },
  geometry: { rings },
})
const ok = (features: any[]) => () => ({ statusCode: 200, json: { features } })

function freshDb(geometry: any = TERRENO): DbState {
  return {
    lands: [new FakeRecord('lands', { name: 'Terreno' }, 'land1')],
    geo_features: [
      new FakeRecord(
        'geo_features',
        { land_id: 'land1', geom_type: 'Polygon', geometry, label: 'Área 1' },
        'feat1',
      ),
    ],
    land_documents: [new FakeRecord('land_documents', { land_id: 'land1', title: 'a.kmz' }, 'doc1')],
    land_zoning_queries: [],
  }
}

function query(
  responders: Record<number, Responder>,
  db = freshDb(),
  body: Json = { action: 'query', land_id: 'land1', source: 'geo_feature', feature_id: 'feat1' },
  role = 'gestor',
) {
  const hook = loadHook(responders)
  const { e, out } = makeEvent(body, { role, db })
  hook.route(e)
  return { out, db, hook }
}

// ---------------------------------------------------------------------------
describe('cálculo de % da área', () => {
  test('terreno 100% dentro da ZC-1 real', () => {
    const { out } = query({ 0: () => ({ statusCode: 200, json: fixture('ippul-zoneamento-zc1.json') }) })
    expect(out.status).toBe(200)
    const q = out.body.query
    expect(q.status).toBe('ok')
    expect(q.result.zoneamento).toHaveLength(1)
    expect(q.result.zoneamento[0].zona).toBe('ZC-1')
    expect(q.result.zoneamento[0].percentual).toBeCloseTo(100, 0)
    expect(q.result.zoneamento[0].residual).toBe(false)
    // ~102 m × ~100 m
    expect(q.result.area_terreno_m2).toBeGreaterThan(9500)
    expect(q.result.area_terreno_m2).toBeLessThan(11000)
  })

  test('terreno dividido 70/30 entre duas zonas', () => {
    const cut = -51.1633 + 0.0007
    const { out } = query({
      0: ok([
        zoneFeature('ZR-3', 'Zona Residencial 3', rect(-51.17, -23.32, cut, -23.30)),
        zoneFeature('ZC-1', 'Zona Comercial 1', rect(cut, -23.32, -51.15, -23.30)),
      ]),
    })
    const z = out.body.query.result.zoneamento
    expect(z.map((x: any) => x.zona)).toEqual(['ZR-3', 'ZC-1'])
    expect(z[0].percentual).toBeCloseTo(70, 0)
    expect(z[1].percentual).toBeCloseTo(30, 0)
    expect(z[0].percentual + z[1].percentual).toBeCloseTo(100, 0)
  })

  test('resposta real com duas zonas: confere com cálculo independente (shapely)', () => {
    // Quadrado de 0,004° no centro de Londrina; referência calculada com
    // shapely em projeção de área igual: 181.244,4 m²; ZUM-2 82,47%; ZC-1 17,53%
    const { out } = query(
      { 0: () => ({ statusCode: 200, json: fixture('ippul-zoneamento-zc1-zum2.json') }) },
      freshDb(polygon(-51.17, -23.316, -51.166, -23.312)),
    )
    const r = out.body.query.result
    expect(r.area_terreno_m2).toBeCloseTo(181244.4, -1)
    expect(r.zoneamento.map((z: any) => [z.zona, z.percentual])).toEqual([
      ['ZUM-2', 82.47],
      ['ZC-1', 17.53],
    ])
  })

  test('faixa residual abaixo de 1% fica marcada', () => {
    const cut = -51.1623 - 0.000005 // ~0,5% da largura
    const { out } = query({
      0: ok([
        zoneFeature('ZR-3', 'Zona Residencial 3', rect(-51.17, -23.32, cut, -23.30)),
        zoneFeature('ZC-1', 'Zona Comercial 1', rect(cut, -23.32, -51.15, -23.30)),
      ]),
    })
    const z = out.body.query.result.zoneamento
    const zc = z.find((x: any) => x.zona === 'ZC-1')
    expect(zc.percentual).toBeLessThan(1)
    expect(zc.residual).toBe(true)
    expect(z[0].residual).toBe(false)
  })

  test('mesma zona em várias feições é somada', () => {
    const cut = -51.1628
    const { out } = query({
      0: ok([
        zoneFeature('ZR-3', 'Zona Residencial 3', rect(-51.17, -23.32, cut, -23.30)),
        zoneFeature('ZR-3', 'Zona Residencial 3', rect(cut, -23.32, -51.15, -23.30)),
      ]),
    })
    const z = out.body.query.result.zoneamento
    expect(z).toHaveLength(1)
    expect(z[0].percentual).toBeCloseTo(100, 0)
  })

  test('MultiPolygon: zona cobre só uma das partes', () => {
    const multi = {
      type: 'MultiPolygon',
      coordinates: [
        rect(-51.1633, -23.3108, -51.1628, -23.3104),
        rect(-51.1620, -23.3108, -51.1615, -23.3104),
      ],
    }
    const { out } = query(
      { 0: ok([zoneFeature('ZR-3', 'Zona Residencial 3', rect(-51.17, -23.32, -51.1624, -23.30))]) },
      freshDb(multi),
    )
    expect(out.body.query.result.zoneamento[0].percentual).toBeCloseTo(50, 0)
  })

  test('terreno com furo: área descontada', () => {
    const comFuro = {
      type: 'Polygon',
      coordinates: [...rect(-51.1633, -23.3108, -51.1623, -23.3099), ...rect(-51.1630, -23.3105, -51.1626, -23.3102)],
    }
    const { out } = query({ 0: () => ({ statusCode: 200, json: fixture('ippul-zoneamento-zc1.json') }) }, freshDb(comFuro))
    const r = out.body.query.result
    expect(r.area_terreno_m2).toBeLessThan(10500 - 1000)
    expect(r.zoneamento[0].percentual).toBeCloseTo(100, 0)
  })
})

describe('mapeamento das camadas', () => {
  test('macrozona, AEIS e incentivo da região central (respostas reais)', () => {
    const sae = fixture('ippul-macrozona-sae.json')
    sae.features[0].geometry = { rings: rect(-51.2, -23.4, -51.1, -23.2) }
    const { out } = query({
      0: () => ({ statusCode: 200, json: fixture('ippul-zoneamento-zc1.json') }),
      5: () => ({ statusCode: 200, json: sae }),
      1: () => ({ statusCode: 200, json: fixture('ippul-aeis.json') }),
      2: () => ({ statusCode: 200, json: fixture('ippul-incentivo-central.json') }),
    })
    const r = out.body.query.result
    expect(r.macrozona[0].sigla).toBe('SAE')
    expect(r.macrozona[0].nome).toBe('Setor de Atividades Especializadas')
    expect(r.macrozona[0].percentual).toBeCloseTo(100, 0)
    expect(r.macrozona[0].diretrizes_especificas_url).toContain('SAE.pdf')
    expect(r.aeis).toEqual([{ sigla: 'AEIS', lei: '13.905/2024', anexo: 'IV' }])
    expect(r.incentivo_regiao_central).toEqual(['Poligonal 1'])
    expect(r.setores_especiais).toEqual([])
    expect(r.camadas_com_erro).toEqual([])
  })

  test('envia só geometria ao IPPUL, por POST, com SR 4326', () => {
    const { hook } = query({})
    const first = hook.calls[0].form
    expect(first.get('inSR')).toBe('4326')
    expect(first.get('geometryType')).toBe('esriGeometryPolygon')
    const geom = JSON.parse(first.get('geometry') || '{}')
    expect(Object.keys(geom).sort()).toEqual(['rings', 'spatialReference'])
    expect(JSON.stringify(geom)).not.toContain('Terreno')
  })
})

describe('falhas', () => {
  test('camada 0 vazia → fora_cobertura', () => {
    const { out } = query({ 0: ok([]) })
    expect(out.body.query.status).toBe('fora_cobertura')
  })

  test('HTTP 500 na camada 0 (duas tentativas) → parcial, camada listada como erro', () => {
    const { out, hook } = query({ 0: () => ({ statusCode: 500, json: null }) })
    const q = out.body.query
    expect(q.status).toBe('parcial')
    expect(q.result.camadas_com_erro[0]).toMatchObject({ camada: 'zoneamento', erro: 'HTTP 500' })
    expect(q.result.zoneamento).toEqual([])
    expect(hook.calls.filter((c) => c.layer === 0)).toHaveLength(2)
  })

  test('falha na 1ª tentativa e sucesso na 2ª → ok', () => {
    const { out } = query({
      0: (_f, attempt) =>
        attempt === 1
          ? { statusCode: 503, json: null }
          : { statusCode: 200, json: fixture('ippul-zoneamento-zc1.json') },
    })
    expect(out.body.query.status).toBe('ok')
  })

  test('JSON com error do ArcGIS → camada com erro', () => {
    const { out } = query({
      0: ok([zoneFeature('ZC-1', 'x', rect(-51.2, -23.4, -51.1, -23.2))]),
      5: () => ({ statusCode: 200, json: { error: { code: 400, message: 'Invalid query' } } }),
    })
    const q = out.body.query
    expect(q.status).toBe('parcial')
    expect(q.result.camadas_com_erro[0].erro).toContain('Invalid query')
  })

  test('campo esperado sumiu → falha explícita da camada', () => {
    const { out } = query({
      0: ok([{ attributes: { SIGLA_NOVA: 'ZC-1' }, geometry: { rings: rect(-51.2, -23.4, -51.1, -23.2) } }]),
    })
    expect(out.body.query.status).toBe('parcial')
    expect(out.body.query.result.camadas_com_erro[0].erro).toContain('campo esperado ausente')
  })

  test('todas as camadas falham → erro gravado sem apagar a consulta anterior', () => {
    const db = freshDb()
    const anterior = new FakeRecord('land_zoning_queries', { land_id: 'land1', status: 'ok' }, 'old')
    db.land_zoning_queries.push(anterior)
    const fail = () => ({ statusCode: 500, json: null })
    const { out } = query({ 0: fail, 5: fail, 1: fail, 2: fail, 3: fail, 6: fail, 7: fail, 11: fail }, db)
    expect(out.body.query.status).toBe('erro')
    expect(db.land_zoning_queries).toHaveLength(2)
    expect(db.land_zoning_queries[0]).toBe(anterior)
  })
})

describe('validação do polígono', () => {
  const expect422 = (geometry: any, msg: string) => {
    const { out, db } = query({}, freshDb(geometry))
    expect(out.status).toBe(422)
    expect(out.body.message).toContain(msg)
    expect(db.land_zoning_queries).toHaveLength(0)
  }
  test('só ponto', () => expect422({ type: 'Point', coordinates: [-51.16, -23.31] }, 'Sem polígono'))
  test('auto-intersectante (gravata)', () =>
    expect422(
      {
        type: 'Polygon',
        coordinates: [
          [
            [-51.1633, -23.3108],
            [-51.1623, -23.3099],
            [-51.1623, -23.3108],
            [-51.1633, -23.3099],
            [-51.1633, -23.3108],
          ],
        ],
      },
      'auto-intersectante',
    ))
  test('fora do Brasil', () => expect422(polygon(2.35, 48.85, 2.36, 48.86), 'fora do Brasil'))
})

describe('permissões', () => {
  test('parceiro não consulta', () => {
    const { out } = query({}, freshDb(), undefined, 'parceiro')
    expect(out.status).toBe(403)
  })
  test('consulta (visualizador) não consulta', () => {
    const { out } = query({}, freshDb(), undefined, 'consulta')
    expect(out.status).toBe(403)
  })
  test('polígono de outro terreno é recusado', () => {
    const db = freshDb()
    db.geo_features[0].data.land_id = 'outro'
    const { out } = query({}, db)
    expect(out.status).toBe(400)
  })
  test('anexo: confere o terreno do documento', () => {
    const db = freshDb()
    db.land_documents[0].data.land_id = 'outro'
    const { out } = query(
      {},
      db,
      { action: 'query', land_id: 'land1', source: 'attachment', document_id: 'doc1', geometry: TERRENO },
    )
    expect(out.status).toBe(400)
  })
  test('backfill só para administrador', () => {
    const { out } = query({}, freshDb(), { action: 'backfill' }, 'gestor')
    expect(out.status).toBe(403)
  })
})

describe('backfill', () => {
  test('processa terrenos com um polígono e lista os que têm vários', () => {
    const db = freshDb()
    db.lands.push(new FakeRecord('lands', {}, 'land2'), new FakeRecord('lands', {}, 'land3'))
    db.geo_features.push(
      new FakeRecord('geo_features', { land_id: 'land2', geom_type: 'Polygon', geometry: TERRENO }, 'f2'),
      new FakeRecord('geo_features', { land_id: 'land3', geom_type: 'Polygon', geometry: TERRENO }, 'f3a'),
      new FakeRecord('geo_features', { land_id: 'land3', geom_type: 'Polygon', geometry: TERRENO }, 'f3b'),
    )
    const { out, hook } = query(
      { 0: () => ({ statusCode: 200, json: fixture('ippul-zoneamento-zc1.json') }) },
      db,
      { action: 'backfill', limit: 5 },
      'admin',
    )
    expect(out.status).toBe(200)
    expect(out.body.processados).toBe(2)
    expect(out.body.relatorio.ok).toBe(2)
    expect(out.body.varios_poligonos).toEqual(['land3'])
    expect(hook.sleeps()).toBe(1)
    // Segunda rodada: nada pendente
    const again = query({}, db, { action: 'backfill' }, 'admin')
    expect(again.out.body.processados).toBe(0)
  })
})
