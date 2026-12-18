// Tela "Mapa de Terrenos" — Leaflet + ESRI World Imagery / OSM, Geoman, importação KMZ
// e painel lateral flutuante. Tema escuro em tela cheia (satélite como fundo).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import { useAuth } from '@/contexts/AuthContext'
import type { Land, Stage } from '@/types/crm'
import type { GeoFeatureRecord, GeoFileRecord, PendingMapGeometry } from '@/types/geo'
import type { GeoMeasurement } from '@/lib/geoMeasure'
import { measureFeature } from '@/lib/geoMeasure'
import { exportToKml } from '@/services/geoImportExport'
import { cn } from '@/lib/utils'
import {
  Upload,
  X,
  Layers,
  FolderOpen,
  Maximize2,
  Minimize2,
  Plus,
  Satellite,
  Loader2,
} from 'lucide-react'
import { MapSidebar } from './MapSidebar'
import { addImportedFeature } from './geoLayers'
import { MapSearchBar } from './MapSearchBar'
import { duplicateLayer, type DrawLayerInfo } from './geoLayerUtils'
import { useGeoman } from './useGeoman'
import { SaveFeatureDialog } from './MeasurePanel'
import {
  parseLandGeometry,
  centroidOf,
  extractCoords,
  geoCache,
  geocodeLand,
  addMarker,
  escapeHtml,
  geoFileIdOf,
  safeParse,
} from './geoHelpers'
import { geoService } from '@/services/geoService'
import {
  loadGeoAttachmentsForLands,
  type LandGeoAttachment,
} from '@/services/landGeoDocumentsService'
import type { MapAttachedFileItem } from '@/types/geo'
import type { Development, DevelopmentSalesTable } from '@/types/market'
import {
  developmentsService,
  developmentSalesTablesService,
  computeDevelopmentPriceSummary,
  type DevelopmentPriceSummary,
} from '@/services/developmentService'
import { formatCurrency, formatCurrencyCompact, formatDeliveryDate } from '@/lib/formatters'
import { getDevelopmentCategoryColor } from '@/lib/developmentCategoryColors'
import { DevelopmentsMapLayerControl } from './DevelopmentsMapLayerControl'
import { saveDevelopmentPosition, type DragConfirmState } from './devMarkerDrag'
import { useRealtime } from '@/hooks/use-realtime'
import { buildRegionAverages, type RegionAverageMarker } from '@/services/regionAveragesService'
import { regionAvgIcon, regionAvgPopupHtml, REGION_AVG_MARKER_CLASS } from './RegionAvgMarkers'
import { RegionAvgControl } from './RegionAvgControl'
import { ZoningLayerControl } from './ZoningLayerControl'
import { addIppulZoningLayer, type IppulZoningLayerHandle } from './ippulZoningLayer'
import type { IppulMapLayerId } from '@/lib/ippul'
import { zoningService } from '@/services/zoningService'
import { useMcmvLimitsMap, municipalityKey } from '@/hooks/use-mcmv-limits'
import { classifyMcmvFaixa } from '@/lib/mcmvFaixa'
import { formatMcmvVigencia } from '@/components/market/McmvFaixaBadge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { MapPin } from 'lucide-react'
import 'leaflet/dist/leaflet.css'
import '@/styles/geoman.css'
import '@/styles/mapTheme.css'

interface MapViewFocusTarget {
  lat: number
  lng: number
  name?: string
  devId?: string
}

interface MapViewProps {
  lands: Land[]
  stages: Stage[]
  onSelectLand: (land: Land) => void
  onNavigateToLand?: (land: Land) => void
  onOpenNewLand: (geom: PendingMapGeometry) => void
  onSelectDevelopment?: (dev: Development) => void
  /** Alvo vindo da Inteligência de Mercado: centraliza e abre o popup do pin */
  focusTarget?: MapViewFocusTarget | null
  /** Chamado quando o foco foi aplicado (para o pai limpar o alvo) */
  onFocusTargetConsumed?: () => void
}

const DEFAULT_CENTER: [number, number] = [-15.7942, -47.8822] // Brasília
const DEFAULT_ZOOM = 4

// "34.341 m²" — metragem em m² para etiquetas do mapa
function fmtM2Label(totalArea?: number | string | null): string {
  const n = typeof totalArea === 'string' ? parseFloat(totalArea) : (totalArea ?? 0)
  if (!n || n <= 0) return ''
  return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} m²`
}

export function MapView({
  lands,
  stages,
  onSelectLand,
  onNavigateToLand,
  onOpenNewLand,
  onSelectDevelopment,
  focusTarget,
  onFocusTargetConsumed,
}: MapViewProps) {
  const { canEdit, isPartner, user, isMaster } = useAuth()
  const isAdminUser = !isPartner && (user?.role === 'admin' || isMaster)
  const canDraw = canEdit && !isPartner

  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const [mapReady, setMapReady] = useState(false)
  const [baseLayer, setBaseLayer] = useState<'satellite' | 'streets'>('satellite')
  const [fullscreen, setFullscreen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 768,
  )

  // Dados geográficos
  const [features, setFeatures] = useState<GeoFeatureRecord[]>([])
  const [files, setFiles] = useState<GeoFileRecord[]>([])
  const [attachments, setAttachments] = useState<LandGeoAttachment[]>([])
  const [importing, setImporting] = useState(false)
  const [importMsg, setImportMsg] = useState<string | null>(null)

  // Medida ativa / último desenho
  const [activeMeasure, setActiveMeasure] = useState<GeoMeasurement | null>(null)
  const [selectedDraw, setSelectedDraw] = useState<DrawLayerInfo | null>(null)
  const drawLayersRef = useRef<Map<number, DrawLayerInfo>>(new Map())

  // Camadas Leaflet
  const landLayersRef = useRef<Map<string, L.LayerGroup>>(new Map())
  const importLayersRef = useRef<Map<string, L.LayerGroup>>(new Map())
  const attachedLayersRef = useRef<Map<string, L.LayerGroup>>(new Map())
  const labelMarkersRef = useRef<Map<string, L.Marker>>(new Map())
  const devMarkersRef = useRef<Map<string, L.Marker>>(new Map())
  const regionAvgMarkersRef = useRef<Map<string, L.Marker>>(new Map())

  // Inteligência de Mercado / Empreendimentos no Mapa
  const [marketDevelopments, setMarketDevelopments] = useState<Development[]>([])
  const [marketTables, setMarketTables] = useState<DevelopmentSalesTable[]>([])
  const [showDevelopments, setShowDevelopments] = useState(true)
  const [showRegionAverages, setShowRegionAverages] = useState(true)
  // Camada de zoneamento do IPPUL (Londrina): desligada por padrão
  const [showZoning, setShowZoning] = useState(false)
  const [zoningLayerId, setZoningLayerId] = useState<IppulMapLayerId>(0)
  const zoningHandleRef = useRef<IppulZoningLayerHandle | null>(null)
  const [selectedDevCategory, setSelectedDevCategory] = useState<string>('all')

  // ---- Arraste do alfinete de empreendimento (correção de posição) ----
  // Só Admin/Gestor/Colaborador (não parceiro) podem arrastar e salvar.
  // Ao soltar, abre o diálogo "Confirmar alteração" (Sim salva, Não devolve
  // o pin à origem); enquanto o diálogo está aberto o pin fica parado onde
  // foi solto.
  const canDragDevPins = canDraw
  const [devDragConfirm, setDevDragConfirm] = useState<DragConfirmState | null>(null)

  // Confirma e persiste a posição arrastada (lat/lng do empreendimento — a
  // correção vale para todos os usuários e sobrevive ao recarregamento).
  const commitDevDrag = useCallback(async (state: DragConfirmState) => {
    setDevDragConfirm({ ...state, saving: true, error: null })
    try {
      await saveDevelopmentPosition(state.devId, state.lat, state.lng)
      setMarketDevelopments((prev) =>
        prev.map((d) => (d.id === state.devId ? { ...d, lat: state.lat, lng: state.lng } : d)),
      )
      setDevDragConfirm(null)
    } catch (err) {
      console.error('Falha ao salvar a posição do empreendimento:', err)
      setDevDragConfirm((prev) =>
        prev ? { ...prev, saving: false, error: 'Falha ao salvar. Tente novamente.' } : prev,
      )
    }
  }, [])

  // Desfaz o arraste: o pin volta imediatamente ao ponto salvo no banco e o
  // diálogo fecha, sem nenhuma gravação.
  const cancelDevDrag = useCallback((devId: string, origLat: number, origLng: number) => {
    const marker = devMarkersRef.current.get(devId)
    if (marker) marker.setLatLng([origLat, origLng])
    setDevDragConfirm(null)
  }, [])

  const onSelectLandRef = useRef(onSelectLand)
  onSelectLandRef.current = onSelectLand
  const onNavigateToLandRef = useRef(onNavigateToLand)
  onNavigateToLandRef.current = onNavigateToLand

  // Contagem exibida no botão "Terrenos (N)" e no painel (terrenos + desenhos/arquivos + anexos)
  const totalCount = lands.length + features.length + attachments.length

  const stageById = useMemo(() => {
    const m: Record<string, Stage> = {}
    for (const s of stages) m[s.id] = s
    return m
  }, [stages])

  const landById = useMemo(() => {
    const m = new Map<string, Land>()
    for (const l of lands) m.set(l.id, l)
    return m
  }, [lands])

  // ---- Inicialização do mapa ----
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    let cancelled = false
    void import('leaflet').then((Lmod) => {
      const Lm = ((Lmod as any).default ?? Lmod) as typeof L
      if (cancelled || !containerRef.current || mapRef.current) return
      const map = Lm.map(containerRef.current, {
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        zoomControl: false,
      })
      // Controles de zoom (+/−) no canto inferior direito
      if (map.zoomControl) map.removeControl(map.zoomControl)
      map.addControl(Lm.control.zoom({ position: 'bottomright' }))
      mapRef.current = map
      setMapReady(true)
      // Recalcula o tamanho após o layout assentar (evita tiles cinza/branco
      // quando o container termina de ganhar altura)
      map.invalidateSize()
      requestAnimationFrame(() => map.invalidateSize())
      setTimeout(() => map.invalidateSize(), 120)
    })
    return () => {
      cancelled = true
      mapRef.current?.remove()
      mapRef.current = null
      setMapReady(false)
    }
  }, [])

  // ---- Camada de zoneamento do IPPUL + zona do ponto clicado ----
  useEffect(() => {
    const map = mapRef.current
    if (!mapReady || !map || !showZoning) return
    let cancelled = false
    let onClick: ((ev: L.LeafletMouseEvent) => void) | null = null
    void import('leaflet').then((Lmod) => {
      const Lm = ((Lmod as any).default ?? Lmod) as typeof L
      if (cancelled) return
      zoningHandleRef.current = addIppulZoningLayer(Lm, map, zoningLayerId)
      onClick = (ev) => {
        // Não interfere no desenho/medição
        if ((map as any).pm?.globalDrawModeEnabled?.()) return
        const popup = Lm.popup()
          .setLatLng(ev.latlng)
          .setContent('<div style="font-size:12px">Consultando zoneamento…</div>')
          .openOn(map)
        zoningService
          .identify(ev.latlng.lat, ev.latlng.lng)
          .then((r) => {
            const esc = (t: string) =>
              t.replace(
                /[&<>"]/g,
                (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
              )
            const zona =
              r.zoneamento === undefined
                ? 'Não foi possível consultar'
                : r.zoneamento
                  ? `${r.zoneamento.zona} · ${r.zoneamento.descricao || 'Não informado'}`
                  : 'Fora da cobertura do IPPUL (Londrina)'
            const macro =
              r.macrozona === undefined
                ? 'Não foi possível consultar'
                : r.macrozona
                  ? `${r.macrozona.sigla} · ${r.macrozona.nome || 'Não informado'}`
                  : 'Não informado'
            popup.setContent(
              `<div style="font-size:12px;line-height:1.5"><strong>Zona:</strong> ${esc(zona)}<br/><strong>Macrozona:</strong> ${esc(macro)}<div style="font-size:10px;color:#8c8c8c;margin-top:4px">IPPUL / Prefeitura de Londrina — informativo</div></div>`,
            )
          })
          .catch(() =>
            popup.setContent('<div style="font-size:12px">Não foi possível consultar agora.</div>'),
          )
      }
      map.on('click', onClick)
    })
    return () => {
      cancelled = true
      if (onClick) map.off('click', onClick)
      zoningHandleRef.current?.remove()
      zoningHandleRef.current = null
    }
  }, [mapReady, showZoning, zoningLayerId])

  // ---- Recalcular tamanho ao voltar para a aba (remount) / redimensionamento ----
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    // Em remount, o container pode ainda não ter o tamanho final
    map.invalidateSize()
    const t1 = setTimeout(() => map.invalidateSize(), 60)
    const t2 = setTimeout(() => map.invalidateSize(), 250)
    // Alterações de viewport (sidebar colapsando, tela cheia, rotação)
    const onResize = () => map.invalidateSize()
    window.addEventListener('resize', onResize)
    let ro: ResizeObserver | undefined
    const el = map.getContainer()
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onResize)
      ro.observe(el)
    }
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
      window.removeEventListener('resize', onResize)
      ro?.disconnect()
    }
  }, [mapReady])

  // ---- Troca de camada base (satélite ESRI / ruas OSM) ----
  useEffect(() => {
    const map = mapRef.current as any
    if (!map || !mapReady) return
    void import('leaflet').then((Lmod) => {
      const Lm = ((Lmod as any).default ?? Lmod) as typeof L
      map._baseLayers = map._baseLayers || {}
      const cache = map._baseLayers
      if (!cache.satellite) {
        cache.satellite = Lm.tileLayer(
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          { maxZoom: 19, maxNativeZoom: 19, attribution: 'Esri, Maxar, Earthstar Geographics' },
        )
        cache.streets = Lm.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '© OpenStreetMap contributors',
        })
      }
      map.eachLayer((l: any) => {
        if (l instanceof Lm.TileLayer) map.removeLayer(l)
      })
      cache[baseLayer].addTo(map)
    })
  }, [baseLayer, mapReady])

  // ---- Carregar geometrias, arquivos do banco e anexos de ficha ----
  const reloadGeo = useCallback(async () => {
    try {
      const [f, fl] = await Promise.all([geoService.features.listAll(), geoService.files.listAll()])
      setFeatures(f)
      setFiles(fl)
    } catch (e) {
      console.error('Falha ao carregar dados geográficos:', e)
    }
  }, [])

  const reloadAttachments = useCallback(async () => {
    try {
      const landIds = lands.map((l) => l.id)
      const list = await loadGeoAttachmentsForLands(landIds)
      setAttachments(list)
    } catch (e) {
      console.error('Falha ao carregar anexos geográficos de fichas:', e)
    }
  }, [lands])

  useEffect(() => {
    void reloadGeo()
  }, [reloadGeo])

  useEffect(() => {
    void reloadAttachments()
  }, [reloadAttachments])

  // Carrega empreendimentos e tabelas de vendas para plotagem de inteligência de mercado
  useEffect(() => {
    let active = true
    void Promise.all([developmentsService.listAll(), developmentSalesTablesService.listAll()])
      .then(([devs, tables]) => {
        if (!active) return
        setMarketDevelopments(devs)
        setMarketTables(tables)
      })
      .catch((err) => {
        console.warn('Não foi possível carregar empreendimentos no mapa:', err)
      })
    return () => {
      active = false
    }
  }, [])

  // Escuta evento customizado disparado ao criar/excluir anexos na ficha
  useEffect(() => {
    const handler = () => {
      void reloadAttachments()
    }
    window.addEventListener('land-documents-changed', handler)
    return () => window.removeEventListener('land-documents-changed', handler)
  }, [reloadAttachments])

  // ---- Renderizar terrenos no mapa ----
  useEffect(() => {
    const map = mapRef.current as any as import('leaflet').Map | null
    if (!map || !mapReady) return
    void import('leaflet').then((Lmod) => {
      const Lm = ((Lmod as any).default ?? Lmod) as typeof L
      for (const [, group] of landLayersRef.current) map.removeLayer(group)
      landLayersRef.current.clear()
      for (const [, mk] of labelMarkersRef.current) map.removeLayer(mk)
      labelMarkersRef.current.clear()

      for (const land of lands) {
        const stage = stageById[land.stage_id]
        const color = stage?.color || '#3b82f6'
        const group = Lm.layerGroup()

        const geometry = parseLandGeometry(land)
        if (geometry) {
          const geoLayer = Lm.geoJSON(geometry as any, {
            style: () => ({ color, fillColor: color, fillOpacity: 0.25, weight: 2 }),
            pointToLayer: (_f, latlng) =>
              Lm.circleMarker(latlng, { radius: 8, color, fillColor: color, fillOpacity: 0.6 }),
          })
          group.addLayer(geoLayer)
          // Etiqueta central: nome + metragem (m²) em texto branco com sombra
          const center = centroidOf(geometry)
          if (center) {
            const m2 = fmtM2Label(land.total_area)
            const mk = Lm.marker(center, {
              icon: Lm.divIcon({
                className: '',
                html: `<div class="land-label"><strong>${escapeHtml(land.name)}</strong>${
                  m2 ? `<span>${m2}</span>` : ''
                }</div>`,
              }),
              interactive: false,
              keyboard: false,
            })
            labelMarkersRef.current.set(land.id, mk)
            group.addLayer(mk)
          }
          // Clique no polígono abre popup com ação de ir para o card ou abrir a ficha
          const areaStr = fmtM2Label(land.total_area)
          const popupHtml = `
            <div style="padding:12px 14px; min-width:210px; font-family:sans-serif;">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:6px;">
                <span style="font-family:monospace; font-size:10px; font-weight:700; color:#93c5fd; background:rgba(59,130,246,0.18); padding:2px 6px; border-radius:4px; border:1px solid rgba(59,130,246,0.3);">${escapeHtml(land.code || 'TRN')}</span>
                ${stage ? `<span style="font-size:10px; font-weight:600; color:${color};">${escapeHtml(stage.name)}</span>` : ''}
              </div>
              <div style="font-weight:700; font-size:13px; color:#ffffff; line-height:1.3; margin-bottom:4px;">${escapeHtml(land.name)}</div>
              <div style="font-size:11px; color:#94a3b8; margin-bottom:10px;">
                ${areaStr ? `Área: <strong style="color:#e2e8f0;">${areaStr}</strong>` : ''}
                ${land.city ? `${areaStr ? ' • ' : ''}${escapeHtml(land.city)}${land.state ? `/${escapeHtml(land.state)}` : ''}` : ''}
              </div>
              <div style="display:flex; flex-direction:column; gap:6px;">
                <button id="btn-popup-land-card-${land.id}" type="button" style="display:flex; align-items:center; justify-content:center; gap:6px; width:100%; background:#2563eb; color:#ffffff; border:none; border-radius:6px; padding:6px 10px; font-size:11px; font-weight:600; cursor:pointer;">
                  <span>Ir para o card no painel</span>
                  <span style="font-size:12px;">→</span>
                </button>
                <button id="btn-popup-land-sheet-${land.id}" type="button" style="display:flex; align-items:center; justify-content:center; gap:6px; width:100%; background:rgba(255,255,255,0.08); color:#cbd5e1; border:1px solid rgba(255,255,255,0.12); border-radius:6px; padding:5px 10px; font-size:11px; font-weight:500; cursor:pointer;">
                  <span>Abrir ficha completa</span>
                </button>
              </div>
            </div>
          `
          geoLayer.bindPopup(popupHtml, {
            className: 'land-map-popup',
            offset: [0, -5],
          })
          geoLayer.on('popupopen', () => {
            const btnCard = document.getElementById(`btn-popup-land-card-${land.id}`)
            if (btnCard) {
              btnCard.onclick = (e) => {
                e.stopPropagation()
                map.closePopup()
                if (onNavigateToLandRef.current) {
                  onNavigateToLandRef.current(land)
                } else {
                  onSelectLandRef.current(land)
                }
              }
            }
            const btnSheet = document.getElementById(`btn-popup-land-sheet-${land.id}`)
            if (btnSheet) {
              btnSheet.onclick = (e) => {
                e.stopPropagation()
                map.closePopup()
                onSelectLandRef.current(land)
              }
            }
          })
        } else {
          // Sem geometria: marcador geocodificado pelo endereço (cache local)
          const key = `${land.address || ''}|${land.city || ''}`
          const cached = geoCache.get(key)
          const handleOpenDetails = () => onSelectLandRef.current(land)
          const handleNavigate = () => {
            if (onNavigateToLandRef.current) {
              onNavigateToLandRef.current(land)
            } else {
              onSelectLandRef.current(land)
            }
          }

          if (cached) {
            addMarker(
              Lm,
              group,
              land,
              cached,
              color,
              handleOpenDetails,
              handleNavigate,
              stage?.name,
            )
          } else if (key !== '|') {
            void geocodeLand(land).then((pos) => {
              if (pos && mapRef.current) {
                geoCache.set(key, pos)
                addMarker(
                  Lm,
                  group,
                  land,
                  pos,
                  color,
                  handleOpenDetails,
                  handleNavigate,
                  stage?.name,
                )
              }
            })
          }
        }
        group.addTo(map)
        landLayersRef.current.set(land.id, group)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lands, stages, mapReady])

  // ---- Desenho (Geoman) ----
  const { layersRef: geomanLayers } = useGeoman({
    map: (mapRef.current as any) && mapReady ? (mapRef.current as any) : null,
    onCreate: (info) => {
      setActiveMeasure(info.measurement)
      setSelectedDraw(info)
      drawLayersRef.current.set(info.layerId, info)
      attachMeasureTooltip(info)
    },
    onEdit: (info) => {
      setActiveMeasure(info.measurement)
      drawLayersRef.current.set(info.layerId, info)
      if (selectedDraw?.layerId === info.layerId) setSelectedDraw(info)
      attachMeasureTooltip(info)
    },
    onDelete: (layerId) => {
      drawLayersRef.current.delete(layerId)
      if (selectedDraw?.layerId === layerId) {
        setActiveMeasure(null)
        setSelectedDraw(null)
      }
    },
  })
  void geomanLayers

  // Etiqueta de medida permanente sobre o desenho (texto branco com sombra)
  function attachMeasureTooltip(info: DrawLayerInfo) {
    const layer = info.layer as any
    if (layer?.bindTooltip && info.measurement.label) {
      layer.unbindTooltip?.()
      layer.bindTooltip(info.measurement.label, {
        permanent: true,
        direction: 'center',
        className: 'draw-measure-label',
      })
    }
  }

  // ---- Salvar desenho como área delimitada de um terreno ----
  const [saveDialog, setSaveDialog] = useState<{ open: boolean; info: DrawLayerInfo | null }>({
    open: false,
    info: null,
  })
  const [savingFeature, setSavingFeature] = useState(false)

  // O PocketBase só aceita Polygon/LineString/Point no campo geom_type
  function normalizeGeomType(t: string): 'Polygon' | 'LineString' | 'Point' {
    if (t === 'Polygon' || t === 'LineString' || t === 'Point') return t
    if (t.startsWith('MultiPolygon')) return 'Polygon'
    if (t.startsWith('MultiLineString')) return 'LineString'
    return 'Point'
  }

  const handleSaveAsFeature = async (landId: string, label: string) => {
    const info = saveDialog.info
    if (!info || !landId) return
    try {
      setSavingFeature(true)
      const saved = await geoService.features.create({
        land_id: landId,
        geom_type: normalizeGeomType(info.feature.geometry.type),
        geometry: info.feature.geometry,
        label,
        area_sqm: info.measurement.area_sqm || null,
        perimeter_m: info.measurement.perimeter_m || info.measurement.line_length_m || null,
        source: 'draw',
        properties: { segments: info.measurement.segments },
      })
      setSaveDialog({ open: false, info: null })
      void reloadGeo()
      // Polígono novo do terreno: consulta o zoneamento do IPPUL em segundo plano
      const gt = info.feature.geometry.type
      if (gt === 'Polygon' || gt === 'MultiPolygon') {
        zoningService
          .query(landId, { source: 'geo_feature', feature_id: saved.id, label })
          .catch((err) => console.warn('Consulta de zoneamento não concluída:', err))
      }
    } catch (e: any) {
      console.error(e)
      setImportMsg(`Falha ao salvar a área delimitada: ${e?.message || e}`)
    } finally {
      setSavingFeature(false)
    }
  }

  // ---- Importar arquivo (KML/KMZ/GeoJSON) ----
  const handleFileImport = async (file: File) => {
    setImporting(true)
    setImportMsg(null)
    try {
      const mod = await import('@/services/geoImportExport')
      const parsed = await mod.parseGeoFile(file)
      if (!parsed.collection.features.length) {
        setImportMsg('Nenhum elemento geográfico encontrado no arquivo.')
        setImporting(false)
        return
      }
      // Cria o registro do arquivo: geojson (obrigatório) + o arquivo original como upload
      const formData = new FormData()
      formData.append('name', file.name)
      formData.append('source_format', parsed.type)
      formData.append('feature_count', String(parsed.collection.features.length))
      formData.append('is_visible', 'true')
      formData.append(
        'geojson',
        JSON.stringify({ type: 'FeatureCollection', features: parsed.collection.features }),
      )
      if (parsed.type !== 'geojson') {
        formData.append('file', file, file.name)
      }
      const record = await geoService.files.create(formData)
      // Cria as features vinculadas ao arquivo importado
      const created: GeoFeatureRecord[] = []
      for (const f of parsed.collection.features) {
        const m = measureFeature(f as Feature<Geometry>)
        const rec = await geoService.features.create({
          geom_type: normalizeGeomType(f.geometry.type),
          geometry: f.geometry,
          label: (f.properties?.name as string) || undefined,
          area_sqm: m.area_sqm || null,
          perimeter_m: m.perimeter_m || m.line_length_m || null,
          source: 'import',
          properties: {
            ...(f.properties || {}),
            geo_file_id: record.id,
          },
          notes: `Arquivo: ${file.name}`,
        })
        created.push(rec)
      }
      setFiles((prev) => [record, ...prev])
      setFeatures((prev) => [...prev, ...created])
      setImportMsg(`${parsed.collection.features.length} elemento(s) importado(s) de ${file.name}.`)
      fitToFeatures(parsed.collection)
    } catch (e: any) {
      console.error(e)
      setImportMsg(`Falha na importação: ${e?.message || e}`)
    } finally {
      setImporting(false)
    }
  }

  const fitToFeatures = (fc: FeatureCollection) => {
    const map = mapRef.current as any
    if (!map) return
    void import('leaflet').then((Lmod) => {
      const Lm = ((Lmod as any).default ?? Lmod) as typeof L
      const gj = Lm.geoJSON(fc as any)
      const bounds = gj.getBounds()
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [40, 40] })
    })
  }

  // ---- Renderizar features importadas (por arquivo) e áreas salvas ----
  useEffect(() => {
    const map = mapRef.current as any
    if (!map || !mapReady) return
    void import('leaflet').then((Lmod) => {
      const Lm = ((Lmod as any).default ?? Lmod) as typeof L
      for (const [, g] of importLayersRef.current) map.removeLayer(g)
      importLayersRef.current.clear()

      // Arquivos importados: agrupa features por properties.geo_file_id
      const byFile = new Map<string, GeoFeatureRecord[]>()
      for (const f of features) {
        const fileId = geoFileIdOf(f)
        if (!fileId) continue
        const list = byFile.get(fileId) || []
        list.push(f)
        byFile.set(fileId, list)
      }
      for (const fileRec of files) {
        if (!fileRec.is_visible) continue
        const list = byFile.get(fileRec.id) || []
        if (!list.length) continue
        const group = Lm.layerGroup()
        for (const f of list) {
          const geom = safeParse(f.geometry)
          if (!geom) continue
          addImportedFeature(
            map,
            { type: 'Feature', properties: {}, geometry: geom },
            {
              layerGroup: group,
              label: featureLabel(f),
            },
          )
        }
        group.addTo(map)
        importLayersRef.current.set(fileRec.id, group)
      }

      // Áreas delimitadas salvas (sem arquivo de origem)
      for (const f of features) {
        if (geoFileIdOf(f)) continue
        const key = `feat:${f.id}`
        const geom = safeParse(f.geometry)
        if (!geom) continue
        const group = Lm.layerGroup()
        const linkedLand = f.land_id ? landById.get(f.land_id) : undefined
        const linkedStage = linkedLand?.stage_id ? stageById[linkedLand.stage_id] : undefined
        const featColor = linkedStage?.color || '#10b981'
        addImportedFeature(
          map,
          { type: 'Feature', properties: {}, geometry: geom },
          {
            layerGroup: group,
            label: featureLabel(f),
            style: {
              color: featColor,
              fillColor: featColor,
              fillOpacity: 0.28,
              weight: 2.5,
            },
          },
        )
        group.addTo(map)
        importLayersRef.current.set(key, group)
      }

      // ---- Camadas de arquivos anexados às fichas de terrenos (KML/KMZ/GeoJSON) ----
      for (const [, grp] of attachedLayersRef.current) map.removeLayer(grp)
      attachedLayersRef.current.clear()

      for (const att of attachments) {
        const land = lands.find((l) => l.id === att.landId)
        const stage = land?.stage_id ? stageById[land.stage_id] : undefined
        const color = stage?.color || '#3b82f6'
        const stageName = stage?.name || 'Sem etapa'
        const group = Lm.layerGroup()

        for (const feat of att.features) {
          const geom = feat.geometry
          if (!geom) continue

          const featLabel = feat.label && feat.label !== 'Elemento' ? feat.label : att.fileName
          const areaLabel = feat.areaSqm
            ? ` • ${Math.round(feat.areaSqm).toLocaleString('pt-BR')} m²`
            : ''
          const fullLabel = `${featLabel}${areaLabel}`

          const popupHtml = `
            <div style="padding:12px 14px; min-width:220px; font-family:sans-serif;">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:6px;">
                <span style="font-family:monospace; font-size:10px; font-weight:700; color:#93c5fd; background:rgba(59,130,246,0.18); padding:2px 6px; border-radius:4px; border:1px solid rgba(59,130,246,0.3);">${escapeHtml(land?.code || 'TRN')}</span>
                <span style="font-size:10px; font-weight:600; color:${color};">${escapeHtml(stageName)}</span>
              </div>
              <div style="font-weight:700; font-size:13px; color:#ffffff; line-height:1.3; margin-bottom:2px;">${escapeHtml(land?.name || 'Terreno')}</div>
              <div style="font-size:11px; color:#94a3b8; margin-bottom:8px;">
                Origem: <strong style="color:#e2e8f0;">${escapeHtml(att.fileName)}</strong>
                ${feat.areaSqm ? `<br>Área: <strong style="color:#e2e8f0;">${Math.round(feat.areaSqm).toLocaleString('pt-BR')} m²</strong>` : ''}
              </div>
              <div style="display:flex; flex-direction:column; gap:6px;">
                <button id="btn-popup-att-card-${att.documentId}" type="button" style="display:flex; align-items:center; justify-content:center; gap:6px; width:100%; background:#2563eb; color:#ffffff; border:none; border-radius:6px; padding:6px 10px; font-size:11px; font-weight:600; cursor:pointer;">
                  <span>Ir para o card no painel</span>
                  <span style="font-size:12px;">→</span>
                </button>
                <button id="btn-popup-att-sheet-${att.documentId}" type="button" style="display:flex; align-items:center; justify-content:center; gap:6px; width:100%; background:rgba(255,255,255,0.08); color:#cbd5e1; border:1px solid rgba(255,255,255,0.12); border-radius:6px; padding:5px 10px; font-size:11px; font-weight:500; cursor:pointer;">
                  <span>Abrir ficha completa</span>
                </button>
              </div>
            </div>
          `

          addImportedFeature(
            map,
            { type: 'Feature', properties: {}, geometry: geom },
            {
              layerGroup: group,
              label: fullLabel,
              style: {
                color,
                fillColor: color,
                fillOpacity: 0.28,
                weight: 2.5,
              },
              customPopupHtml: popupHtml,
              onPopupOpen: () => {
                const btnCard = document.getElementById(`btn-popup-att-card-${att.documentId}`)
                if (btnCard && land) {
                  btnCard.onclick = (e) => {
                    e.stopPropagation()
                    map.closePopup()
                    if (onNavigateToLandRef.current) {
                      onNavigateToLandRef.current(land)
                    } else {
                      onSelectLandRef.current(land)
                    }
                  }
                }
                const btnSheet = document.getElementById(`btn-popup-att-sheet-${att.documentId}`)
                if (btnSheet && land) {
                  btnSheet.onclick = (e) => {
                    e.stopPropagation()
                    map.closePopup()
                    onSelectLandRef.current(land)
                  }
                }
              },
            },
          )
        }

        group.addTo(map)
        attachedLayersRef.current.set(att.documentId, group)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [features, files, attachments, lands, stages, mapReady])

  // Mapa de categorias por empreendimento para filtragem
  const devCategoriesMap = useMemo(() => {
    const map = new Map<string, Set<string>>()
    marketTables.forEach((t) => {
      const set = map.get(t.development_id) || new Set<string>()
      t.units_data?.forEach((u) => {
        if (u.category?.trim()) set.add(u.category.trim())
      })
      map.set(t.development_id, set)
    })
    return map
  }, [marketTables])

  // Resumo de preços por empreendimento (versão vigente) — mesmo cálculo da análise
  const devPriceSummaryMap = useMemo(() => {
    const map = new Map<string, DevelopmentPriceSummary | null>()
    const byDev = new Map<string, DevelopmentSalesTable[]>()
    for (const t of marketTables) {
      const arr = byDev.get(t.development_id) || []
      arr.push(t)
      byDev.set(t.development_id, arr)
    }
    byDev.forEach((tables, devId) => {
      map.set(devId, computeDevelopmentPriceSummary(tables))
    })
    return map
  }, [marketTables])

  // Tetos MCMV dos municípios dos empreendimentos (enquadramento pelo preço médio)
  const mcmvLimits = useMcmvLimitsMap(marketDevelopments)

  // Categoria de produto principal do empreendimento (mais frequente na versão vigente)
  const devMainCategoryMap = useMemo(() => {
    const map = new Map<string, string>()
    devPriceSummaryMap.forEach((summary, devId) => {
      const latest = summary?.latestTable
      if (!latest) return
      const counts = new Map<string, number>()
      let best = ''
      let bestCount = 0
      for (const u of latest.units_data || []) {
        const cat = u.category?.trim()
        if (!cat) continue
        counts.set(cat, (counts.get(cat) || 0) + 1)
        if (counts.get(cat)! > bestCount) {
          best = cat
          bestCount = counts.get(cat)!
        }
      }
      if (best) map.set(devId, best)
    })
    return map
  }, [devPriceSummaryMap])

  // Todas as categorias presentes em empreendimentos
  const allDevCategories = useMemo(() => {
    const set = new Set<string>()
    marketTables.forEach((t) => {
      t.units_data?.forEach((u) => {
        if (u.category?.trim()) set.add(u.category.trim())
      })
    })
    return Array.from(set).sort()
  }, [marketTables])

  // ---- Média de R$/m² por Região + Categoria (marcos no mapa) ----
  // Recalculado automaticamente quando empreendimentos ou tabelas mudam.
  const regionAverages = useMemo(
    () => buildRegionAverages(marketDevelopments, marketTables),
    [marketDevelopments, marketTables],
  )

  // Atualização automática: assina alterações nos dados de origem dos marcos
  // (região, posição e tabelas de vendas) e recarrega sem ação manual.
  useRealtime('developments', () => {
    void developmentsService
      .listAll()
      .then(setMarketDevelopments)
      .catch(() => {})
  })
  useRealtime('development_sales_tables', () => {
    void developmentSalesTablesService
      .listAll()
      .then(setMarketTables)
      .catch(() => {})
  })

  // ---- Renderizar marcadores de Empreendimentos (Inteligência de Mercado) ----
  useEffect(() => {
    const map = mapRef.current as any as import('leaflet').Map | null
    if (!map || !mapReady) return

    void import('leaflet').then((Lmod) => {
      const Lm = ((Lmod as any).default ?? Lmod) as typeof L

      // Remove marcadores anteriores de empreendimentos
      for (const [, mk] of devMarkersRef.current) {
        map.removeLayer(mk)
      }
      devMarkersRef.current.clear()

      if (!showDevelopments) return

      // Filtra por categoria caso uma tenha sido selecionada
      const filteredDevs = marketDevelopments.filter((d) => {
        if (!d.lat || !d.lng) return false
        if (selectedDevCategory === 'all') return true
        const cats = devCategoriesMap.get(d.id)
        return cats?.has(selectedDevCategory) ?? false
      })

      for (const dev of filteredDevs) {
        if (!dev.lat || !dev.lng) continue

        // Categoria principal do empreendimento → cor do pin (mesmo mapeamento
        // dos badges e do dropdown de categoria)
        const cats = Array.from(devCategoriesMap.get(dev.id) || [])
        const mainCategory = devMainCategoryMap.get(dev.id) || cats[0] || ''
        const devCategoryColor = getDevelopmentCategoryColor(mainCategory)

        // Resumo de preços (versão vigente) — mesmo cálculo da Análise de Mercado
        const priceSummary = devPriceSummaryMap.get(dev.id) ?? null
        // Última tabela com mais de 90 dias: fora dos cálculos (selo "vencida")
        const isStaleTable = !!priceSummary?.isStale
        const hasPrice = (priceSummary?.tableCount ?? 0) > 0 && !isStaleTable
        const badgeText = hasPrice
          ? priceSummary!.tableAvgSqm > 0
            ? `${Math.round(priceSummary!.tableAvgSqm).toLocaleString('pt-BR')}\u00A0R$/m²`
            : formatCurrencyCompact(priceSummary!.tableAvg)
          : isStaleTable
            ? 'tabela vencida'
            : 'sem tabela'

        // Ícone customizado de empreendimento: pin com badge de R$/m².
        // Área de clique maior que o visual: o wrapper tem pointer-events:none
        // e um disco invisível (pointer-events:auto) centralizado no círculo
        // amplia o alvo sem roubar clique da área ao redor (bolha/círculo da
        // inteligência de mercado). O pin fica ACIMA do marco de média
        // (zIndexOffset 600 > 300), então o elemento clicado é sempre o visível.
        const devIcon = Lm.divIcon({
          className: 'dev-marker-icon',
          iconSize: [44, 46],
          iconAnchor: [22, 46],
          popupAnchor: [0, -38],
          html: `
            <div style="position:relative; width:44px; height:46px; display:flex; align-items:flex-end; justify-content:center; cursor:pointer; pointer-events:none;">
              <div style="position:absolute; left:3px; top:2px; width:38px; height:38px; border-radius:9999px; pointer-events:auto;"></div>
              <div style="position:relative; width:36px; height:42px; display:flex; flex-direction:column; align-items:center;">
              ${
                hasPrice
                  ? `<div style="position:absolute; bottom:100%; left:50%; transform:translateX(-50%); margin-bottom:8px; white-space:nowrap; background:#FFFFFF; color:#B4552D; border:1.5px solid #B4552D; border-radius:9999px; padding:2px 8px; font-size:10px; font-weight:700; font-family:monospace; box-shadow:0 2px 8px rgba(28,28,28,0.15); pointer-events:none;">${escapeHtml(badgeText)}</div>`
                  : ''
              }
              <div style="width:34px; height:34px; border-radius:50%; background:${devCategoryColor}; border:2.5px solid #ffffff; box-shadow:0 4px 12px rgba(0,0,0,0.25); display:flex; align-items:center; justify-content:center; color:#ffffff; font-weight:bold; transition:transform 0.15s ease; pointer-events:auto;">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="4" y="2" width="16" height="20" rx="2" ry="2"></rect>
                  <line x1="9" y1="22" x2="9" y2="22.01"></line>
                  <line x1="15" y1="22" x2="15" y2="22.01"></line>
                  <line x1="8" y1="6" x2="8" y2="6.01"></line>
                  <line x1="12" y1="6" x2="12" y2="6.01"></line>
                  <line x1="16" y1="6" x2="16" y2="6.01"></line>
                  <line x1="8" y1="10" x2="8" y2="10.01"></line>
                  <line x1="12" y1="10" x2="12" y2="10.01"></line>
                  <line x1="16" y1="10" x2="16" y2="10.01"></line>
                  <line x1="8" y1="14" x2="8" y2="14.01"></line>
                  <line x1="12" y1="14" x2="12" y2="14.01"></line>
                  <line x1="16" y1="14" x2="16" y2="14.01"></line>
                </svg>
              </div>
              <div style="width:0; height:0; border-left:6px solid transparent; border-right:6px solid transparent; border-top:8px solid ${devCategoryColor}; margin-top:-2px; pointer-events:auto;"></div>
              </div>
            </div>
          `,
        })

        const marker = Lm.marker([dev.lat, dev.lng], {
          icon: devIcon,
          draggable: canDragDevPins,
          autoPan: true,
          zIndexOffset: 600,
        })

        // Arraste do alfinete (Admin/Gestor/Colaborador): nada muda até
        // confirmar no diálogo aberto ao soltar o pin.
        if (canDragDevPins) {
          const origLat = dev.lat as number
          const origLng = dev.lng as number
          marker.on('dragstart', () => {
            marker.closePopup()
          })
          // Ao soltar: abre o diálogo de confirmação com o nome e a nova
          // posição; o pin permanece onde foi solto até o usuário decidir.
          marker.on('dragend', () => {
            const p = marker.getLatLng()
            setDevDragConfirm({
              devId: dev.id,
              devName: dev.name,
              origLat,
              origLng,
              lat: p.lat,
              lng: p.lng,
              saving: false,
              error: null,
            })
          })
        }

        const stageLabelMap: Record<string, string> = {
          futuro_lancamento: 'Futuro Lançamento',
          lancamento: 'Lançamento',
          em_obras: 'Em Obras',
          pronto: 'Pronto p/ Morar',
        }
        const stageName = stageLabelMap[dev.stage] || 'Lançamento'

        // Faixa e médias para o popup (versão vigente; ignorar unidades sem preço)
        const fmtBrl = (v: number) => formatCurrency(v)
        const fmtSqm = (v: number) =>
          v > 0 ? `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} R$/m²` : '—'

        // Metragens das unidades da versão vigente
        const fmtAreaNumber = (n: number) =>
          `${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m²`

        const latestUnits = priceSummary?.latestTable?.units_data || []
        const validUnitsWithArea = latestUnits.filter((u) => {
          const area =
            typeof u.private_area === 'number' ? u.private_area : parseFloat(String(u.private_area))
          return !isNaN(area) && area > 0
        })

        // Agrupamento por metragem distinta (chave arredondada em 2 casas decimais)
        const areaGroups = new Map<
          number,
          { area: number; count: number; typologies: Map<string, number> }
        >()
        for (const u of validUnitsWithArea) {
          const rawArea =
            typeof u.private_area === 'number' ? u.private_area : parseFloat(String(u.private_area))
          const roundedArea = Math.round(rawArea * 100) / 100
          const entry = areaGroups.get(roundedArea) || {
            area: roundedArea,
            count: 0,
            typologies: new Map<string, number>(),
          }
          entry.count += 1
          const typo = u.typology?.trim()
          if (typo) {
            entry.typologies.set(typo, (entry.typologies.get(typo) || 0) + 1)
          }
          areaGroups.set(roundedArea, entry)
        }

        const distinctAreas = Array.from(areaGroups.values()).sort((a, b) => a.area - b.area)

        let areasHtml = ''
        if (distinctAreas.length === 1) {
          // Apenas uma metragem para todo o empreendimento
          const single = distinctAreas[0]
          const dominantTypo = Array.from(single.typologies.entries()).sort(
            (a, b) => b[1] - a[1],
          )[0]
          const typoSuffix = dominantTypo
            ? ` <span style="color:#8c8c8c; font-weight:normal;">(${escapeHtml(dominantTypo[0])})</span>`
            : ''
          areasHtml = `
            <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:11px; color:#595959;">
              <span>Metragem:</span>
              <strong style="color:#1C1C1C;">${escapeHtml(fmtAreaNumber(single.area))}${typoSuffix}</strong>
            </div>
          `
        } else if (distinctAreas.length > 1) {
          // Múltiplas metragens distintas: listar todas com destaque pt-BR
          const itemsList = distinctAreas
            .map((item) => {
              const dominantTypo = Array.from(item.typologies.entries()).sort(
                (a, b) => b[1] - a[1],
              )[0]
              const typoLabel = dominantTypo
                ? ` <span style="color:#8c8c8c; font-weight:400; font-size:10px;">(${escapeHtml(dominantTypo[0])})</span>`
                : ''
              return `<span style="white-space:nowrap; font-weight:600; color:#1C1C1C;">${escapeHtml(fmtAreaNumber(item.area))}${typoLabel}</span>`
            })
            .join(' <span style="color:#8c8c8c; font-weight:bold;">·</span> ')

          areasHtml = `
            <div style="display:flex; flex-direction:column; gap:2px; font-size:11px; color:#595959;">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                <span>Metragens:</span>
                <span style="font-size:10px; color:#8c8c8c;">(${distinctAreas.length} opções)</span>
              </div>
              <div style="line-height:1.45; word-break:break-word; color:#1C1C1C; background:rgba(28,28,28,0.03); border:1px solid rgba(28,28,28,0.06); border-radius:4px; padding:3px 6px;">
                ${itemsList}
              </div>
            </div>
          `
        }

        // Datas de lançamento e previsão de entrega (linhas omitidas quando sem dado)
        const launchLabel = dev.launch_year ? `Lançamento: ${dev.launch_year}` : ''
        const deliveryLabel = dev.delivery_date?.trim()
          ? `Entrega prevista: ${formatDeliveryDate(dev.delivery_date)}`
          : ''
        const datesHtml = [launchLabel, deliveryLabel]
          .filter(Boolean)
          .map(
            (label) =>
              `<div style="display:flex; align-items:center; gap:6px; font-size:11px; color:#595959;">
                <span style="font-weight:600; color:#1C1C1C;">${escapeHtml(label)}</span>
              </div>`,
          )
          .join('')

        const rangeHtml = hasPrice
          ? `<div style="display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:11px; color:#595959;">
              <span>Faixa de tabela:</span>
              <strong style="color:#1C1C1C;">${escapeHtml(fmtBrl(priceSummary!.tableMin))} – ${escapeHtml(fmtBrl(priceSummary!.tableMax))}</strong>
            </div>
            <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:11px; color:#595959;">
              <span>Valor médio:</span>
              <strong style="color:#B4552D;">${escapeHtml(fmtBrl(priceSummary!.tableAvg))}</strong>
              <span style="color:#8c8c8c;">(${priceSummary!.tableCount} un.)</span>
            </div>
            <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:11px; color:#595959;">
              <span>R$/m² médio:</span>
              <strong style="color:#B4552D;">${escapeHtml(fmtSqm(priceSummary!.tableAvgSqm))}</strong>
            </div>
            ${areasHtml}`
          : isStaleTable
            ? `${areasHtml}<div style="font-size:11px; color:#B45309; font-style:italic;">tabela vencida (${escapeHtml(
                priceSummary!.tableAgeDays !== null
                  ? `${priceSummary!.tableAgeDays} dias`
                  : 'sem data',
              )}): fora das médias e do MCMV</div>`
            : areasHtml
              ? `${areasHtml}<div style="font-size:11px; color:#8c8c8c; font-style:italic;">sem tabela de preços</div>`
              : `<div style="font-size:11px; color:#8c8c8c; font-style:italic;">sem tabela</div>`

        // Enquadramento MCMV: SEMPRE pelo preço médio × teto do município
        const mcmv = hasPrice
          ? classifyMcmvFaixa(
              priceSummary!.tableAvg,
              mcmvLimits.get(municipalityKey(dev.city, dev.state)),
            )
          : null
        const mcmvHtml = mcmv
          ? `<div style="display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:11px; color:#595959;">
              <span>Enquadramento MCMV:</span>
              <strong style="color:#1C1C1C;">${escapeHtml(
                mcmv.faixa === 'Acima do MCMV'
                  ? 'acima do teto'
                  : `${mcmv.faixa} (teto ${fmtBrl(mcmv.teto)})`,
              )}</strong>
            </div>${
              mcmv.mudancaPrevista
                ? `<div style="font-size:10px; color:#8c8c8c;">${escapeHtml(
                    `A partir de ${formatMcmvVigencia(mcmv.mudancaPrevista.vigencia)} (Voto 28/2026): ${
                      mcmv.mudancaPrevista.faixa === 'Acima do MCMV'
                        ? 'acima do teto'
                        : `${mcmv.mudancaPrevista.faixa}, teto ${fmtBrl(mcmv.mudancaPrevista.teto)}`
                    }`,
                  )}</div>`
                : ''
            }`
          : ''

        const popupHtml = `
          <div style="padding:12px 14px; min-width:230px; font-family:sans-serif; background:#FFFFFF; color:#1C1C1C; border-radius:12px; border:1px solid rgba(28,28,28,0.12); box-shadow:0 8px 24px rgba(28,28,28,0.12);">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:6px;">
              <span style="font-family:monospace; font-size:10px; font-weight:700; color:#B4552D; background:rgba(180,85,45,0.1); padding:2px 6px; border-radius:4px; border:1px solid rgba(180,85,45,0.25);">
                EMPREENDIMENTO
              </span>
              <span style="font-size:10px; font-weight:600; color:#595959;">${escapeHtml(stageName)}</span>
            </div>
            <div style="font-weight:700; font-size:14px; color:#1C1C1C; line-height:1.3; margin-bottom:3px;">
              ${escapeHtml(dev.name)}
            </div>
            <div style="font-size:11px; color:#595959; margin-bottom:4px;">
              ${dev.builder ? `Construtora: <strong style="color:#1C1C1C;">${escapeHtml(dev.builder)}</strong><br>` : ''}
              ${dev.neighborhood ? `${escapeHtml(dev.neighborhood)}, ` : ''}${escapeHtml(dev.city || '')}
            </div>
            ${
              mainCategory
                ? `<div style="font-size:10px; color:${devCategoryColor}; margin-bottom:6px; background:${devCategoryColor}14; padding:3px 6px; border-radius:4px; border:1px solid ${devCategoryColor}40;">
                    Categoria: ${escapeHtml(mainCategory)}
                  </div>`
                : ''
            }
            ${datesHtml ? `<div style="display:flex; flex-direction:column; gap:3px; font-size:11px; color:#595959; margin-bottom:6px;">${datesHtml}</div>` : ''}
            <div style="display:flex; flex-direction:column; gap:3px; font-size:11px; color:#595959; margin-bottom:8px; border-top:1px solid rgba(28,28,28,0.08); padding-top:6px;">
              ${rangeHtml}
              ${mcmvHtml}
            </div>
            <div style="display:flex; gap:6px;">
              <button id="btn-popup-dev-intel-${dev.id}" type="button" style="display:flex; align-items:center; justify-content:center; gap:6px; width:100%; background:#B4552D; color:#ffffff; border:none; border-radius:6px; padding:6px 10px; font-size:11px; font-weight:600; cursor:pointer;">
                <span>Ver Inteligência de Mercado</span>
                <span style="font-size:12px;">→</span>
              </button>
            </div>
          </div>
        `

        marker.bindPopup(popupHtml, {
          className: 'land-map-popup',
          offset: [0, -32],
        })

        marker.on('popupopen', () => {
          const btn = document.getElementById(`btn-popup-dev-intel-${dev.id}`)
          if (btn && onSelectDevelopment) {
            btn.onclick = (e) => {
              e.stopPropagation()
              map.closePopup()
              onSelectDevelopment(dev)
            }
          }
        })

        marker.addTo(map)
        devMarkersRef.current.set(dev.id, marker)
      }
    })
  }, [
    marketDevelopments,
    marketTables,
    showDevelopments,
    selectedDevCategory,
    devCategoriesMap,
    devMainCategoryMap,
    devPriceSummaryMap,
    mcmvLimits,
    mapReady,
    onSelectDevelopment,
    canDragDevPins,
    cancelDevDrag,
  ])

  // ---- Marcos de média de R$/m² por Região (distintos dos pins) ----
  useEffect(() => {
    const map = mapRef.current
    if (!mapReady || !map) return

    if (!showRegionAverages) {
      regionAvgMarkersRef.current.forEach((mk) => mk.remove())
      regionAvgMarkersRef.current.clear()
      return
    }

    const seen = new Set<string>()
    regionAverages.forEach((ra) => {
      seen.add(ra.region)
      const key = ra.region
      const icon = regionAvgIcon(ra, ra.categories.length)
      const popup = regionAvgPopupHtml(ra)
      let mk = regionAvgMarkersRef.current.get(key)
      if (mk) {
        mk.setLatLng([ra.lat, ra.lng])
        mk.setIcon(icon)
        if (mk.getPopup()) {
          mk.setPopupContent(popup)
        } else {
          mk.bindPopup(popup, { maxWidth: 320 })
        }
      } else {
        mk = L.marker([ra.lat, ra.lng], { icon, zIndexOffset: 300 })
        mk.bindPopup(popup, { maxWidth: 320 })
        mk.addTo(map)
        regionAvgMarkersRef.current.set(key, mk)
      }
    })

    // Regiões sem empreendimento elegível não mantêm marco
    regionAvgMarkersRef.current.forEach((mk, key) => {
      if (!seen.has(key)) {
        mk.remove()
        regionAvgMarkersRef.current.delete(key)
      }
    })
  }, [regionAverages, showRegionAverages, mapReady])

  // Centraliza o mapa em um empreendimento específico
  const focusDevelopment = (dev: Development) => {
    if (!dev.lat || !dev.lng) return
    const map = mapRef.current
    if (map) {
      map.setView([dev.lat, dev.lng], 16)
      const mk = devMarkersRef.current.get(dev.id)
      if (mk) {
        setTimeout(() => mk.openPopup(), 200)
      }
    }
  }

  // ---- Foco vindo da Inteligência de Mercado (clique no card do empreendimento) ----
  // Aplica o alvo quando o mapa está pronto: centraliza nas coordenadas com
  // zoom de entorno imediato (16), garante a camada de empreendimentos ativa,
  // alinha o filtro de categoria com o produto principal do alvo e abre o
  // popup do pin. Os pins podem ainda não existir (dados chegando async), então
  // o popup é aberto com retentativas até o marcador existir.
  const focusTargetConsumedRef = useRef(false)
  useEffect(() => {
    if (!focusTarget) return
    if (!mapReady || !mapRef.current) return
    if (focusTargetConsumedRef.current) return
    focusTargetConsumedRef.current = true

    const target = focusTarget
    const map = mapRef.current

    // 1) Centraliza no empreendimento com zoom de entorno imediato
    map.invalidateSize()
    map.setView([target.lat, target.lng], 16)

    // 2) Garante camada de empreendimentos ativa e filtro coerente com o alvo
    if (!showDevelopments) setShowDevelopments(true)
    if (target.devId && selectedDevCategory !== 'all') {
      const cats = devCategoriesMap.get(target.devId)
      const mainCat =
        devMainCategoryMap.get(target.devId) || (cats ? Array.from(cats)[0] : '') || ''
      // Alinha o filtro com a categoria principal do alvo; sem categoria
      // conhecida, limpa o filtro para o pin do alvo não ficar oculto.
      if (mainCat && selectedDevCategory !== mainCat) {
        setSelectedDevCategory(mainCat)
      } else if (!mainCat) {
        setSelectedDevCategory('all')
      }
    }

    // 3) Abre o popup do pin (com retentativas — markers podem ainda não existir)
    if (target.devId) {
      let attempts = 0
      const tryOpen = () => {
        const mk = devMarkersRef.current.get(target.devId!)
        if (mk) {
          mk.openPopup()
          return
        }
        if (attempts++ < 20) setTimeout(tryOpen, 150)
      }
      setTimeout(tryOpen, 250)
    }

    onFocusTargetConsumed?.()
    // Dependências mínimas de propósito: o alvo é aplicado uma única vez
    // (estado atual lido no momento da aplicação).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget, mapReady])

  // Nome + metragem (m²) na etiqueta do elemento importado/desenhado
  function featureLabel(f: GeoFeatureRecord): string {
    const name = f.label || 'Área delimitada'
    const m2 = f.area_sqm ? ` • ${Math.round(f.area_sqm).toLocaleString('pt-BR')} m²` : ''
    return `${name}${m2}`
  }

  // ---- Ações do painel: ligar/desligar, vincular, excluir, exportar, editar/excluir ----
  const toggleFileVisibility = async (file: GeoFileRecord) => {
    try {
      await geoService.files.update(file.id, { is_visible: !file.is_visible })
      setFiles((prev) =>
        prev.map((f) => (f.id === file.id ? { ...f, is_visible: !file.is_visible } : f)),
      )
    } catch (e) {
      console.error(e)
      setImportMsg('Falha ao alterar a visibilidade do arquivo.')
    }
  }

  const linkFile = async (file: GeoFileRecord, landId: string) => {
    try {
      await geoService.files.update(file.id, { land_id: landId || null })
      setFiles((prev) =>
        prev.map((f) => (f.id === file.id ? { ...f, land_id: landId || null } : f)),
      )
      setFeatures((prev) =>
        prev.map((f) => (geoFileIdOf(f) === file.id ? { ...f, land_id: landId || null } : f)),
      )
    } catch (e) {
      console.error(e)
      setImportMsg('Falha ao vincular o arquivo a um terreno.')
    }
  }

  const deleteFile = async (file: GeoFileRecord) => {
    if (!window.confirm(`Excluir o arquivo "${file.name}" e todas as suas geometrias?`)) return
    try {
      const related = features.filter((f) => geoFileIdOf(f) === file.id)
      for (const f of related) await geoService.features.delete(f.id)
      await geoService.files.delete(file.id)
      setFiles((prev) => prev.filter((f) => f.id !== file.id))
      setFeatures((prev) => prev.filter((f) => geoFileIdOf(f) !== file.id))
    } catch (e) {
      console.error(e)
      setImportMsg('Falha ao excluir o arquivo.')
    }
  }

  const exportFile = async (file: GeoFileRecord) => {
    try {
      const list = features.filter((f) => geoFileIdOf(f) === file.id)
      if (!list.length) {
        setImportMsg('Nenhuma geometria para exportar neste arquivo.')
        return
      }
      const fc: FeatureCollection = {
        type: 'FeatureCollection',
        features: list.map((f) => {
          const geom = safeParse(f.geometry) as Geometry
          let props: Record<string, unknown> = {}
          if (f.properties) {
            props =
              typeof f.properties === 'string'
                ? ((safeParse(f.properties) as unknown as Record<string, unknown>) ?? {})
                : (f.properties as unknown as Record<string, unknown>)
          }
          return { type: 'Feature', properties: props, geometry: geom } as Feature
        }),
      }
      exportToKml(fc, file.name.replace(/\.[^.]+$/, '') || 'camada')
    } catch (e) {
      console.error(e)
      setImportMsg('Falha ao exportar o arquivo em KML.')
    }
  }

  const editFeature = (feature: GeoFeatureRecord) => {
    const geom = safeParse(feature.geometry)
    const map = mapRef.current as any
    if (!geom || !map) return
    void import('leaflet').then((Lmod) => {
      const Lm = ((Lmod as any).default ?? Lmod) as typeof L
      const gj = Lm.geoJSON(geom as any)
      const b = gj.getBounds?.()
      if (b?.isValid()) map.fitBounds(b, { padding: [60, 60], maxZoom: 17 })
    })
  }

  const deleteFeature = async (feature: GeoFeatureRecord) => {
    if (!window.confirm(`Excluir a geometria "${feature.label || feature.geom_type}"?`)) return
    try {
      await geoService.features.delete(feature.id)
      setFeatures((prev) => prev.filter((f) => f.id !== feature.id))
    } catch (e) {
      console.error(e)
      setImportMsg('Falha ao excluir a geometria.')
    }
  }

  // ---- Centralizar num terreno ----
  const focusLand = (land: Land) => {
    const map = mapRef.current as any
    if (!map) return
    const geometry = parseLandGeometry(land)
    if (geometry) {
      void import('leaflet').then((Lmod) => {
        const Lm = ((Lmod as any).default ?? Lmod) as typeof L
        const gj = Lm.geoJSON(geometry as any)
        const b = gj.getBounds()
        if (b.isValid()) {
          map.fitBounds(b, { padding: [60, 60], maxZoom: 17 })
          return
        }
      })
    }
    // Marker: usa o cache de geocodificação
    const key = `${land.address || ''}|${land.city || ''}`
    const pos = geoCache.get(key)
    if (pos) {
      map.setView(pos, 16)
    } else {
      void geocodeLand(land).then((p) => p && map.setView(pos ?? p, 16))
    }
  }

  const startNewLandFromDraw = (info: DrawLayerInfo) => {
    const coords = extractCoords(info.feature.geometry)
    const center = coords ? ([coords[1], coords[0]] as [number, number]) : undefined
    onOpenNewLand({
      geometry: info.feature.geometry,
      area_sqm: info.measurement.area_sqm || info.measurement.line_length_m || 0,
      perimeter_m: info.measurement.perimeter_m || info.measurement.line_length_m,
      center,
      measurement: info.measurement,
    })
  }

  const toggleFullscreen = () => {
    const el = containerRef.current?.parentElement
    if (!el) return
    if (!document.fullscreenElement) {
      void el.requestFullscreen?.()
      setFullscreen(true)
    } else {
      void document.exitFullscreen?.()
      setFullscreen(false)
    }
  }

  // Deslocamento dos elementos flutuantes quando o painel está aberto (desktop)
  const shiftClass = sidebarOpen ? 'md:left-[356px]' : 'left-3'

  return (
    <div
      className={cn(
        'map-shell h-full w-full relative overflow-hidden',
        sidebarOpen && 'sidebar-open',
      )}
    >
      {/* Mapa de satélite em tela cheia (fundo) */}
      <div ref={containerRef} className="absolute inset-0 z-0" />

      {/* ---- Barra superior flutuante ---- */}
      <div className="absolute top-3 left-3 right-3 z-[1000] flex flex-wrap items-start gap-2 sm:gap-3 pointer-events-none">
        {/* Esquerda: logo + badge Satélite HD */}
        <div className="pointer-events-auto flex items-center gap-2 h-10 pl-2 pr-3 rounded-xl bg-brand-papel-light/95 backdrop-blur border border-brand-line shadow-md shrink-0">
          <div className="w-6 h-6 rounded-full bg-brand-terracota/15 border border-brand-terracota/40 flex items-center justify-center">
            <Satellite className="w-3.5 h-3.5 text-brand-terracota" />
          </div>
          <span className="text-xs sm:text-sm font-extrabold tracking-[0.2em] text-brand-grafite uppercase whitespace-nowrap">
            Terreno Conectado
          </span>
          <span className="px-2 py-0.5 rounded-full bg-brand-terracota/12 border border-brand-terracota/40 text-brand-terracota text-[10px] font-semibold whitespace-nowrap">
            Satélite HD
          </span>
        </div>

        {/* Centro: Subir KMZ + Marcar Nova Área */}
        <div className="pointer-events-auto flex items-center gap-2 h-10 p-1 rounded-xl bg-brand-papel-light/95 backdrop-blur border border-brand-line shadow-md shrink-0">
          <label
            className={cn(
              'h-8 px-3 rounded-lg bg-brand-terracota hover:bg-brand-terracota-hover text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs',
              !canDraw && 'opacity-50 pointer-events-none',
            )}
            title="Importar KML/KMZ/GeoJSON"
          >
            <input
              type="file"
              accept=".kml,.kmz,.geojson,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleFileImport(f)
                e.target.value = ''
              }}
            />
            {importing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span className="whitespace-nowrap">{importing ? 'Subindo…' : 'Subir KMZ'}</span>
          </label>
          <button
            onClick={() => {
              const map = mapRef.current as any
              if (map?.pm && canDraw) {
                map.pm.enableDraw('Polygon', { pathOptions: { color: '#B4552D' } })
              }
            }}
            disabled={!canDraw}
            className={cn(
              'h-8 px-3 rounded-lg bg-white/70 border border-brand-line hover:bg-brand-papel text-brand-grafite text-xs font-semibold flex items-center gap-1.5 transition-colors',
              !canDraw && 'opacity-50 cursor-not-allowed',
            )}
            title="Desenhar nova área no mapa (também pela toolbar à esquerda)"
          >
            <span className="w-4 h-4 rounded-full bg-brand-terracota text-white flex items-center justify-center shrink-0">
              <Plus className="w-3 h-3" strokeWidth={3} />
            </span>
            <span className="whitespace-nowrap">Marcar Nova Área</span>
          </button>
          {!canDraw && (
            <span className="hidden lg:inline-flex h-8 px-2 rounded-lg bg-brand-papel border border-brand-line text-brand-grafite-muted text-[10px] items-center whitespace-nowrap">
              Visualizador: somente consulta
            </span>
          )}
        </div>

        {/* Direita: Camadas de Satélite + Terrenos (N) + tela cheia */}
        <div className="pointer-events-auto flex items-center gap-2 h-10 ml-auto">
          {/* Controle da Camada de Empreendimentos (Inteligência de Mercado) */}
          <DevelopmentsMapLayerControl
            developments={marketDevelopments}
            visible={showDevelopments}
            onToggleVisible={() => setShowDevelopments((v) => !v)}
            selectedCategory={selectedDevCategory}
            onSelectCategory={setSelectedDevCategory}
            availableCategories={allDevCategories}
            onFocusDevelopment={focusDevelopment}
          />
          {/* Controle dos Marcos de Média por Região */}
          <RegionAvgControl
            visible={showRegionAverages}
            onToggleVisible={() => setShowRegionAverages((v) => !v)}
            regionsCount={regionAverages.length}
            developmentsCount={regionAverages.reduce((acc, ra) => acc + ra.developmentsCount, 0)}
          />
          {/* Camada de zoneamento oficial (IPPUL / Londrina) */}
          <ZoningLayerControl
            visible={showZoning}
            onToggleVisible={() => setShowZoning((v) => !v)}
            layerId={zoningLayerId}
            onSelectLayer={setZoningLayerId}
            canBackfill={isAdminUser}
          />

          <div className="flex items-center h-10 p-1 rounded-xl bg-brand-papel-light/95 backdrop-blur border border-brand-line shadow-md">
            <button
              onClick={() => setBaseLayer(baseLayer === 'satellite' ? 'streets' : 'satellite')}
              className="h-8 px-3 rounded-lg bg-white/70 border border-brand-line hover:bg-brand-papel text-brand-grafite text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
              title="Alternar entre satélite e ruas"
            >
              <Layers className="w-4 h-4 text-brand-terracota" />
              <span className="hidden sm:inline">Camadas de Satélite</span>
              <span className="sm:hidden">{baseLayer === 'satellite' ? 'Satélite' : 'Ruas'}</span>
            </button>
          </div>
          <div className="flex items-center h-10 p-1 rounded-xl bg-brand-papel-light/95 backdrop-blur border border-brand-line shadow-md">
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              className={cn(
                'h-8 px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap border',
                sidebarOpen
                  ? 'bg-brand-terracota text-white border-brand-terracota'
                  : 'bg-white/70 border-brand-line text-brand-grafite hover:bg-brand-papel',
              )}
            >
              <FolderOpen className="w-4 h-4" />
              Terrenos ({totalCount})
            </button>
          </div>
          <button
            onClick={toggleFullscreen}
            className="h-10 w-10 rounded-xl bg-brand-papel-light/95 backdrop-blur border border-brand-line text-brand-grafite hover:bg-brand-papel flex items-center justify-center shadow-md transition-colors"
            title={fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          >
            {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* ---- Busca de endereço (reposicionada via CSS .map-search-wrap) ---- */}
      <div className="pointer-events-auto">
        <MapSearchBar
          onResult={(lat, lng) => {
            const map = mapRef.current
            if (map) map.setView([lat, lng], 15)
          }}
        />
      </div>

      {/* ---- Diálogo de confirmação do arraste do alfinete de empreendimento ---- */}
      <Dialog
        open={!!devDragConfirm}
        onOpenChange={(open) => {
          if (!open && devDragConfirm && !devDragConfirm.saving) {
            cancelDevDrag(devDragConfirm.devId, devDragConfirm.origLat, devDragConfirm.origLng)
          }
        }}
      >
        <DialogContent className="sm:max-w-[400px] bg-brand-papel-light border-brand-line text-brand-grafite z-[1300]">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-brand-grafite">
              Confirmar alteração
            </DialogTitle>
            <DialogDescription className="text-brand-grafite-muted">
              {devDragConfirm?.saving ? (
                'Salvando nova posição…'
              ) : devDragConfirm?.error ? (
                <span className="font-semibold text-red-600">{devDragConfirm.error}</span>
              ) : (
                'Deseja salvar a nova posição do alfinete no mapa?'
              )}
            </DialogDescription>
          </DialogHeader>
          {devDragConfirm && (
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-brand-grafite">
                <MapPin className="w-3.5 h-3.5 text-brand-terracota shrink-0" />
                <span className="truncate">{devDragConfirm.devName}</span>
              </div>
              <div className="font-mono text-[11px] text-brand-terracota font-bold pl-5">
                {devDragConfirm.lat.toFixed(6)}, {devDragConfirm.lng.toFixed(6)}
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              className="border-brand-line text-brand-grafite hover:bg-brand-papel hover:text-brand-grafite"
              disabled={!!devDragConfirm?.saving}
              onClick={() =>
                devDragConfirm &&
                cancelDevDrag(devDragConfirm.devId, devDragConfirm.origLat, devDragConfirm.origLng)
              }
            >
              Não
            </Button>
            <Button
              type="button"
              className="bg-brand-terracota hover:bg-brand-terracota-hover text-white"
              disabled={!!devDragConfirm?.saving}
              onClick={() => devDragConfirm && void commitDevDrag(devDragConfirm)}
            >
              {devDragConfirm?.saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Sim, salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---- Mensagens de importação/erros (toast claro) ---- */}
      {importMsg && (
        <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-[1000] max-w-md px-4 py-2.5 rounded-xl bg-brand-papel-light/95 backdrop-blur border border-brand-line text-brand-grafite text-xs shadow-xl flex items-center gap-2">
          <span className="flex-1">{importMsg}</span>
          <button
            onClick={() => setImportMsg(null)}
            className="text-brand-grafite-muted hover:text-brand-grafite"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ---- Painel lateral flutuante "Terrenos Demarcados" ---- */}
      {sidebarOpen && (
        <div
          className={cn(
            'absolute z-[900] bg-brand-papel-light/95 backdrop-blur border border-brand-line rounded-2xl overflow-hidden shadow-2xl',
            'inset-x-2 bottom-2 md:inset-x-auto md:top-[64px] md:bottom-3 md:left-3 md:w-[340px]',
          )}
        >
          <MapSidebar
            lands={lands}
            stages={stages}
            features={features}
            files={files}
            attachments={attachments}
            canEdit={canDraw}
            onClose={() => setSidebarOpen(false)}
            onSelectLand={(land) => {
              focusLand(land)
              onSelectLand(land)
            }}
            onNavigateToLand={(land) => {
              focusLand(land)
              if (onNavigateToLandRef.current) {
                onNavigateToLandRef.current(land)
              } else {
                onSelectLand(land)
              }
            }}
            onToggleFileVisibility={toggleFileVisibility}
            onLinkFile={linkFile}
            onDeleteFile={deleteFile}
            onExportFile={exportFile}
            onEditFeature={editFeature}
            onDeleteFeature={deleteFeature}
          />
        </div>
      )}

      {/* ---- Painel de medida do último desenho ---- */}
      {activeMeasure && (
        <div className={cn('absolute bottom-6 z-[800] transition-[left] duration-200', shiftClass)}>
          <div className="bg-brand-papel-light/95 backdrop-blur rounded-xl shadow-xl border border-brand-line p-3 max-w-xs text-xs space-y-1 text-brand-grafite">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-brand-grafite">Medidas do desenho</span>
              <button
                onClick={() => setActiveMeasure(null)}
                className="text-brand-grafite-muted hover:text-brand-grafite"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {activeMeasure.area_sqm > 0 && (
              <>
                <div className="flex justify-between gap-4">
                  <span className="text-brand-grafite-muted">Área</span>
                  <span className="font-medium text-brand-grafite">
                    {measureFmtM2(activeMeasure.area_sqm)}
                  </span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-brand-grafite-muted">Hectares</span>
                  <span className="font-medium text-brand-grafite">
                    {measureFmtHa(activeMeasure.area_hectares)}
                  </span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-brand-grafite-muted">Perímetro</span>
                  <span className="font-medium text-brand-grafite">
                    {measureFmtM(activeMeasure.perimeter_m)}
                  </span>
                </div>
              </>
            )}
            {activeMeasure.line_length_m > 0 && (
              <div className="flex justify-between gap-4">
                <span className="text-brand-grafite-muted">Distância</span>
                <span className="font-medium text-brand-grafite">
                  {measureFmtM(activeMeasure.line_length_m)}
                </span>
              </div>
            )}
            {activeMeasure.segments.length > 0 && (
              <details className="pt-1">
                <summary className="cursor-pointer text-brand-grafite-muted">
                  Segmentos ({activeMeasure.segments.length})
                </summary>
                <div className="mt-1 space-y-0.5 max-h-32 overflow-y-auto">
                  {activeMeasure.segments.map((s) => (
                    <div key={s.index} className="flex justify-between text-[10px]">
                      <span className="text-brand-grafite-muted font-mono">
                        {s.index + 1}: {s.from[1].toFixed(6)}, {s.from[0].toFixed(6)}
                      </span>
                      <span className="text-brand-grafite">{measureFmtM(s.distance_m)}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
            {activeMeasure.vertices.length > 0 && (
              <details>
                <summary className="cursor-pointer text-brand-grafite-muted">
                  Vértices ({activeMeasure.vertices.length})
                </summary>
                <div id="vertex-list" className="mt-1 space-y-0.5 max-h-32 overflow-y-auto">
                  {activeMeasure.vertices.map((v) => (
                    <div key={v.index} className="text-[10px] text-brand-grafite-muted font-mono">
                      {v.index + 1}: {v.lat.toFixed(6)}, {v.lng.toFixed(6)}
                    </div>
                  ))}
                </div>
              </details>
            )}
            {canDraw && selectedDraw && (
              <div className="flex gap-1.5 pt-2 border-t border-brand-line">
                <button
                  onClick={() => setSaveDialog({ open: true, info: selectedDraw })}
                  className="flex-1 h-7 rounded-lg bg-brand-terracota text-white text-[11px] font-bold hover:bg-brand-terracota-hover transition-colors shadow-2xs"
                >
                  Salvar
                </button>
                <button
                  onClick={() => {
                    const map = mapRef.current as any
                    if (!map) return
                    const dup = duplicateLayer(map, selectedDraw.layer)
                    if (dup) {
                      const m = measureFeature(dup.feature)
                      const info: DrawLayerInfo = {
                        layer: dup.layer,
                        feature: dup.feature,
                        measurement: m,
                        layerId: (dup.layer as any)._leaflet_id,
                      }
                      drawLayersRef.current.set(info.layerId, info)
                      attachMeasureTooltip(info)
                      setActiveMeasure(m)
                      setSelectedDraw(info)
                    }
                  }}
                  className="flex-1 h-7 rounded-lg border border-brand-line bg-white text-brand-grafite text-[11px] hover:bg-brand-papel transition-colors"
                >
                  Duplicar
                </button>
                <button
                  onClick={() => startNewLandFromDraw(selectedDraw)}
                  className="flex-1 h-7 rounded-lg border border-brand-terracota/30 bg-brand-terracota/10 text-brand-terracota text-[11px] font-semibold hover:bg-brand-terracota/20 transition-colors"
                >
                  Novo terreno
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Diálogo de salvar área delimitada vinculada a um terreno */}
      <SaveFeatureDialog
        open={saveDialog.open}
        lands={lands}
        saving={savingFeature}
        onClose={() => setSaveDialog({ open: false, info: null })}
        onSave={handleSaveAsFeature}
      />
    </div>
  )
}

// Formatação de medidas do painel (m², ha, metros)
function measureFmtM2(n: number): string {
  return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m²`
}
function measureFmtHa(n: number): string {
  return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ha`
}
function measureFmtM(n: number): string {
  if (n >= 1000) return `${(n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} km`
  return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m`
}
