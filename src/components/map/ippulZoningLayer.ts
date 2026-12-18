// Camada de zoneamento do IPPUL desenhada como imagem do endpoint /export do
// MapServer, refeita a cada movimento do mapa. Fica num painel abaixo das
// geometrias e dos pins (zIndex 350 < overlayPane 400 < markerPane 600).
import type L from 'leaflet'
import { IPPUL_ATTRIBUTION, IPPUL_MAPSERVER, type IppulMapLayerId } from '@/lib/ippul'

const PANE = 'ippulZoningPane'

export interface IppulZoningLayerHandle {
  setLayer: (id: IppulMapLayerId) => void
  remove: () => void
}

export function addIppulZoningLayer(
  Lm: typeof L,
  map: L.Map,
  layerId: IppulMapLayerId,
  opacity = 0.5,
): IppulZoningLayerHandle {
  if (!map.getPane(PANE)) {
    const pane = map.createPane(PANE)
    pane.style.zIndex = '350'
    pane.style.pointerEvents = 'none'
  }
  let shown: L.ImageOverlay | null = null
  let pending: L.ImageOverlay | null = null
  let active = layerId

  const exportUrl = () => {
    const b = map.getBounds()
    const size = map.getSize()
    const params = new URLSearchParams({
      bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].join(','),
      bboxSR: '4326',
      imageSR: '3857',
      size: `${size.x},${size.y}`,
      format: 'png32',
      transparent: 'true',
      layers: `show:${active}`,
      dpi: '96',
      f: 'image',
    })
    return `${IPPUL_MAPSERVER}/export?${params.toString()}`
  }

  // Troca a imagem só quando a nova carrega (sem piscar); descarta pedidos
  // superados por um movimento mais novo.
  const refresh = () => {
    if (pending) map.removeLayer(pending)
    const next = Lm.imageOverlay(exportUrl(), map.getBounds(), {
      pane: PANE,
      opacity,
      attribution: IPPUL_ATTRIBUTION,
      interactive: false,
    })
    pending = next
    next.once('load', () => {
      if (pending !== next) return
      if (shown) map.removeLayer(shown)
      shown = next
      pending = null
    })
    next.once('error', () => {
      if (pending === next) pending = null
      map.removeLayer(next)
    })
    next.addTo(map)
  }

  map.on('moveend', refresh)
  refresh()

  return {
    setLayer: (id) => {
      active = id
      refresh()
    },
    remove: () => {
      map.off('moveend', refresh)
      map.eachLayer((l) => {
        if ((l as L.ImageOverlay).options?.pane === PANE) map.removeLayer(l)
      })
      shown = null
      pending = null
    },
  }
}
