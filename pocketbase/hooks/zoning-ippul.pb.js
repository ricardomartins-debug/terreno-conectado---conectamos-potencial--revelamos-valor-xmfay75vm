// pocketbase/hooks/zoning-ippul.pb.js
// Consulta automática de zoneamento no IPPUL (Prefeitura de Londrina).
//
// - O polígono do terreno sai do servidor para o IPPUL SÓ como geometria
//   (sem nome, matrícula ou proprietário). O navegador nunca chama o IPPUL
//   para a consulta por polígono.
// - O % da área do terreno em cada zona é calculado AQUI, no servidor.
// - Nunca preencher lacuna em silêncio: camada que falhou vai para
//   camadas_com_erro ("Não foi possível consultar"), nunca como lista vazia.
// - Histórico imutável em land_zoning_queries (0031): consulta com erro não
//   apaga a última consulta válida.
//
// OBSERVAÇÃO DE ESCOPO (JSVM): toda a lógica fica inline no callback; funções e
// constantes top-level não existem em runtime. Por isso há UMA rota com três
// ações (query, backfill, identify) e a configuração do serviço fica num único
// lugar (IPPUL abaixo). O superusuário da plataforma é sempre liberado.

routerAdd('POST', '/backend/v1/zoning', (e) => {
  // ---------------------------------------------------------------------------
  // Configuração única do serviço do IPPUL (se a Prefeitura renomear o serviço
  // ou as camadas, ajustar só aqui; campos ausentes fazem a camada falhar).
  // ---------------------------------------------------------------------------
  const IPPUL = {
    fonte: 'IPPUL GEO PDML — Uso e Ocupação do Solo (Vigente)',
    base: 'https://geo.londrina.pr.gov.br/server/rest/services/AAA_Zoneamento/Uso_e_Ocupa%C3%A7%C3%A3o_do_Solo__Vigente__IPPUL_GEO_PDML/MapServer',
    timeoutSec: 10,
    layers: [
      { id: 0, key: 'zoneamento', fields: ['ZONA', 'DESCRICAO'], geometry: true },
      {
        id: 5,
        key: 'macrozona',
        fields: ['SIGLA', 'NOME', 'MACROZONA', 'DIRETRIZESGERAIS', 'DIRETRIZESESPECIFICAS'],
        geometry: true,
      },
      { id: 1, key: 'aeis', fields: ['SIGLA', 'LEI', 'ANEXO'], geometry: false },
      { id: 2, key: 'incentivo_regiao_central', fields: ['ZONA'], geometry: false },
      { id: 3, key: 'setores_especiais', fields: ['SETOR', 'QUADRA', 'LOTE'], geometry: false },
      { id: 6, key: 'aeu_ds', fields: ['ZONA'], geometry: false },
      { id: 7, key: 'eixos_comerciais_aeu_ds', fields: ['NOME'], geometry: false },
      {
        id: 11,
        key: 'eixos_expansao_industrial',
        fields: ['ZONA', 'DESCRICAO', 'RODOVIA'],
        geometry: false,
      },
    ],
    residualPct: 1, // interseção abaixo de 1% da área = faixa residual (borda)
    scanRows: 800, // faixas horizontais do cálculo de área
  }

  // ---------------------------------------------------------------------------
  // Autorização
  // ---------------------------------------------------------------------------
  const isSuper = e.hasSuperuserAuth()
  const auth = e.auth
  if (!isSuper && !auth) return e.json(401, { message: 'Não autorizado.' })
  const role = isSuper ? 'admin' : auth.getString('role')
  const isMaster = isSuper ? true : auth.getBool('is_master')
  const canQuery =
    isSuper || isMaster || role === 'admin' || role === 'gestor' || role === 'colaborador'
  const isAdmin = isSuper || isMaster || role === 'admin'

  const body = e.requestInfo().body || {}
  const action = String(body.action || 'query')

  // ---------------------------------------------------------------------------
  // Geometria
  // ---------------------------------------------------------------------------
  const rad = (d) => (d * Math.PI) / 180

  // GeoJSON Polygon/MultiPolygon (ou Feature) → lista de partes, cada uma com
  // anéis [[lng, lat], ...] fechados, sem altitude.
  const toParts = (g) => {
    if (!g) return null
    if (typeof g === 'string') {
      try {
        g = JSON.parse(g)
      } catch (_) {
        return null
      }
    }
    if (g.type === 'Feature') g = g.geometry
    if (!g || !g.type) return null
    let polys = null
    if (g.type === 'Polygon') polys = [g.coordinates]
    else if (g.type === 'MultiPolygon') polys = g.coordinates
    else return null
    const parts = []
    for (let p = 0; p < polys.length; p++) {
      const rings = []
      for (let r = 0; r < (polys[p] || []).length; r++) {
        const ring = []
        const src = polys[p][r] || []
        for (let k = 0; k < src.length; k++) {
          const c = src[k]
          if (!c || typeof c[0] !== 'number' || typeof c[1] !== 'number') return null
          ring.push([c[0], c[1]])
        }
        if (
          ring.length &&
          (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])
        ) {
          ring.push([ring[0][0], ring[0][1]])
        }
        rings.push(ring)
      }
      parts.push(rings)
    }
    return parts
  }

  // Validação do polígono do terreno. Retorna { ok, motivo, avisos }.
  const validate = (parts) => {
    const avisos = []
    if (!parts || !parts.length)
      return { ok: false, motivo: 'Sem polígono (só ponto ou linha, ou geometria vazia).' }
    let segCount = 0
    for (let p = 0; p < parts.length; p++) {
      if (!parts[p].length) return { ok: false, motivo: 'Polígono sem anéis.' }
      for (let r = 0; r < parts[p].length; r++) {
        const ring = parts[p][r]
        if (ring.length < 4)
          return { ok: false, motivo: 'Anel do polígono com menos de 3 vértices.' }
        for (let k = 0; k < ring.length; k++) {
          const lng = ring[k][0]
          const lat = ring[k][1]
          if (lng < -74.5 || lng > -28.5 || lat < -34.5 || lat > 5.5) {
            return { ok: false, motivo: 'Coordenadas fora do Brasil.' }
          }
        }
        segCount += ring.length - 1
      }
    }
    // Auto-interseção (cruzamento de arestas não adjacentes)
    if (segCount > 1500) {
      avisos.push('Auto-interseção não verificada: polígono com mais de 1.500 vértices.')
      return { ok: true, avisos: avisos }
    }
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    for (let p = 0; p < parts.length; p++) {
      const segs = []
      for (let r = 0; r < parts[p].length; r++) {
        const ring = parts[p][r]
        for (let k = 0; k < ring.length - 1; k++)
          segs.push([ring[k], ring[k + 1], r, k, ring.length - 1])
      }
      for (let i = 0; i < segs.length; i++) {
        for (let j = i + 1; j < segs.length; j++) {
          const s = segs[i]
          const t = segs[j]
          if (s[2] === t[2]) {
            const n = s[4]
            const d = Math.abs(s[3] - t[3])
            if (d === 1 || d === n - 1) continue // arestas vizinhas
          }
          const d1 = cross(s[0], s[1], t[0])
          const d2 = cross(s[0], s[1], t[1])
          const d3 = cross(t[0], t[1], s[0])
          const d4 = cross(t[0], t[1], s[1])
          if (
            ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
            ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
          ) {
            return { ok: false, motivo: 'Polígono auto-intersectante (arestas se cruzam).' }
          }
        }
      }
    }
    return { ok: true, avisos: avisos }
  }

  // Projeção local (metros) em torno da latitude do terreno, com os raios de
  // curvatura do elipsoide WGS84 nessa latitude (erro desprezível em terrenos)
  const makeProj = (lat0) => {
    const a = 6378137
    const e2 = 0.00669437999014
    const sin = Math.sin(rad(lat0))
    const w = 1 - e2 * sin * sin
    const kx = (a / Math.sqrt(w)) * Math.cos(rad(lat0)) // N·cos(φ0)
    const ky = (a * (1 - e2)) / Math.pow(w, 1.5) // M
    return (c) => [rad(c[0]) * kx, rad(c[1]) * ky]
  }

  const ringArea = (ring) => {
    let s = 0
    for (let k = 0; k < ring.length - 1; k++)
      s += ring[k][0] * ring[k + 1][1] - ring[k + 1][0] * ring[k][1]
    return s / 2
  }

  // Área (m²) pelas fórmulas de Gauss: 1º anel externo, demais furos
  const partsArea = (partsM) => {
    let total = 0
    for (let p = 0; p < partsM.length; p++) {
      for (let r = 0; r < partsM[p].length; r++) {
        const a = Math.abs(ringArea(partsM[p][r]))
        total += r === 0 ? a : -a
      }
    }
    return total
  }

  // Lista de arestas [x1, y1, x2, y2] de vários anéis
  const edgesOf = (rings) => {
    const out = []
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r]
      for (let k = 0; k < ring.length - 1; k++) {
        if (ring[k][1] !== ring[k + 1][1])
          out.push([ring[k][0], ring[k][1], ring[k + 1][0], ring[k + 1][1]])
      }
    }
    return out
  }

  // Intervalos de x "dentro" na linha y (regra par-ímpar)
  const intervalsAt = (edges, y) => {
    const xs = []
    for (let i = 0; i < edges.length; i++) {
      const ed = edges[i]
      const y1 = ed[1]
      const y2 = ed[3]
      if ((y1 <= y && y < y2) || (y2 <= y && y < y1)) {
        xs.push(ed[0] + ((y - y1) * (ed[2] - ed[0])) / (y2 - y1))
      }
    }
    xs.sort((a, b) => a - b)
    const iv = []
    for (let i = 0; i + 1 < xs.length; i += 2) iv.push([xs[i], xs[i + 1]])
    return iv
  }

  const overlap = (a, b) => {
    let i = 0
    let j = 0
    let len = 0
    while (i < a.length && j < b.length) {
      const lo = Math.max(a[i][0], b[j][0])
      const hi = Math.min(a[i][1], b[j][1])
      if (hi > lo) len += hi - lo
      if (a[i][1] < b[j][1]) i++
      else j++
    }
    return len
  }

  const lenOf = (iv) => {
    let s = 0
    for (let i = 0; i < iv.length; i++) s += iv[i][1] - iv[i][0]
    return s
  }

  // Prepara o terreno para o cálculo por faixas horizontais
  const prepareTerrain = (parts) => {
    let minLat = Infinity
    let maxLat = -Infinity
    for (let p = 0; p < parts.length; p++)
      for (let r = 0; r < parts[p].length; r++)
        for (let k = 0; k < parts[p][r].length; k++) {
          minLat = Math.min(minLat, parts[p][r][k][1])
          maxLat = Math.max(maxLat, parts[p][r][k][1])
        }
    const proj = makeProj((minLat + maxLat) / 2)
    const partsM = parts.map((rings) => rings.map((ring) => ring.map(proj)))
    const allRings = []
    for (let p = 0; p < partsM.length; p++)
      for (let r = 0; r < partsM[p].length; r++) allRings.push(partsM[p][r])
    const edges = edgesOf(allRings)
    let ymin = Infinity
    let ymax = -Infinity
    for (let i = 0; i < allRings.length; i++)
      for (let k = 0; k < allRings[i].length; k++) {
        ymin = Math.min(ymin, allRings[i][k][1])
        ymax = Math.max(ymax, allRings[i][k][1])
      }
    const n = IPPUL.scanRows
    const dy = (ymax - ymin) / n
    const rows = []
    let scanArea = 0
    for (let i = 0; i < n; i++) {
      const y = ymin + (i + 0.5) * dy
      const iv = intervalsAt(edges, y)
      rows.push({ y: y, iv: iv })
      scanArea += lenOf(iv) * dy
    }
    return {
      proj: proj,
      area: partsArea(partsM),
      scanArea: scanArea,
      rows: rows,
      dy: dy,
      ymin: ymin,
      ymax: ymax,
    }
  }

  // Área (m²) da interseção entre o terreno e uma feição Esri (rings em 4326)
  const intersectionArea = (terrain, esriRings) => {
    const ringsM = (esriRings || []).map((ring) => ring.map(terrain.proj))
    const all = edgesOf(ringsM)
    const edges = []
    for (let i = 0; i < all.length; i++) {
      const ed = all[i]
      if (Math.max(ed[1], ed[3]) >= terrain.ymin && Math.min(ed[1], ed[3]) <= terrain.ymax)
        edges.push(ed)
    }
    if (!edges.length || terrain.scanArea <= 0) return 0
    let inter = 0
    for (let i = 0; i < terrain.rows.length; i++) {
      const row = terrain.rows[i]
      if (!row.iv.length) continue
      inter += overlap(row.iv, intervalsAt(edges, row.y)) * terrain.dy
    }
    // Normaliza pela área exata do terreno (mesma base do percentual)
    return (inter / terrain.scanArea) * terrain.area
  }

  // Polígono Esri (anel externo horário, furos anti-horários)
  const toEsri = (parts) => {
    const rings = []
    for (let p = 0; p < parts.length; p++) {
      for (let r = 0; r < parts[p].length; r++) {
        const ring = parts[p][r].slice()
        const a = ringArea(ring)
        const wantCw = r === 0
        if ((wantCw && a > 0) || (!wantCw && a < 0)) ring.reverse()
        rings.push(ring)
      }
    }
    return { rings: rings, spatialReference: { wkid: 4326 } }
  }

  // ---------------------------------------------------------------------------
  // Chamada ao IPPUL (POST, timeout, 1 nova tentativa)
  // ---------------------------------------------------------------------------
  const queryLayer = (layer, geometryJson, geometryType, withGeometry) => {
    const form =
      'f=json' +
      '&geometry=' +
      encodeURIComponent(JSON.stringify(geometryJson)) +
      '&geometryType=' +
      geometryType +
      '&inSR=4326' +
      '&spatialRel=esriSpatialRelIntersects' +
      '&outFields=' +
      encodeURIComponent(layer.fields.join(',')) +
      '&returnGeometry=' +
      (withGeometry ? 'true' : 'false') +
      '&outSR=4326'
    let lastErr = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = $http.send({
          url: IPPUL.base + '/' + layer.id + '/query',
          method: 'POST',
          body: form,
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          timeout: IPPUL.timeoutSec,
        })
        if (res.statusCode !== 200) {
          lastErr = 'HTTP ' + res.statusCode
          continue
        }
        const data = res.json
        if (!data || typeof data !== 'object') {
          lastErr = 'resposta sem JSON'
          continue
        }
        if (data.error) {
          lastErr = 'erro do serviço: ' + (data.error.message || JSON.stringify(data.error))
          continue
        }
        const feats = Array.isArray(data.features) ? data.features : null
        if (!feats) {
          lastErr = 'resposta sem lista de feições'
          continue
        }
        // Campos esperados sumiram → falha explícita (serviço mudou)
        for (let i = 0; i < feats.length; i++) {
          const attrs = feats[i].attributes || {}
          for (let f = 0; f < layer.fields.length; f++) {
            if (!(layer.fields[f] in attrs)) {
              return { ok: false, erro: 'campo esperado ausente: ' + layer.fields[f] }
            }
          }
        }
        return { ok: true, features: feats, truncado: !!data.exceededTransferLimit }
      } catch (err) {
        lastErr = String((err && err.message) || err || 'falha de rede')
      }
    }
    return { ok: false, erro: lastErr || 'falha desconhecida' }
  }

  const txt = (v) => {
    const s = v === null || v === undefined ? '' : String(v).trim()
    return s
  }
  const round2 = (v) => Math.round(v * 100) / 100

  // ---------------------------------------------------------------------------
  // Consulta completa de um polígono → { status, result }
  // ---------------------------------------------------------------------------
  const runQuery = (parts, avisos) => {
    const terrain = prepareTerrain(parts)
    const esriGeom = toEsri(parts)
    const result = {
      fonte: IPPUL.fonte,
      servico_url: IPPUL.base,
      area_terreno_m2: round2(terrain.area),
      zoneamento: [],
      macrozona: [],
      aeis: [],
      incentivo_regiao_central: [],
      setores_especiais: [],
      aeu_ds: [],
      eixos_comerciais_aeu_ds: [],
      eixos_expansao_industrial: [],
      camadas_com_erro: [],
      avisos: avisos || [],
    }
    const failed = {}
    let anyOk = false

    for (let li = 0; li < IPPUL.layers.length; li++) {
      const layer = IPPUL.layers[li]
      const r = queryLayer(layer, esriGeom, 'esriGeometryPolygon', layer.geometry)
      if (!r.ok) {
        failed[layer.key] = true
        result.camadas_com_erro.push({ camada: layer.key, layer_id: layer.id, erro: r.erro })
        continue
      }
      anyOk = true
      if (r.truncado)
        result.avisos.push('Camada ' + layer.key + ': resposta truncada pelo limite do serviço.')
      const feats = r.features

      if (layer.key === 'zoneamento' || layer.key === 'macrozona') {
        const groupField = layer.key === 'zoneamento' ? 'ZONA' : 'SIGLA'
        const groups = {}
        const order = []
        for (let i = 0; i < feats.length; i++) {
          const a = feats[i].attributes || {}
          const key = txt(a[groupField]) || '(sem sigla)'
          if (!groups[key]) {
            groups[key] = { attrs: a, area: 0 }
            order.push(key)
          }
          const rings = feats[i].geometry && feats[i].geometry.rings
          groups[key].area += intersectionArea(terrain, rings)
        }
        const list = []
        for (let i = 0; i < order.length; i++) {
          const gk = order[i]
          const g = groups[gk]
          const pct = terrain.area > 0 ? (g.area / terrain.area) * 100 : 0
          if (layer.key === 'zoneamento') {
            list.push({
              zona: gk,
              descricao: txt(g.attrs.DESCRICAO),
              area_m2: round2(g.area),
              percentual: round2(pct),
              residual: pct < IPPUL.residualPct,
            })
          } else {
            list.push({
              sigla: gk,
              nome: txt(g.attrs.MACROZONA) || txt(g.attrs.NOME),
              area_m2: round2(g.area),
              percentual: round2(pct),
              residual: pct < IPPUL.residualPct,
              diretrizes_gerais_url: txt(g.attrs.DIRETRIZESGERAIS),
              diretrizes_especificas_url: txt(g.attrs.DIRETRIZESESPECIFICAS),
            })
          }
        }
        list.sort((x, y) => y.percentual - x.percentual)
        result[layer.key] = list
        continue
      }

      const seen = {}
      for (let i = 0; i < feats.length; i++) {
        const a = feats[i].attributes || {}
        let item = null
        if (layer.key === 'aeis')
          item = { sigla: txt(a.SIGLA), lei: txt(a.LEI), anexo: txt(a.ANEXO) }
        else if (layer.key === 'incentivo_regiao_central') item = txt(a.ZONA)
        else if (layer.key === 'setores_especiais')
          item = { setor: txt(a.SETOR), quadra: txt(a.QUADRA), lote: txt(a.LOTE) }
        else if (layer.key === 'aeu_ds') item = txt(a.ZONA)
        else if (layer.key === 'eixos_comerciais_aeu_ds') item = txt(a.NOME)
        else if (layer.key === 'eixos_expansao_industrial')
          item = { zona: txt(a.ZONA), descricao: txt(a.DESCRICAO), rodovia: txt(a.RODOVIA) }
        const sig = JSON.stringify(item)
        if (item !== null && item !== '' && !seen[sig]) {
          seen[sig] = true
          result[layer.key].push(item)
        }
      }
    }

    let status = 'ok'
    if (!anyOk) status = 'erro'
    else if (failed.zoneamento) status = 'parcial'
    else if (!result.zoneamento.length) status = 'fora_cobertura'
    else if (result.camadas_com_erro.length) status = 'parcial'
    return { status: status, result: result }
  }

  const saveQuery = (landId, out, meta) => {
    const col = e.app.findCollectionByNameOrId('land_zoning_queries')
    const rec = new Record(col)
    rec.set('land_id', landId)
    rec.set('status', out.status)
    rec.set('result', out.result || null)
    rec.set('polygon_source', meta.source || '')
    rec.set('polygon_ref', meta.ref || '')
    rec.set('polygon_label', meta.label || '')
    rec.set('error_message', out.error || '')
    if (!isSuper && auth) {
      rec.set('queried_by_id', auth.id)
      rec.set('queried_by_name', auth.getString('name') || auth.getString('email'))
    } else {
      rec.set('queried_by_name', 'Sistema')
    }
    e.app.save(rec)
    return rec
  }

  const recordJson = (rec) => ({
    id: rec.id,
    land_id: rec.getString('land_id'),
    status: rec.getString('status'),
    result: (() => {
      try {
        return JSON.parse(rec.getString('result') || 'null')
      } catch (_) {
        return null
      }
    })(),
    polygon_source: rec.getString('polygon_source'),
    polygon_ref: rec.getString('polygon_ref'),
    polygon_label: rec.getString('polygon_label'),
    error_message: rec.getString('error_message'),
    queried_by_name: rec.getString('queried_by_name'),
    created: rec.getString('created'),
  })

  // ---------------------------------------------------------------------------
  // Ação: identify (clique no mapa com a camada ligada) — ponto, dado público
  // ---------------------------------------------------------------------------
  if (action === 'identify') {
    const lat = Number(body.lat)
    const lng = Number(body.lng)
    if (!isFinite(lat) || !isFinite(lng)) return e.json(400, { message: 'Ponto inválido.' })
    const point = { x: lng, y: lat, spatialReference: { wkid: 4326 } }
    const zl = IPPUL.layers[0]
    const ml = IPPUL.layers[1]
    const z = queryLayer(zl, point, 'esriGeometryPoint', false)
    const m = queryLayer(ml, point, 'esriGeometryPoint', false)
    const za = z.ok && z.features.length ? z.features[0].attributes : null
    const ma = m.ok && m.features.length ? m.features[0].attributes : null
    return e.json(200, {
      zoneamento: z.ok
        ? za
          ? { zona: txt(za.ZONA), descricao: txt(za.DESCRICAO) }
          : null
        : undefined,
      macrozona: m.ok
        ? ma
          ? { sigla: txt(ma.SIGLA), nome: txt(ma.MACROZONA) || txt(ma.NOME) }
          : null
        : undefined,
      erro: !z.ok ? z.erro : !m.ok ? m.erro : '',
    })
  }

  // ---------------------------------------------------------------------------
  // Ação: query (um terreno)
  // ---------------------------------------------------------------------------
  if (action === 'query') {
    if (!canQuery) {
      return e.json(403, { message: 'Somente a equipe interna pode consultar o zoneamento.' })
    }
    const landId = String(body.land_id || '')
    let land = null
    try {
      land = e.app.findRecordById('lands', landId)
    } catch (_) {
      land = null
    }
    if (!land) return e.json(404, { message: 'Terreno não encontrado.' })

    const source = String(body.source || '')
    let geometry = null
    const meta = { source: source, ref: '', label: '' }
    if (source === 'geo_feature') {
      let feat = null
      try {
        feat = e.app.findRecordById('geo_features', String(body.feature_id || ''))
      } catch (_) {
        feat = null
      }
      if (!feat || feat.getString('land_id') !== landId) {
        return e.json(400, { message: 'Polígono não pertence a este terreno.' })
      }
      geometry = feat.getString('geometry')
      meta.ref = feat.id
      meta.label = feat.getString('label') || 'Área desenhada no mapa'
    } else if (source === 'attachment') {
      // KMZ/KML anexado à ficha: o arquivo é lido no navegador; aqui conferimos
      // que o anexo é deste terreno e validamos a geometria recebida.
      let doc = null
      try {
        doc = e.app.findRecordById('land_documents', String(body.document_id || ''))
      } catch (_) {
        doc = null
      }
      if (!doc || doc.getString('land_id') !== landId) {
        return e.json(400, { message: 'Anexo não pertence a este terreno.' })
      }
      geometry = body.geometry
      meta.ref = doc.id + '#' + String(Number(body.feature_index) || 0)
      meta.label = String(body.label || doc.getString('title') || 'Anexo').slice(0, 200)
    } else {
      return e.json(400, { message: 'Origem do polígono inválida.' })
    }

    const parts = toParts(geometry)
    const v = validate(parts)
    if (!v.ok) return e.json(422, { message: v.motivo })

    let out
    try {
      out = runQuery(parts, v.avisos)
    } catch (err) {
      out = { status: 'erro', result: null, error: String((err && err.message) || err) }
    }
    const rec = saveQuery(landId, out, meta)
    return e.json(200, { query: recordJson(rec) })
  }

  // ---------------------------------------------------------------------------
  // Ação: backfill (admin) — terrenos com UM polígono desenhado e sem consulta
  // válida. Sequencial, pausa de 1 s entre terrenos, lote pequeno por chamada.
  // ---------------------------------------------------------------------------
  if (action === 'backfill') {
    if (!isAdmin) return e.json(403, { message: 'Somente administradores.' })
    const limit = Math.max(1, Math.min(20, parseInt(String(body.limit || '5'), 10) || 5))
    // Terrenos já tentados nesta rodada com polígono inválido (o cliente devolve
    // a lista a cada chamada para não travar a fila neles)
    const skip = {}
    const skipIds = Array.isArray(body.skip_ids) ? body.skip_ids : []
    for (let i = 0; i < skipIds.length; i++) skip[String(skipIds[i])] = true

    const feats = e.app.findRecordsByFilter(
      'geo_features',
      "land_id != '' && geom_type = 'Polygon'",
      'created',
      5000,
      0,
    )
    const byLand = {}
    const landOrder = []
    for (let i = 0; i < feats.length; i++) {
      const lid = feats[i].getString('land_id')
      if (!byLand[lid]) {
        byLand[lid] = []
        landOrder.push(lid)
      }
      byLand[lid].push(feats[i])
    }

    const pending = []
    const multi = []
    for (let i = 0; i < landOrder.length; i++) {
      const lid = landOrder[i]
      let hasValid = false
      try {
        e.app.findFirstRecordByFilter(
          'land_zoning_queries',
          "land_id = {:id} && (status = 'ok' || status = 'parcial' || status = 'fora_cobertura')",
          { id: lid },
        )
        hasValid = true
      } catch (_) {
        hasValid = false
      }
      if (hasValid || skip[lid]) continue
      if (byLand[lid].length > 1) multi.push(lid)
      else pending.push(lid)
    }

    const report = { ok: 0, parcial: 0, fora_cobertura: 0, erro: 0, invalidos: [], erros: [] }
    const batch = pending.slice(0, limit)
    for (let i = 0; i < batch.length; i++) {
      const lid = batch[i]
      const feat = byLand[lid][0]
      const parts = toParts(feat.getString('geometry'))
      const v = validate(parts)
      if (!v.ok) {
        report.invalidos.push({ land_id: lid, motivo: v.motivo })
        continue
      }
      let out
      try {
        out = runQuery(parts, v.avisos)
      } catch (err) {
        out = { status: 'erro', result: null, error: String((err && err.message) || err) }
      }
      saveQuery(lid, out, {
        source: 'geo_feature',
        ref: feat.id,
        label: feat.getString('label') || 'Área desenhada no mapa',
      })
      report[out.status]++
      if (out.status === 'erro')
        report.erros.push({ land_id: lid, erro: out.error || 'nenhuma camada respondeu' })
      if (i < batch.length - 1) sleep(1000)
    }

    return e.json(200, {
      processados: batch.length,
      restantes: Math.max(0, pending.length - batch.length),
      varios_poligonos: multi,
      relatorio: report,
    })
  }

  return e.json(400, { message: 'Ação inválida.' })
})

// Listagem e leitura do histórico: parceiro vê só terrenos da própria carteira
// (mesma regra de geo_features em geo-map.pb.js).
onRecordsListRequest((e) => {
  const auth = e.auth
  if (!auth || auth.getString('role') !== 'parceiro' || auth.hasSuperuserAuth()) {
    return e.next()
  }
  let allowedIds = []
  try {
    let partnerRec = null
    try {
      partnerRec = e.app.findFirstRecordByData('partners', 'user_id', auth.id)
    } catch (_) {
      partnerRec = null
    }
    if (partnerRec && partnerRec.getBool('is_active')) {
      let allowedLandIds = []
      let allowedStages = []
      try {
        const rawLands = partnerRec.getString('allowed_land_ids')
        if (rawLands) allowedLandIds = JSON.parse(rawLands) || []
      } catch (_) {}
      try {
        const rawStages = partnerRec.getString('allowed_stages')
        if (rawStages) allowedStages = JSON.parse(rawStages) || []
      } catch (_) {}
      const effectiveSet = {}
      for (let i = 0; i < allowedLandIds.length; i++) {
        if (allowedLandIds[i]) effectiveSet[allowedLandIds[i]] = true
      }
      if (allowedStages.length > 0) {
        try {
          const stageFilters = allowedStages.map((s) => `stage_id = "${s}"`).join(' || ')
          const stageLands = e.app.findRecordsByFilter('lands', stageFilters, '', 500, 0)
          for (let j = 0; j < stageLands.length; j++) effectiveSet[stageLands[j].id] = true
        } catch (_) {}
      }
      allowedIds = Object.keys(effectiveSet)
    }
  } catch (_) {}
  const condition = allowedIds.length
    ? '(' + allowedIds.map((id) => `land_id = "${id}"`).join(' || ') + ')'
    : 'id = "__none__"'
  e.rowFilter =
    e.rowFilter && e.rowFilter.trim() !== '' ? `(${e.rowFilter}) && ${condition}` : condition
  return e.next()
}, 'land_zoning_queries')

onRecordViewRequest((e) => {
  const auth = e.auth
  if (!auth || auth.getString('role') !== 'parceiro' || auth.hasSuperuserAuth()) {
    return e.next()
  }
  const landId = e.record ? e.record.getString('land_id') : ''
  let allowed = false
  try {
    const partnerRec = e.app.findFirstRecordByData('partners', 'user_id', auth.id)
    if (partnerRec && partnerRec.getBool('is_active')) {
      let allowedLandIds = []
      let allowedStages = []
      try {
        allowedLandIds = JSON.parse(partnerRec.getString('allowed_land_ids') || '[]') || []
      } catch (_) {}
      try {
        allowedStages = JSON.parse(partnerRec.getString('allowed_stages') || '[]') || []
      } catch (_) {}
      if (allowedLandIds.indexOf(landId) >= 0) allowed = true
      if (!allowed && allowedStages.length) {
        try {
          const land = e.app.findRecordById('lands', landId)
          if (allowedStages.indexOf(land.getString('stage_id')) >= 0) allowed = true
        } catch (_) {}
      }
    }
  } catch (_) {}
  if (!allowed)
    throw new ForbiddenError('Consulta de zoneamento não liberada para seu perfil de parceiro.')
  return e.next()
}, 'land_zoning_queries')
