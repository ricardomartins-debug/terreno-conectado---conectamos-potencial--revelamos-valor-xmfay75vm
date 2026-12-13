/// <reference path="../pb_data/types.d.ts" />
// 0021 — Coleção "municipalities": base de municípios do Brasil carregada
// EXCLUSIVAMENTE pela importação do usuário na interface (Municípios › Importar
// Planilha). Nenhum dado de município é semeado aqui.
//
// Colunas: name (município), uf, population, mcmv_faixa2_limit, mcmv_faixa3_limit,
// mcmv_faixa4_limit (lido da planilha oficial, coluna VR_LIMITE_OP_ESPECIAIS_CLASSE_MEDIA).
//
// Regras de acesso:
// - Leitura: qualquer usuário autenticado (admin/gestor/colaborador/consulta/parceiro
//   precisam ler para os autocompletes dos cadastros);
// - Escrita: somente admin (ou acesso mãe), via regra de API. A importação em lote
//   também é feita por endpoint dedicado (municipalities.pb.js) restrito a admin.
migrate(
  (app) => {
    let col
    try {
      col = app.findCollectionByNameOrId('municipalities')
    } catch (_) {
      col = null
    }

    if (!col) {
      col = new Collection({
        name: 'municipalities',
        type: 'base',
        listRule: "@request.auth.id != ''",
        viewRule: "@request.auth.id != ''",
        createRule:
          "@request.auth.id != '' && (@request.auth.role = 'admin' || @request.auth.is_master = true)",
        updateRule:
          "@request.auth.id != '' && (@request.auth.role = 'admin' || @request.auth.is_master = true)",
        deleteRule:
          "@request.auth.id != '' && (@request.auth.role = 'admin' || @request.auth.is_master = true)",
        fields: [
          { name: 'name', type: 'text', required: true },
          { name: 'uf', type: 'text', required: true },
          { name: 'population', type: 'number', onlyInt: true },
          { name: 'mcmv_faixa2_limit', type: 'number' },
          { name: 'mcmv_faixa3_limit', type: 'number' },
          { name: 'mcmv_faixa4_limit', type: 'number' },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: [
          'CREATE UNIQUE INDEX idx_municipalities_name_uf ON municipalities (name, uf)',
          'CREATE INDEX idx_municipalities_uf ON municipalities (uf)',
          'CREATE INDEX idx_municipalities_population ON municipalities (population)',
        ],
      })
      app.save(col)
    } else {
      // Idempotente: garantir campos e regras se a coleção já existir
      const needed = [
        { name: 'population', type: 'number', onlyInt: true },
        { name: 'mcmv_faixa2_limit', type: 'number' },
        { name: 'mcmv_faixa3_limit', type: 'number' },
        { name: 'mcmv_faixa4_limit', type: 'number' },
      ]
      needed.forEach((f) => {
        if (!col.fields.getByName(f.name)) {
          col.fields.add(new NumberField({ name: f.name, onlyInt: !!f.onlyInt }))
        }
      })
      col.listRule = "@request.auth.id != ''"
      col.viewRule = "@request.auth.id != ''"
      col.createRule =
        "@request.auth.id != '' && (@request.auth.role = 'admin' || @request.auth.is_master = true)"
      col.updateRule =
        "@request.auth.id != '' && (@request.auth.role = 'admin' || @request.auth.is_master = true)"
      col.deleteRule =
        "@request.auth.id != '' && (@request.auth.role = 'admin' || @request.auth.is_master = true)"
      app.save(col)
    }
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('municipalities')
      if (col) app.delete(col)
    } catch (_) {}
  },
)
