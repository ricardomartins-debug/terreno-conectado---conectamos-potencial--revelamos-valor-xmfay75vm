// pocketbase/hooks/municipalities.pb.js
// Base de municípios do Brasil — importação em lote via planilha do usuário.
//
// REGRA CRÍTICA DE SUPERUSUÁRIO: o superusuário da própria plataforma é o login usado
// pelo sistema de deploy/migrações da Skip Cloud. NENHUMA checagem aqui pode recusar
// um pedido dele (e.hasSuperuserAuth() sempre liberado), senão o deploy do próprio
// hook é revertido e o backend fica inacessível.
//
// ATENÇÃO DE ESCOPO: o JSVM do PocketBase executa callbacks em pools isoladas —
// TODA a lógica fica inline dentro de cada callback (sem funções top-level).
//
// Nenhum dado de município vive neste arquivo: os registros entram SOMENTE pelo
// endpoint /backend/v1/municipalities/import, chamado pela interface pelo usuário.

// Listagem paginada com busca/filtros (usada pela área Municípios e pelos autocompletes)
routerAdd('GET', '/backend/v1/municipalities/list', (e) => {
  // Superusuário da plataforma (deploy/migrações): sempre liberado
  if (!e.hasSuperuserAuth()) {
    const auth = e.auth
    if (!auth || auth.getString('role') === '') {
      return e.json(401, { message: 'Não autorizado.' })
    }
  }

  const q = e.requestInfo().query || {}
  const page = Math.max(1, parseInt(String(q.page || '1'), 10) || 1)
  const perPage = Math.min(200, Math.max(1, parseInt(String(q.perPage || '50'), 10) || 50))
  const search = String(q.search || '').trim()
  const uf = String(q.uf || '')
    .trim()
    .toUpperCase()
  const popMin = parseInt(String(q.popMin || ''), 10)
  const popMax = parseInt(String(q.popMax || ''), 10)

  let filter = 'id != ""'
  const params = {}
  if (search) {
    filter += ' && name ~ {:search}'
    params.search = search
  }
  if (uf) {
    filter += ' && uf = {:uf}'
    params.uf = uf
  }
  if (!isNaN(popMin)) {
    filter += ' && population >= {:popMin}'
    params.popMin = popMin
  }
  if (!isNaN(popMax)) {
    filter += ' && population <= {:popMax}'
    params.popMax = popMax
  }

  // A contagem exige expressão dbx (SQL): mesmos filtros da listagem, em forma de SQL
  let countSql = "id != ''"
  const countParams = {}
  if (search) {
    countSql += ' AND name LIKE {:search}'
    countParams.search = '%' + search + '%'
  }
  if (uf) {
    countSql += ' AND uf = {:uf}'
    countParams.uf = uf
  }
  if (!isNaN(popMin)) {
    countSql += ' AND population >= {:popMin}'
    countParams.popMin = popMin
  }
  if (!isNaN(popMax)) {
    countSql += ' AND population <= {:popMax}'
    countParams.popMax = popMax
  }

  const total = e.app.countRecords('municipalities', $dbx.exp(countSql, countParams))
  const records = e.app.findRecordsByFilter(
    'municipalities',
    filter,
    'name',
    perPage,
    (page - 1) * perPage,
    params,
  )

  const items = []
  for (const r of records) {
    items.push({
      id: r.id,
      name: r.getString('name'),
      uf: r.getString('uf'),
      population: r.getInt('population'),
      mcmv_faixa2_limit: r.getFloat('mcmv_faixa2_limit'),
      mcmv_faixa3_limit: r.getFloat('mcmv_faixa3_limit'),
      mcmv_faixa4_limit: r.getFloat('mcmv_faixa4_limit'),
      mcmv_recorte: r.getString('mcmv_recorte'),
      mcmv_grupo: r.getInt('mcmv_grupo'),
      mcmv_periodo: r.getString('mcmv_periodo'),
    })
  }

  return e.json(200, { page, perPage, total, items })
})

// Upsert em lote: município já existente (name + uf) é atualizado, não duplicado.
// Escrita restrita a Administradores (admin ou is_master).
routerAdd('POST', '/backend/v1/municipalities/import', (e) => {
  if (!e.hasSuperuserAuth()) {
    const auth = e.auth
    if (!auth) {
      return e.json(401, { message: 'Não autorizado.' })
    }
    const role = auth.getString('role')
    const isMaster = auth.getBool('is_master')
    if (role !== 'admin' && !isMaster) {
      return e.json(403, { message: 'Apenas Administradores podem importar municípios.' })
    }
  }

  const body = e.requestInfo().body || {}
  const items = Array.isArray(body.items) ? body.items : []
  // Teto MCMV Faixa 4 vem por linha da planilha oficial (VR_LIMITE_OP_ESPECIAIS_CLASSE_MEDIA);
  // R$ 600.000 só quando a linha não traz o valor (planilhas antigas sem a coluna).
  const faixa4Default = Number(body.mcmv_faixa4_limit) > 0 ? Number(body.mcmv_faixa4_limit) : 600000

  if (items.length === 0) {
    return e.json(400, { message: 'Nenhum município enviado para importação.' })
  }
  if (items.length > 2000) {
    return e.json(400, { message: 'Envie no máximo 2.000 municípios por lote.' })
  }

  const col = e.app.findCollectionByNameOrId('municipalities')

  let createdCount = 0
  let updatedCount = 0
  let errorCount = 0
  const errors = []

  for (let i = 0; i < items.length; i++) {
    const raw = items[i] || {}
    const name = String(raw.name || '').trim()
    const uf = String(raw.uf || '')
      .trim()
      .toUpperCase()
    const population = parseInt(String(raw.population || '0'), 10) || 0
    const faixa2 = Number(String(raw.mcmv_faixa2_limit || '0').replace(',', '.')) || 0
    const faixa3 = Number(String(raw.mcmv_faixa3_limit || '0').replace(',', '.')) || 0
    const faixa4 = Number(String(raw.mcmv_faixa4_limit || '0').replace(',', '.')) || faixa4Default
    // Recorte (A–D), grupo regional (1–4) e período (AAAAMMDD) da Tabela oficial;
    // vazios quando a planilha não traz as colunas.
    const recorteRaw = String(raw.mcmv_recorte || '')
      .trim()
      .toUpperCase()
    const recorte = /^[A-D]$/.test(recorteRaw) ? recorteRaw : ''
    const grupoRaw = parseInt(String(raw.mcmv_grupo || '0'), 10) || 0
    const grupo = grupoRaw >= 1 && grupoRaw <= 4 ? grupoRaw : 0
    const periodoRaw = String(raw.mcmv_periodo || '').trim()
    const periodo = /^\d{8}$/.test(periodoRaw) ? periodoRaw : ''

    if (!name || !uf || uf.length > 2) {
      errorCount++
      if (errors.length < 50) {
        errors.push({
          row: i + 1,
          name: name || '(sem nome)',
          message: 'Município ou UF ausente/inválido',
        })
      }
      continue
    }

    try {
      let existing = null
      try {
        existing = e.app.findFirstRecordByFilter('municipalities', 'name = {:name} && uf = {:uf}', {
          name: name,
          uf: uf,
        })
      } catch (_) {
        existing = null
      }

      if (existing) {
        existing.set('population', population)
        existing.set('mcmv_faixa2_limit', faixa2)
        existing.set('mcmv_faixa3_limit', faixa3)
        existing.set('mcmv_faixa4_limit', faixa4)
        existing.set('mcmv_recorte', recorte)
        existing.set('mcmv_grupo', grupo)
        existing.set('mcmv_periodo', periodo)
        e.app.save(existing)
        updatedCount++
      } else {
        const rec = new Record(col)
        rec.set('name', name)
        rec.set('uf', uf)
        rec.set('population', population)
        rec.set('mcmv_faixa2_limit', faixa2)
        rec.set('mcmv_faixa3_limit', faixa3)
        rec.set('mcmv_faixa4_limit', faixa4)
        rec.set('mcmv_recorte', recorte)
        rec.set('mcmv_grupo', grupo)
        rec.set('mcmv_periodo', periodo)
        e.app.save(rec)
        createdCount++
      }
    } catch (saveErr) {
      errorCount++
      if (errors.length < 50) {
        errors.push({
          row: i + 1,
          name: name,
          message: String(
            saveErr && saveErr.message ? saveErr.message : saveErr || 'Erro ao salvar',
          ),
        })
      }
    }
  }

  return e.json(200, {
    success: true,
    total: items.length,
    created: createdCount,
    updated: updatedCount,
    errors: errorCount,
    errorDetails: errors,
  })
})

// Diagnóstico: municípios cujo nome é puramente numérico (código IBGE lido na coluna errada).
// Somente Administradores (admin ou is_master); superusuário da plataforma sempre liberado.
routerAdd('GET', '/backend/v1/municipalities/invalid', (e) => {
  if (!e.hasSuperuserAuth()) {
    const auth = e.auth
    if (!auth || auth.getString('role') === '') {
      return e.json(401, { message: 'Não autorizado.' })
    }
    if (auth.getString('role') !== 'admin' && !auth.getBool('is_master')) {
      return e.json(403, { message: 'Apenas Administradores podem consultar registros inválidos.' })
    }
  }

  const all = e.app.findAllRecords('municipalities')
  const invalid = []
  for (const r of all) {
    const name = r.getString('name').trim()
    if (/^\d+$/.test(name)) {
      invalid.push({ id: r.id, name: name, uf: r.getString('uf') })
    }
  }

  return e.json(200, {
    total: all.length,
    count: invalid.length,
    items: invalid.slice(0, 200),
  })
})

// Remove SOMENTE municípios com nome puramente numérico (^\d+$). Nomes válidos não são tocados.
// Somente Administradores (admin ou is_master); superusuário da plataforma sempre liberado.
routerAdd('POST', '/backend/v1/municipalities/clean-invalid', (e) => {
  if (!e.hasSuperuserAuth()) {
    const auth = e.auth
    if (!auth || auth.getString('role') === '') {
      return e.json(401, { message: 'Não autorizado.' })
    }
    if (auth.getString('role') !== 'admin' && !auth.getBool('is_master')) {
      return e.json(403, { message: 'Apenas Administradores podem limpar registros inválidos.' })
    }
  }

  const all = e.app.findAllRecords('municipalities')
  let removed = 0
  let errorCount = 0
  for (const r of all) {
    const name = r.getString('name').trim()
    if (!/^\d+$/.test(name)) continue
    try {
      e.app.delete(r)
      removed++
    } catch (_) {
      errorCount++
    }
  }

  return e.json(200, { success: true, removed: removed, errors: errorCount })
})
