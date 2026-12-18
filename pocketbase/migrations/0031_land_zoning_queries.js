/// <reference path="../pb_data/types.d.ts" />
// 0031 — Histórico das consultas de zoneamento do IPPUL (Londrina) por terreno.
//
// Cada consulta é um registro novo (histórico imutável): a consulta mais recente
// com status ok/parcial/fora_cobertura é a vigente; uma consulta com erro não
// apaga a anterior.
//
// Regras de acesso:
// - Leitura: qualquer usuário autenticado; o parceiro é filtrado pela própria
//   carteira em zoning-ippul.pb.js (mesma regra de geo_features/land_documents).
// - Criação/edição: ninguém pela API. Só o endpoint /backend/v1/zoning grava,
//   depois de checar a permissão e consultar o IPPUL.
// - Exclusão: só administradores.
migrate(
  (app) => {
    const landsId = app.findCollectionByNameOrId('lands').id
    const col = new Collection({
      name: 'land_zoning_queries',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null,
      updateRule: null,
      deleteRule:
        "@request.auth.id != '' && (@request.auth.role = 'admin' || @request.auth.is_master = true)",
      fields: [
        {
          name: 'land_id',
          type: 'relation',
          collectionId: landsId,
          maxSelect: 1,
          cascadeDelete: true,
          required: true,
        },
        {
          name: 'status',
          type: 'select',
          values: ['ok', 'parcial', 'fora_cobertura', 'erro'],
          maxSelect: 1,
          required: true,
        },
        { name: 'result', type: 'json', maxSize: 2000000 },
        {
          name: 'polygon_source',
          type: 'select',
          values: ['geo_feature', 'attachment'],
          maxSelect: 1,
        },
        { name: 'polygon_ref', type: 'text' },
        { name: 'polygon_label', type: 'text' },
        { name: 'error_message', type: 'text' },
        { name: 'queried_by_id', type: 'relation', collectionId: '_pb_users_auth_', maxSelect: 1 },
        { name: 'queried_by_name', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
      ],
      indexes: [
        'CREATE INDEX idx_land_zoning_queries_land ON land_zoning_queries (land_id, created)',
      ],
    })
    app.save(col)
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('land_zoning_queries'))
    } catch (_) {}
  },
)
