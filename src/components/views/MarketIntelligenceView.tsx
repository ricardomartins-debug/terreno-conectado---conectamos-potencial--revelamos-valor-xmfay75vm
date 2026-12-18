import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Building2,
  Plus,
  FileSpreadsheet,
  MapPin,
  TrendingUp,
  Search,
  Filter,
  ExternalLink,
  Edit,
  Trash2,
  Layers,
  Calendar,
  AlertCircle,
  History,
} from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import type {
  Development,
  DevelopmentSalesTable,
  DevelopmentStage,
  SalesUnitItem,
} from '@/types/market'
import {
  developmentsService,
  developmentSalesTablesService,
  computeDevelopmentPriceSummary,
} from '@/services/developmentService'
import { DevelopmentModal } from '@/components/market/DevelopmentModal'
import { SalesTableManagerModal } from '@/components/market/SalesTableManagerModal'
import {
  MarketAnalysisPanel,
  type MarketAnalysisFilter,
} from '@/components/market/MarketAnalysisPanel'
import { SpreadsheetImportModal } from '@/components/market/SpreadsheetImportModal'
import { RegionBadge } from '@/components/market/RegionBadge'
import { toast } from '@/hooks/use-toast'
import { importSalesTableUnits } from '@/services/typologyImport'
import { TypologiesDialog } from '@/components/market/TypologiesDialog'
import { useAuth } from '@/contexts/AuthContext'
import { DEVELOPMENT_CATEGORY_COLORS } from '@/lib/developmentCategoryColors'
import { CategoryBadge } from '@/components/market/CategoryColorBadge'
import { fetchMarketKpis, type DevelopmentKpis } from '@/services/marketKpiService'
import { DevKpiCell } from '@/components/market/DevKpiCell'
import { McmvFaixaBadge } from '@/components/market/McmvFaixaBadge'
import { useMcmvLimitsMap, municipalityKey } from '@/hooks/use-mcmv-limits'
import { classifyMcmvFaixa } from '@/lib/mcmvFaixa'
import { formatDeliveryDate } from '@/lib/formatters'

interface MarketIntelligenceViewProps {
  onOpenMapWithCoordinates?: (lat: number, lng: number, name: string, devId?: string) => void
  onNavigateToMap?: () => void
}

const STAGE_LABELS: Record<DevelopmentStage, { label: string; color: string }> = {
  futuro_lancamento: {
    label: 'Futuro Lançamento',
    color: 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300',
  },
  lancamento: {
    label: 'Lançamento',
    color: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  },
  em_obras: {
    label: 'Em Obras',
    color: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  },
  pronto: {
    label: 'Pronto p/ Morar',
    color: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  },
}

export function MarketIntelligenceView({
  onOpenMapWithCoordinates,
  onNavigateToMap,
}: MarketIntelligenceViewProps) {
  const { user } = useAuth()

  // Permissões: role 'consulta' (Visualizador) só consulta; Parceiro não acessa
  const canEdit = user?.role !== 'consulta' && user?.role !== 'parceiro'

  const [activeTab, setActiveTab] = useState<'developments' | 'analysis'>('developments')
  const [developments, setDevelopments] = useState<Development[]>([])
  const [salesTables, setSalesTables] = useState<DevelopmentSalesTable[]>([])
  const [loading, setLoading] = useState(true)

  // Filtros da listagem de empreendimentos
  const [searchTerm, setSearchTerm] = useState('')
  const [selectedCity, setSelectedCity] = useState<string>('all')
  const [selectedStage, setSelectedStage] = useState<string>('all')

  // Modais
  const [devModalOpen, setDevModalOpen] = useState(false)
  const [selectedDevForEdit, setSelectedDevForEdit] = useState<Development | null>(null)

  const [tableModalOpen, setTableModalOpen] = useState(false)
  const [selectedDevForTables, setSelectedDevForTables] = useState<Development | null>(null)
  const [selectedDevForTypologies, setSelectedDevForTypologies] = useState<Development | null>(null)
  const [typologiesDialogOpen, setTypologiesDialogOpen] = useState(false)

  const [spreadsheetModalOpen, setSpreadsheetModalOpen] = useState(false)
  // Filtro aplicado na Análise de Mercado após uma importação de planilha
  const [analysisFilter, setAnalysisFilter] = useState<MarketAnalysisFilter | null>(null)
  const [analysisFilterEpoch, setAnalysisFilterEpoch] = useState(0)

  // Categorias padrão — chave única de cores em developmentCategoryColors
  const defaultCategories = useMemo(() => Object.keys(DEVELOPMENT_CATEGORY_COLORS), [])

  // ---- KPIs do Mercado v2 (Etapa 2) — sempre calculados no backend ----
  const [includeStale, setIncludeStale] = useState(false)
  const [kpiMap, setKpiMap] = useState<Record<string, DevelopmentKpis>>({})
  const [kpisLoading, setKpisLoading] = useState(false)
  // Incrementa após import/salvamento de tabelas para recalcular os KPIs
  const [kpiEpoch, setKpiEpoch] = useState(0)

  const loadKpis = useCallback(async () => {
    setKpisLoading(true)
    try {
      const res = await fetchMarketKpis({ includeStale })
      setKpiMap(res.developments || {})
    } catch (e) {
      console.error('Falha ao calcular KPIs de mercado', e)
    } finally {
      setKpisLoading(false)
    }
  }, [includeStale])

  useEffect(() => {
    loadKpis()
  }, [loadKpis, kpiEpoch])

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [devs, tables] = await Promise.all([
        developmentsService.listAll(),
        developmentSalesTablesService.getAllTables(),
      ])
      setDevelopments(devs)
      setSalesTables(tables)
    } catch {
      toast({
        title: 'Erro ao carregar inteligência de mercado',
        description: 'Não foi possível carregar os dados do servidor.',
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Cidades únicas
  const cities = useMemo(() => {
    const set = new Set<string>()
    developments.forEach((d) => {
      if (d.city?.trim()) set.add(d.city.trim())
    })
    return Array.from(set).sort()
  }, [developments])

  // Filtragem da lista de empreendimentos
  const filteredDevelopments = useMemo(() => {
    return developments.filter((dev) => {
      if (selectedCity !== 'all' && dev.city?.toLowerCase() !== selectedCity.toLowerCase()) {
        return false
      }
      if (selectedStage !== 'all' && dev.stage !== selectedStage) {
        return false
      }
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase()
        const match =
          dev.name?.toLowerCase().includes(q) ||
          dev.builder?.toLowerCase().includes(q) ||
          dev.developer?.toLowerCase().includes(q) ||
          dev.neighborhood?.toLowerCase().includes(q) ||
          dev.city?.toLowerCase().includes(q)
        if (!match) return false
      }
      return true
    })
  }, [developments, selectedCity, selectedStage, searchTerm])

  // Map de tabelas por empreendimento
  const tablesByDevId = useMemo(() => {
    const map = new Map<string, DevelopmentSalesTable[]>()
    salesTables.forEach((t) => {
      const list = map.get(t.development_id) || []
      list.push(t)
      map.set(t.development_id, list)
    })
    return map
  }, [salesTables])

  // Enquadramento MCMV de TODOS os empreendimentos: preço médio (ponderado
  // pelas unidades) da última tabela × tetos do município. Tabela com mais de
  // 90 dias não enquadra.
  const mcmvLimits = useMcmvLimitsMap(developments)
  const mcmvByDevId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof classifyMcmvFaixa>>()
    developments.forEach((dev) => {
      const summary = computeDevelopmentPriceSummary(tablesByDevId.get(dev.id) || [])
      const limits = mcmvLimits.get(municipalityKey(dev.city, dev.state))
      map.set(dev.id, summary?.isStale ? null : classifyMcmvFaixa(summary?.tableAvg ?? 0, limits))
    })
    return map
  }, [developments, tablesByDevId, mcmvLimits])

  // Salvar empreendimento (novo ou edição)
  const handleSaveDevelopment = async (data: Partial<Development>) => {
    if (selectedDevForEdit) {
      const updated = await developmentsService.update(selectedDevForEdit.id, data)
      setDevelopments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)))
      toast({ title: 'Empreendimento atualizado com sucesso!' })
    } else {
      const created = await developmentsService.create(data)
      setDevelopments((prev) => [created, ...prev])
      toast({ title: 'Empreendimento cadastrado com sucesso!' })
    }
  }

  // Excluir empreendimento
  const handleDeleteDevelopment = async (id: string, name: string) => {
    if (
      !confirm(
        `Tem certeza que deseja excluir o empreendimento "${name}" e todas as suas tabelas de vendas?`,
      )
    ) {
      return
    }
    const ok = await developmentsService.delete(id)
    if (ok) {
      setDevelopments((prev) => prev.filter((d) => d.id !== id))
      setSalesTables((prev) => prev.filter((t) => t.development_id !== id))
      toast({ title: 'Empreendimento excluído com sucesso.' })
    } else {
      toast({ title: 'Falha ao excluir empreendimento.', variant: 'destructive' })
    }
  }

  // Salvar nova versão de tabela de vendas — grava também tipologias + série
  // mensal (Etapa 1 do Mercado v2), idempotente por hash da planilha
  const handleSaveNewTableVersion = async (data: Partial<DevelopmentSalesTable>) => {
    const created = await developmentSalesTablesService.create(data)
    setSalesTables((prev) => [created, ...prev])
    try {
      const result = await importSalesTableUnits({
        developmentId: data.development_id || '',
        sourceTableId: created.id,
        sourceFileName: data.source_file_name || created.version_name || created.id,
        referenceDate: data.reference_date || created.reference_date || created.created,
        units: (data.units_data || created.units_data || []) as SalesUnitItem[],
      })
      if (result.skipped) {
        toast({ title: 'Planilha já importada — nada alterado (idempotente).' })
      } else if (result.created > 0) {
        toast({
          title: 'Tipologias atualizadas',
          description:
            `${result.created} registro(s) mensal(is) criado(s)` +
            (result.archived ? `, ${result.archived} arquivado(s)` : '') +
            '.',
        })
      }
    } catch (e) {
      console.error('Falha ao gravar tipologias', e)
      toast({
        title: 'Tabela salva, mas houve falha ao gravar tipologias.',
        variant: 'destructive',
      })
    }
    setKpiEpoch((v) => v + 1)
    return created
  }

  // Excluir versão de tabela
  const handleDeleteTableVersion = async (id: string) => {
    const ok = await developmentSalesTablesService.delete(id)
    if (ok) {
      setSalesTables((prev) => prev.filter((t) => t.id !== id))
      toast({ title: 'Versão da tabela excluída.' })
    }
    return ok
  }

  // Confirmação da Importação Centrada na Planilha:
  // cria/acha o empreendimento (mesmo nome normalizado + mesma cidade), grava a
  // nova versão da tabela de vendas e leva o usuário à Análise já filtrada.
  const handleSpreadsheetConfirm = async (payload: {
    developmentName: string
    city: string
    neighborhood: string
    state: string
    region: string
    address: string
    lat: number | null
    lng: number | null
    existingDevelopmentId: string | null
    sourceType: 'import_csv' | 'import_excel'
    fileName: string
    units: SalesUnitItem[]
    pendingCount: number
    discardedEmpty: number
    discardedDuplicates: number
  }) => {
    let dev: Development

    if (payload.existingDevelopmentId) {
      // Somar como nova versão da tabela do empreendimento existente
      dev =
        developments.find((d) => d.id === payload.existingDevelopmentId) ||
        (await developmentsService.getById(payload.existingDevelopmentId))
    } else {
      dev = await developmentsService.create(
        {
          name: payload.developmentName,
          city: payload.city,
          neighborhood: payload.neighborhood || undefined,
          state: payload.state || undefined,
          region: payload.region || undefined,
          address: payload.address || undefined,
          lat: payload.lat,
          lng: payload.lng,
          stage: 'futuro_lancamento',
        },
        user?.name || 'Usuário',
      )
    }

    // Empreendimento existente: se ele ainda não tem região (cadastro antigo),
    // aproveita a importação para preencher a região escolhida.
    if (payload.existingDevelopmentId && payload.region && !dev.region) {
      dev = await developmentsService.update(dev.id, { region: payload.region })
      setDevelopments((prev) => prev.map((d) => (d.id === dev.id ? dev : d)))
    }

    // Nova versão da tabela de vendas com as linhas inferidas (pendentes incluídas)
    const today = new Date().toISOString().slice(0, 10)
    const createdTable = await developmentSalesTablesService.create(
      {
        development_id: dev.id,
        version_name: `${payload.developmentName} — ${today}`,
        reference_date: today,
        source_type: payload.sourceType,
        source_file_name: payload.fileName,
        units_data: payload.units,
        notes:
          `Importado via planilha. ${payload.units.length} unidade(s)` +
          (payload.pendingCount ? `, ${payload.pendingCount} pendente(s)` : '') +
          (payload.discardedEmpty || payload.discardedDuplicates
            ? `; descartadas: ${payload.discardedEmpty} vazia(s), ${payload.discardedDuplicates} duplicada(s)`
            : ''),
      },
      user?.name || 'Usuário',
    )

    // Tipologias + série mensal (Etapa 1 do Mercado v2) — idempotente por hash
    try {
      const typRes = await importSalesTableUnits({
        developmentId: dev.id,
        sourceTableId: createdTable.id,
        sourceFileName: payload.fileName,
        referenceDate: createdTable.reference_date,
        units: payload.units,
      })
      if (!typRes.skipped) {
        toast({
          title: 'Tipologias registradas',
          description:
            `${typRes.created} registro(s) mensal(is)` +
            (typRes.archived ? `, ${typRes.archived} anterior(es) arquivado(s)` : '') +
            '.',
        })
      }
    } catch (e) {
      console.error('Falha ao gravar tipologias do import', e)
    }
    setKpiEpoch((v) => v + 1)

    // Atualiza estado local
    if (!payload.existingDevelopmentId) {
      setDevelopments((prev) => [dev, ...prev])
    }
    setSalesTables((prev) => [createdTable, ...prev])

    // Vai para a Análise de Mercado já filtrada pela região importada
    setAnalysisFilter({
      city: payload.city,
      neighborhood: payload.neighborhood || null,
    })
    setAnalysisFilterEpoch((e) => e + 1)
    setActiveTab('analysis')

    toast({
      title: 'Importação concluída!',
      description:
        `${payload.units.length} unidade(s) importadas para "${payload.developmentName}".` +
        (payload.pendingCount ? ` ${payload.pendingCount} pendente(s) para corrigir depois.` : ''),
    })
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho Superior da Página */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1C1C1C] flex items-center gap-2.5">
            <Building2 className="w-7 h-7 text-brand-terracota" />
            Inteligência de Mercado
          </h1>
          <p className="text-sm text-brand-grafite-muted mt-1">
            Pesquisa imobiliária, tabelas de vendas por produto e análise de preços por metro
            quadrado da região.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onNavigateToMap && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onNavigateToMap}
              className="gap-1.5 text-xs border-brand-line bg-brand-surface text-brand-grafite hover:bg-brand-papel"
            >
              <MapPin className="w-3.5 h-3.5 text-brand-terracota" />
              Ver no Mapa de Terrenos
            </Button>
          )}

          {canEdit && (
            <>
              <Button
                type="button"
                size="sm"
                onClick={() => setSpreadsheetModalOpen(true)}
                className="border-brand-line bg-brand-surface text-brand-grafite hover:bg-brand-papel border gap-1.5 text-xs font-medium"
              >
                <FileSpreadsheet className="w-4 h-4 text-brand-terracota" />
                Importar Planilha
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setSelectedDevForEdit(null)
                  setDevModalOpen(true)
                }}
                className="bg-[#1C1C1C] hover:bg-neutral-800 text-white font-semibold gap-1.5 text-xs shadow-2xs border border-neutral-800"
              >
                <Plus className="w-4 h-4 text-brand-terracota" />
                Novo Empreendimento
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Seletor de Modo: Empreendimentos vs Análise de Valores Médios */}
      <div className="flex items-center gap-2 border-b border-brand-line pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('developments')}
          className={`flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors ${
            activeTab === 'developments'
              ? 'bg-[#1C1C1C] text-white shadow-sm'
              : 'text-brand-grafite hover:bg-brand-surface'
          }`}
        >
          <Building2
            className={`w-4 h-4 ${activeTab === 'developments' ? 'text-brand-terracota' : ''}`}
          />
          <span>Empreendimentos Cadastrados ({developments.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('analysis')}
          className={`flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors ${
            activeTab === 'analysis'
              ? 'bg-[#1C1C1C] text-white shadow-sm'
              : 'text-brand-grafite hover:bg-brand-surface'
          }`}
        >
          <TrendingUp
            className={`w-4 h-4 ${activeTab === 'analysis' ? 'text-brand-terracota' : ''}`}
          />
          <span>Análise de Valor Médio por Região</span>
        </button>
      </div>

      {/* Conteúdo Aba 1: Lista e Gestão de Empreendimentos */}
      {activeTab === 'developments' && (
        <div className="space-y-4">
          {/* Barra de Filtros */}
          <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-4 gap-3 bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <div className="sm:col-span-2 relative">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar por nome, construtora, bairro ou cidade..."
                className="pl-9 h-9 text-xs"
              />
            </div>

            <Select value={selectedCity} onValueChange={setSelectedCity}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder="Todas as cidades" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas as Cidades ({cities.length})</SelectItem>
                {cities.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={selectedStage} onValueChange={setSelectedStage}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder="Todos os estágios" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os Estágios</SelectItem>
                <SelectItem value="futuro_lancamento">Futuro Lançamento</SelectItem>
                <SelectItem value="lancamento">Lançamento</SelectItem>
                <SelectItem value="em_obras">Em Obras</SelectItem>
                <SelectItem value="pronto">Pronto para Morar</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Toggle: incluir dados defasados (>90 dias) na consolidação dos KPIs */}
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <Switch id="include-stale" checked={includeStale} onCheckedChange={setIncludeStale} />
            <label htmlFor="include-stale" className="cursor-pointer select-none">
              Incluir empreendimentos com dados defasados (&gt;90 dias) nos KPIs
            </label>
          </div>

          {/* Tabela de Empreendimentos */}
          <Card className="border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-slate-50 dark:bg-slate-800/80">
                  <TableRow>
                    <TableHead className="w-[240px] text-xs">Empreendimento</TableHead>
                    <TableHead className="w-[180px] text-xs">Construtora / Incorp.</TableHead>
                    <TableHead className="w-[180px] text-xs">Localização</TableHead>
                    <TableHead className="w-[130px] text-xs">Estágio</TableHead>
                    <TableHead className="w-[140px] text-xs">Tabela de Vendas</TableHead>
                    <TableHead className="w-[110px] text-xs">Tipologias</TableHead>
                    <TableHead className="w-[170px] text-xs">Mercado (KPIs)</TableHead>
                    <TableHead className="w-[120px] text-xs">Mapa</TableHead>
                    <TableHead className="w-[100px] text-xs text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center py-12 text-xs text-slate-500">
                        Carregando empreendimentos...
                      </TableCell>
                    </TableRow>
                  ) : filteredDevelopments.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center py-12 text-xs text-slate-500">
                        Nenhum empreendimento encontrado para os filtros selecionados.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredDevelopments.map((dev) => {
                      const devTables = tablesByDevId.get(dev.id) || []
                      const latestTable = devTables[0]
                      const stageCfg = STAGE_LABELS[dev.stage] || STAGE_LABELS.lancamento

                      return (
                        <TableRow
                          key={dev.id}
                          className={
                            dev.lat && dev.lng
                              ? 'hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }
                          title={dev.lat && dev.lng ? 'Abrir no Mapa de Terrenos' : undefined}
                          onClick={() => {
                            // Clique no card inteiro: leva ao mapa centralizado
                            // no empreendimento (quando ele tem coordenadas).
                            if (dev.lat && dev.lng && onOpenMapWithCoordinates) {
                              onOpenMapWithCoordinates(dev.lat, dev.lng, dev.name, dev.id)
                            }
                          }}
                        >
                          {/* Nome — clique abre a Tabela de Vendas do empreendimento */}
                          <TableCell
                            className="font-semibold text-slate-900 dark:text-slate-100 cursor-pointer hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors"
                            title="Abrir tabela de vendas"
                            onClick={(e) => {
                              e.stopPropagation()
                              setSelectedDevForTables(dev)
                              setTableModalOpen(true)
                            }}
                          >
                            <div>{dev.name}</div>
                            {(() => {
                              const devCats = tablesByDevId
                                .get(dev.id)
                                ?.flatMap((t) =>
                                  (t.units_data || []).map((u) => u.category?.trim()),
                                )
                              const mainCat =
                                devCats
                                  ?.filter(Boolean)
                                  .sort(
                                    (a, b) =>
                                      devCats.filter((x) => x === b).length -
                                      devCats.filter((x) => x === a).length,
                                  )[0] || ''
                              return mainCat ? (
                                <CategoryBadge category={mainCat} className="mt-0.5" />
                              ) : null
                            })()}
                            <div className="mt-0.5">
                              <RegionBadge region={dev.region} />
                            </div>
                            {(() => {
                              const deliveryLabel = dev.delivery_date?.trim()
                                ? formatDeliveryDate(dev.delivery_date)
                                : ''
                              if (!dev.launch_year && !deliveryLabel) return null
                              const parts: string[] = []
                              if (dev.launch_year) parts.push(`Lançamento: ${dev.launch_year}`)
                              if (deliveryLabel) parts.push(`Entrega prevista: ${deliveryLabel}`)
                              return (
                                <div className="text-[11px] text-slate-500 font-normal mt-0.5">
                                  {parts.join(' • ')}
                                </div>
                              )
                            })()}
                          </TableCell>

                          {/* Construtora */}
                          <TableCell className="text-xs text-slate-600 dark:text-slate-400">
                            <div>{dev.builder || '-'}</div>
                            {dev.developer && dev.developer !== dev.builder && (
                              <div className="text-[10px] text-slate-400">
                                Inc.: {dev.developer}
                              </div>
                            )}
                          </TableCell>

                          {/* Localização */}
                          <TableCell className="text-xs">
                            <div className="font-medium text-slate-800 dark:text-slate-200">
                              {dev.city} - {dev.state || 'SP'}
                            </div>
                            <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                              {dev.neighborhood || dev.address || '-'}
                              <RegionBadge region={dev.region} />
                            </div>
                          </TableCell>

                          {/* Estágio */}
                          <TableCell>
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-semibold ${stageCfg.color}`}
                            >
                              {stageCfg.label}
                            </span>
                          </TableCell>

                          {/* Tabelas de Vendas */}
                          <TableCell>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedDevForTables(dev)
                                setTableModalOpen(true)
                              }}
                              className="h-7 text-xs gap-1.5 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5" />
                              {devTables.length > 0 ? (
                                <span>{devTables.length} versão(ões)</span>
                              ) : (
                                <span>+ Inserir Tabela</span>
                              )}
                            </Button>
                            {latestTable && (
                              <div className="text-[10px] text-slate-400 mt-1">
                                Última: {latestTable.reference_date} (
                                {latestTable.units_count ||
                                  (latestTable.units_data ? latestTable.units_data.length : 0)}{' '}
                                un)
                              </div>
                            )}
                            {(() => {
                              const mcmv = mcmvByDevId.get(dev.id)
                              return mcmv ? (
                                <div className="mt-1">
                                  <McmvFaixaBadge classification={mcmv} />
                                </div>
                              ) : null
                            })()}
                          </TableCell>

                          {/* Tipologias (Etapa 1 Mercado v2) */}
                          <TableCell>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedDevForTypologies(dev)
                                setTypologiesDialogOpen(true)
                              }}
                              className="h-7 text-xs gap-1.5 border-brand-line text-brand-grafite hover:bg-brand-papel"
                            >
                              <Layers className="w-3.5 h-3.5 text-brand-terracota" />
                              Ver
                            </Button>
                          </TableCell>

                          {/* Mercado (KPIs) — calculados no backend (Etapa 2 Mercado v2) */}
                          <TableCell>
                            <DevKpiCell
                              kpis={kpiMap[dev.id]}
                              loading={kpisLoading}
                              includeStale={includeStale}
                              onOpenTypologies={() => {
                                setSelectedDevForTypologies(dev)
                                setTypologiesDialogOpen(true)
                              }}
                            />
                          </TableCell>

                          {/* Mapa */}
                          <TableCell>
                            {dev.lat && dev.lng ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (onOpenMapWithCoordinates && dev.lat && dev.lng) {
                                    onOpenMapWithCoordinates(dev.lat, dev.lng, dev.name, dev.id)
                                  }
                                }}
                                className="h-7 text-xs gap-1 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 p-1"
                                title={`Lat: ${dev.lat}, Lng: ${dev.lng}`}
                              >
                                <MapPin className="w-3.5 h-3.5" />
                                <span className="text-[11px]">Ver no Mapa</span>
                              </Button>
                            ) : (
                              <span className="text-[11px] text-slate-400 italic">Sem coords</span>
                            )}
                          </TableCell>

                          {/* Ações */}
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setSelectedDevForEdit(dev)
                                  setDevModalOpen(true)
                                }}
                                className="p-1.5 text-slate-500 hover:text-indigo-600 transition-colors"
                                title={canEdit ? 'Editar dados' : 'Visualizar ficha'}
                              >
                                <Edit className="w-4 h-4" />
                              </button>

                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    void handleDeleteDevelopment(dev.id, dev.name)
                                  }}
                                  className="p-1.5 text-slate-400 hover:text-red-600 transition-colors"
                                  title="Excluir empreendimento"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </Card>
        </div>
      )}

      {/* Conteúdo Aba 2: Painel de Análise de Preços Médios da Região */}
      {activeTab === 'analysis' && (
        <MarketAnalysisPanel
          key={analysisFilterEpoch}
          developments={developments}
          salesTables={salesTables}
          availableCategories={defaultCategories}
          initialFilter={analysisFilter}
        />
      )}

      {/* Modal de Importação Centrada na Planilha */}
      <SpreadsheetImportModal
        open={spreadsheetModalOpen}
        onOpenChange={setSpreadsheetModalOpen}
        developments={developments}
        categories={defaultCategories}
        onConfirm={handleSpreadsheetConfirm}
      />

      {/* Modal de Cadastro/Edição de Empreendimento */}
      <DevelopmentModal
        open={devModalOpen}
        onOpenChange={setDevModalOpen}
        development={selectedDevForEdit}
        onSave={handleSaveDevelopment}
        onOpenMapWithCoordinates={onOpenMapWithCoordinates}
      />

      {/* Modal de Tipologias e Estoque Mensal (Etapas 1 e 2 do Mercado v2) */}
      <TypologiesDialog
        open={typologiesDialogOpen}
        onOpenChange={setTypologiesDialogOpen}
        development={selectedDevForTypologies}
        includeStale={includeStale}
        onIncludeStaleChange={setIncludeStale}
      />

      {/* Modal de Gestão de Tabelas de Vendas */}
      {selectedDevForTables && (
        <SalesTableManagerModal
          open={tableModalOpen}
          onOpenChange={(val) => {
            setTableModalOpen(val)
            if (!val) setSelectedDevForTables(null)
          }}
          development={selectedDevForTables}
          tables={tablesByDevId.get(selectedDevForTables.id) || []}
          onSaveNewVersion={handleSaveNewTableVersion}
          onDeleteVersion={handleDeleteTableVersion}
          categories={defaultCategories}
          canEdit={canEdit}
        />
      )}
    </div>
  )
}
