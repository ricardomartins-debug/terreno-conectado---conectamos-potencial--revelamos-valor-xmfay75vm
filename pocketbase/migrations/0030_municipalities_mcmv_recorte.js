/// <reference path="../pb_data/types.d.ts" />
// 0030 — Recorte e grupo regional do MCMV no município (Tabela de Municípios
// oficial: CO_RECORTE, CO_GRUPO_REGIONAL) e o período da tabela importada
// (CO_PERIODO, ex.: 20261116). Usados para aplicar os tetos novos das Faixas
// 1/2 do Voto CCFGTS 28/2026 a partir da vigência (src/lib/mcmvFaixa.ts).
// Migração aditiva: só acrescenta campos.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('municipalities')
    if (!col.fields.getByName('mcmv_recorte')) {
      col.fields.add(new TextField({ name: 'mcmv_recorte', max: 2 }))
    }
    if (!col.fields.getByName('mcmv_grupo')) {
      col.fields.add(new NumberField({ name: 'mcmv_grupo', onlyInt: true }))
    }
    if (!col.fields.getByName('mcmv_periodo')) {
      col.fields.add(new TextField({ name: 'mcmv_periodo', max: 8 }))
    }
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('municipalities')
    for (const f of ['mcmv_recorte', 'mcmv_grupo', 'mcmv_periodo']) {
      if (col.fields.getByName(f)) col.fields.removeByName(f)
    }
    app.save(col)
  },
)
