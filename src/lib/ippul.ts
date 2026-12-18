// Serviço público de zoneamento do IPPUL (Prefeitura de Londrina) usado pela
// camada visual do mapa (imagem do endpoint /export, dado público). A consulta
// por polígono do terreno é feita só pelo servidor: ver
// pocketbase/hooks/zoning-ippul.pb.js (mesma URL, constante IPPUL.base).
export const IPPUL_MAPSERVER =
  'https://geo.londrina.pr.gov.br/server/rest/services/AAA_Zoneamento/Uso_e_Ocupa%C3%A7%C3%A3o_do_Solo__Vigente__IPPUL_GEO_PDML/MapServer'

export const IPPUL_ATTRIBUTION = 'Zoneamento: IPPUL / Prefeitura de Londrina'

/** Camadas exibíveis no mapa */
export const IPPUL_MAP_LAYERS = [
  { id: 0, label: 'Zoneamento 2024' },
  { id: 5, label: 'Macrozoneamento 2022' },
] as const

export type IppulMapLayerId = (typeof IPPUL_MAP_LAYERS)[number]['id']
