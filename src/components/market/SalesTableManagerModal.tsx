import React, { useMemo, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Plus,
  Trash2,
  FileSpreadsheet,
  Save,
  Loader2,
  Calendar,
  Layers,
  History,
} from 'lucide-react'
import type {
  Development,
  DevelopmentSalesTable,
  SalesUnitItem,
  SalesTableSourceType,
} from '@/types/market'
import { SalesTableImportModal } from './SalesTableImportModal'
import { DevelopmentPriceSummaryCard } from './DevelopmentPriceSummaryCard'
import type { McmvInfo } from './DevelopmentPriceSummaryCard'
import { classifyMcmvFaixa } from '@/lib/mcmvFaixa'
import { findMunicipalityLimits } from '@/services/municipalitiesService'
import type { MunicipalityRecord } from '@/services/municipalitiesService'
import { CategoryBadge } from './CategoryColorBadge'
import { getMainCategoryOfDevelopment } from '@/lib/developmentCategoryColors'
import { computeDevelopmentPriceSummary } from '@/services/developmentService'
import { formatCurrency, formatDateBr, formatDeliveryDate } from '@/lib/formatters'
import { toast } from '@/hooks/use-toast'
import { CategoryDot } from '@/components/market/CategoryColorBadge'

interface SalesTableManagerModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  development: Development
  tables: DevelopmentSalesTable[]
  onSaveNewVersion: (data: Partial<DevelopmentSalesTable>) => Promise<DevelopmentSalesTable>
  onDeleteVersion?: (id: string) => Promise<boolean>
  categories: string[]
  canEdit: boolean
}

export function SalesTableManagerModal({
  open,
  onOpenChange,
  development,
  tables,
  onSaveNewVersion,
  onDeleteVersion,
  categories,
  canEdit,
}: SalesTableManagerModalProps) {
  const [activeTab, setActiveTab] = useState<'current' | 'history'>('current')
  const [selectedHistoricalTable, setSelectedHistoricalTable] =
    useState<DevelopmentSalesTable | null>(null)

  // Dados da versão em edição/criação
  const [versionName, setVersionName] = useState(
    `Tabela ${new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}`,
  )
  const [referenceDate, setReferenceDate] = useState(new Date().toISOString().slice(0, 10))
  const [notes, setNotes] = useState('')
  const [units, setUnits] = useState<SalesUnitItem[]>([])
  const [sourceType, setSourceType] = useState<SalesTableSourceType>('manual')
  const [sourceFileName, setSourceFileName] = useState<string>('')

  const [importModalOpen, setImportModalOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  // Resumo de valores (versão vigente) — reutiliza o cálculo da Análise de Mercado
  const priceSummary = useMemo(() => computeDevelopmentPriceSummary(tables), [tables])

  // Tetos MCMV do município do empreendimento (Tabela de Municípios importada)
  const [municipality, setMunicipality] = useState<MunicipalityRecord | null>(null)
  const [municipalityLoading, setMunicipalityLoading] = useState(false)
  React.useEffect(() => {
    if (!open || !development.city) {
      setMunicipality(null)
      return
    }
    let cancelled = false
    setMunicipalityLoading(true)
    findMunicipalityLimits(development.city, development.state)
      .then((m) => !cancelled && setMunicipality(m))
      .finally(() => !cancelled && setMunicipalityLoading(false))
    return () => {
      cancelled = true
    }
  }, [open, development.city, development.state])

  // Enquadramento MCMV: SEMPRE pelo preço médio de tabela (nunca "a partir de")
  const mcmvInfo = useMemo<McmvInfo | null>(() => {
    if (!development.city) return null
    const label = development.state ? `${development.city}/${development.state}` : development.city
    return {
      municipalityLabel: label,
      loading: municipalityLoading,
      stale: !!priceSummary?.isStale,
      classification: priceSummary?.isStale
        ? null
        : classifyMcmvFaixa(priceSummary?.tableAvg ?? 0, municipality),
    }
  }, [development.city, development.state, municipality, municipalityLoading, priceSummary])

  // Ao abrir ou trocar de empreendimento, se existirem versões anteriores, carrega as unidades da última versão como base
  React.useEffect(() => {
    if (open) {
      if (tables.length > 0) {
        const latest = tables[0]
        setVersionName(`Atualização ${new Date().toLocaleDateString('pt-BR')}`)
        setReferenceDate(new Date().toISOString().slice(0, 10))
        // Clonar unidades para permitir nova versão baseada na anterior
        const clonedUnits: SalesUnitItem[] = (latest.units_data || []).map((u) => ({
          ...u,
          id: `unit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        }))
        setUnits(clonedUnits)
      } else {
        setVersionName('Tabela de Lançamento')
        setReferenceDate(new Date().toISOString().slice(0, 10))
        setUnits([
          {
            id: `unit_${Date.now()}_1`,
            category: categories[0] || 'Residencial',
            typology: '2 dorms / 45 m²',
            private_area: 45,
            table_price: 250000,
            unit_identifier: 'Unidade 101',
            status: 'disponivel',
          },
        ])
      }
      setActiveTab('current')
      setSelectedHistoricalTable(null)
    }
  }, [open, development.id, tables.length])

  // Categoria principal da tabela vigente (para o badge no cabeçalho):
  // usa a versão histórica selecionada, ou a mais recente (tables[0])
  const mainCategoryOfDev = useMemo(
    () =>
      getMainCategoryOfDevelopment(
        selectedHistoricalTable?.units_data ?? tables[0]?.units_data ?? [],
      ),
    [tables, selectedHistoricalTable],
  )

  // Adicionar linha manual
  const handleAddRow = () => {
    const newUnit: SalesUnitItem = {
      id: `unit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      category: categories[0] || 'Residencial',
      typology: '',
      private_area: 0,
      table_price: 0,
      unit_identifier: `Unidade ${units.length + 1}`,
      status: 'disponivel',
    }
    setUnits([...units, newUnit])
  }

  // Atualizar campo de uma linha
  const handleUpdateUnit = (id: string, field: keyof SalesUnitItem, value: unknown) => {
    setUnits((prev) => prev.map((u) => (u.id === id ? { ...u, [field]: value } : u)))
  }

  // Remover linha
  const handleRemoveUnit = (id: string) => {
    setUnits((prev) => prev.filter((u) => u.id !== id))
  }

  // Importação concluída pelo modal Excel/CSV
  const handleImportComplete = (
    importedUnits: SalesUnitItem[],
    fileName: string,
    srcType: 'import_csv' | 'import_excel',
  ) => {
    setUnits(importedUnits)
    setSourceType(srcType)
    setSourceFileName(fileName)
    setVersionName(`Importação ${fileName.slice(0, 30)}`)
  }

  // Salvar nova versão da tabela
  const handleSaveVersion = async () => {
    if (!versionName.trim()) {
      toast({
        title: 'Nome obrigatório',
        description: 'Dê um nome para identificar esta versão da tabela.',
        variant: 'destructive',
      })
      return
    }
    if (!referenceDate) {
      toast({
        title: 'Data de referência obrigatória',
        description: 'Informe a data da tabela de vendas.',
        variant: 'destructive',
      })
      return
    }
    if (units.length === 0) {
      toast({
        title: 'Tabela vazia',
        description: 'Adicione pelo menos uma unidade ou importe uma planilha.',
        variant: 'destructive',
      })
      return
    }

    setSaving(true)
    try {
      await onSaveNewVersion({
        development_id: development.id,
        version_name: versionName,
        reference_date: referenceDate,
        source_type: sourceType,
        source_file_name: sourceFileName,
        units_data: units,
        notes,
      })
      toast({
        title: 'Versão gravada com sucesso',
        description: `Versão "${versionName}" com ${units.length} unidades foi salva no histórico.`,
      })
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-6xl max-h-[95vh] flex flex-col p-6">
          <DialogHeader className="shrink-0 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div>
                <DialogTitle className="flex items-center gap-2 text-lg">
                  <FileSpreadsheet className="w-5 h-5 text-indigo-600" />
                  Tabelas de Vendas: {development.name}
                </DialogTitle>
                <p className="text-xs text-slate-500 mt-0.5">
                  {development.city}
                  {development.neighborhood ? ` • ${development.neighborhood}` : ''}
                  {development.builder ? ` • Construtora: ${development.builder}` : ''}
                </p>
                {(development.launch_year || development.delivery_date?.trim()) && (
                  <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                    <Calendar className="w-3 h-3 text-slate-400" />
                    {development.launch_year ? `Lançamento: ${development.launch_year}` : ''}
                    {development.launch_year && development.delivery_date?.trim() ? ' • ' : ''}
                    {development.delivery_date?.trim()
                      ? `Entrega prevista: ${formatDeliveryDate(development.delivery_date)}`
                      : ''}
                  </p>
                )}
                <div className="mt-1">
                  <CategoryBadge category={mainCategoryOfDev} />
                </div>
              </div>

              {/* Seletor de Abas: Nova/Edição vs Histórico de Versões */}
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg self-start md:self-auto">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('current')
                    setSelectedHistoricalTable(null)
                  }}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                    activeTab === 'current'
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    Gerar / Editar Versão
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('history')}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                    activeTab === 'history'
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    Histórico de Versões ({tables.length})
                  </span>
                </button>
              </div>
            </div>
          </DialogHeader>

          {/* Resumo de valores da versão vigente (média, R$/m² e faixa) */}
          <DevelopmentPriceSummaryCard
            summary={priceSummary}
            hasTables={tables.length > 0}
            mcmv={mcmvInfo}
          />

          {/* Conteúdo Aba 1: Geração / Edição de Versão */}
          {activeTab === 'current' && (
            <div className="flex-1 flex flex-col min-h-0 py-3 space-y-3">
              {/* Metadados da versão */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-50 dark:bg-slate-900/50 p-3 rounded-lg border border-slate-200 dark:border-slate-800 shrink-0">
                <div className="md:col-span-2 space-y-1">
                  <Label htmlFor="tbl-version-name" className="text-xs">
                    Identificação da Versão *
                  </Label>
                  <Input
                    id="tbl-version-name"
                    value={versionName}
                    onChange={(e) => setVersionName(e.target.value)}
                    placeholder="Ex.: Tabela Lançamento / Tabela Março 2026"
                    className="h-8 text-xs"
                    disabled={!canEdit}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="tbl-ref-date" className="text-xs">
                    Data de Referência da Tabela *
                  </Label>
                  <Input
                    id="tbl-ref-date"
                    type="date"
                    value={referenceDate}
                    onChange={(e) => setReferenceDate(e.target.value)}
                    className="h-8 text-xs"
                    disabled={!canEdit}
                  />
                </div>
                <div className="flex items-end gap-2">
                  {canEdit && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setImportModalOpen(true)}
                      className="w-full h-8 text-xs gap-1.5 border-indigo-200 text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:text-indigo-300 dark:hover:bg-indigo-950"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Importar Excel / CSV
                    </Button>
                  )}
                </div>
              </div>

              {/* Barra de ação das linhas */}
              <div className="flex items-center justify-between shrink-0">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-2">
                  <span>Unidades da Tabela ({units.length})</span>
                  {sourceFileName && (
                    <span className="text-[11px] text-slate-500 font-normal">
                      Origem: {sourceFileName}
                    </span>
                  )}
                </div>
                {canEdit && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddRow}
                    className="h-7 text-xs gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Adicionar Linha
                  </Button>
                )}
              </div>

              {/* Tabela editável com scroll */}
              <div className="flex-1 border border-slate-200 dark:border-slate-800 rounded-lg overflow-y-auto min-h-[220px]">
                <Table>
                  <TableHeader className="bg-slate-100 dark:bg-slate-800 sticky top-0 z-10">
                    <TableRow>
                      <TableHead className="w-[120px] text-xs">Identificador</TableHead>
                      <TableHead className="w-[170px] text-xs">Categoria *</TableHead>
                      <TableHead className="w-[170px] text-xs">Tipologia</TableHead>
                      <TableHead className="w-[100px] text-xs text-right">Área (m²)</TableHead>
                      <TableHead className="w-[130px] text-xs text-right">
                        Preço Tabela (R$)
                      </TableHead>
                      <TableHead className="w-[130px] text-xs text-right">
                        Promocional (R$)
                      </TableHead>
                      <TableHead className="w-[130px] text-xs text-right">Vendido (R$)</TableHead>
                      <TableHead className="w-[110px] text-xs">Status</TableHead>
                      {canEdit && <TableHead className="w-[50px]"></TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {units.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={canEdit ? 9 : 8}
                          className="text-center py-10 text-xs text-slate-500"
                        >
                          Nenhuma unidade nesta tabela. Adicione manualmente ou importe um arquivo
                          Excel/CSV.
                        </TableCell>
                      </TableRow>
                    ) : (
                      units.map((unit) => (
                        <TableRow key={unit.id} className="hover:bg-slate-50/50">
                          {/* Identificador */}
                          <TableCell className="p-1.5">
                            <Input
                              value={unit.unit_identifier || ''}
                              onChange={(e) =>
                                handleUpdateUnit(unit.id, 'unit_identifier', e.target.value)
                              }
                              placeholder="Apto 101"
                              className="h-7 text-xs"
                              disabled={!canEdit}
                            />
                          </TableCell>

                          {/* Categoria */}
                          <TableCell className="p-1.5">
                            <Select
                              value={unit.category || categories[0] || 'Residencial'}
                              onValueChange={(val) => handleUpdateUnit(unit.id, 'category', val)}
                              disabled={!canEdit}
                            >
                              <SelectTrigger className="h-7 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {categories.map((cat) => (
                                  <SelectItem key={cat} value={cat} className="text-xs">
                                    <span className="flex items-center gap-2">
                                      <CategoryDot category={cat} />
                                      {cat}
                                    </span>
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>

                          {/* Tipologia */}
                          <TableCell className="p-1.5">
                            <Input
                              value={unit.typology || ''}
                              onChange={(e) =>
                                handleUpdateUnit(unit.id, 'typology', e.target.value)
                              }
                              placeholder="2 dorms / 45 m²"
                              className="h-7 text-xs"
                              disabled={!canEdit}
                            />
                          </TableCell>

                          {/* Área Privativa */}
                          <TableCell className="p-1.5 text-right">
                            <Input
                              type="number"
                              step="any"
                              value={unit.private_area || ''}
                              onChange={(e) =>
                                handleUpdateUnit(
                                  unit.id,
                                  'private_area',
                                  parseFloat(e.target.value) || 0,
                                )
                              }
                              placeholder="m²"
                              className="h-7 text-xs text-right font-mono"
                              disabled={!canEdit}
                            />
                          </TableCell>

                          {/* Preço de Tabela */}
                          <TableCell className="p-1.5 text-right">
                            <Input
                              type="number"
                              step="any"
                              value={unit.table_price || ''}
                              onChange={(e) =>
                                handleUpdateUnit(
                                  unit.id,
                                  'table_price',
                                  parseFloat(e.target.value) || 0,
                                )
                              }
                              placeholder="R$"
                              className="h-7 text-xs text-right font-mono font-medium"
                              disabled={!canEdit}
                            />
                          </TableCell>

                          {/* Preço Promocional */}
                          <TableCell className="p-1.5 text-right">
                            <Input
                              type="number"
                              step="any"
                              value={unit.promotional_price || ''}
                              onChange={(e) =>
                                handleUpdateUnit(
                                  unit.id,
                                  'promotional_price',
                                  parseFloat(e.target.value) || undefined,
                                )
                              }
                              placeholder="Opcional"
                              className="h-7 text-xs text-right font-mono text-amber-700 dark:text-amber-400"
                              disabled={!canEdit}
                            />
                          </TableCell>

                          {/* Preço Vendido */}
                          <TableCell className="p-1.5 text-right">
                            <Input
                              type="number"
                              step="any"
                              value={unit.sold_price || ''}
                              onChange={(e) =>
                                handleUpdateUnit(
                                  unit.id,
                                  'sold_price',
                                  parseFloat(e.target.value) || undefined,
                                )
                              }
                              placeholder="Opcional"
                              className="h-7 text-xs text-right font-mono text-emerald-700 dark:text-emerald-400 font-medium"
                              disabled={!canEdit}
                            />
                          </TableCell>

                          {/* Status */}
                          <TableCell className="p-1.5">
                            <Select
                              value={unit.status || 'disponivel'}
                              onValueChange={(val) => handleUpdateUnit(unit.id, 'status', val)}
                              disabled={!canEdit}
                            >
                              <SelectTrigger className="h-7 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="disponivel">Disponível</SelectItem>
                                <SelectItem value="vendida">Vendida</SelectItem>
                                <SelectItem value="reservada">Reservada</SelectItem>
                              </SelectContent>
                            </Select>
                          </TableCell>

                          {/* Ações */}
                          {canEdit && (
                            <TableCell className="p-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveUnit(unit.id)}
                                className="text-slate-400 hover:text-red-600 transition-colors p-1"
                                title="Remover unidade"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </TableCell>
                          )}
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>

              {/* Rodapé de salvamento */}
              {canEdit && (
                <div className="pt-2 flex flex-col md:flex-row md:items-center md:justify-between gap-2 shrink-0 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-xs text-slate-500">
                    Ao salvar, uma <strong>nova versão com data</strong> será arquivada no histórico
                    do empreendimento.
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onOpenChange(false)}
                      disabled={saving}
                    >
                      Fechar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleSaveVersion}
                      disabled={saving || units.length === 0}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5"
                    >
                      {saving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )}
                      Salvar Nova Versão da Tabela
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Conteúdo Aba 2: Histórico de Versões */}
          {activeTab === 'history' && (
            <div className="flex-1 flex flex-col md:flex-row gap-4 min-h-0 py-3 overflow-hidden">
              {/* Lista lateral de versões gravadas */}
              <div className="w-full md:w-72 border border-slate-200 dark:border-slate-800 rounded-lg p-2 overflow-y-auto shrink-0 space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 px-2 py-1">
                  Versões Arquivadas ({tables.length})
                </div>
                {tables.length === 0 ? (
                  <div className="text-xs text-slate-500 p-4 text-center">
                    Nenhuma versão gravada ainda.
                  </div>
                ) : (
                  tables.map((tbl) => (
                    <div
                      key={tbl.id}
                      onClick={() => setSelectedHistoricalTable(tbl)}
                      className={`p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                        selectedHistoricalTable?.id === tbl.id
                          ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 text-indigo-950 dark:text-indigo-100'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="font-semibold">{tbl.version_name}</div>
                      <div className="flex items-center gap-1.5 text-slate-500 text-[11px] mt-1">
                        <Calendar className="w-3 h-3" />
                        <span>Data ref: {formatDateBr(tbl.reference_date)}</span>
                      </div>
                      <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-slate-200/60 dark:border-slate-700/60 text-[10px] text-slate-500">
                        <span>
                          {tbl.units_count || (tbl.units_data ? tbl.units_data.length : 0)} unidades
                        </span>
                        <span className="uppercase">{tbl.source_type}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Detalhes da versão selecionada */}
              <div className="flex-1 border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col min-h-0 overflow-hidden">
                {selectedHistoricalTable ? (
                  <div className="flex-1 flex flex-col min-h-0 p-3">
                    <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {selectedHistoricalTable.version_name}
                        </h4>
                        <p className="text-xs text-slate-500">
                          Data de Referência: {formatDateBr(selectedHistoricalTable.reference_date)}{' '}
                          • Gravada em: {formatDateBr(selectedHistoricalTable.created)}
                          {selectedHistoricalTable.created_by_name
                            ? ` por ${selectedHistoricalTable.created_by_name}`
                            : ''}
                        </p>
                      </div>
                      {canEdit && onDeleteVersion && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            if (
                              confirm(
                                `Deseja excluir a versão "${selectedHistoricalTable.version_name}"?`,
                              )
                            ) {
                              await onDeleteVersion(selectedHistoricalTable.id)
                              setSelectedHistoricalTable(null)
                            }
                          }}
                          className="text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs h-7"
                        >
                          <Trash2 className="w-3.5 h-3.5 mr-1" />
                          Excluir Versão
                        </Button>
                      )}
                    </div>

                    <div className="flex-1 overflow-y-auto mt-2">
                      <Table>
                        <TableHeader className="bg-slate-50 dark:bg-slate-800 sticky top-0">
                          <TableRow>
                            <TableHead className="text-xs">Unidade</TableHead>
                            <TableHead className="text-xs">Categoria</TableHead>
                            <TableHead className="text-xs">Tipologia</TableHead>
                            <TableHead className="text-xs text-right">Área</TableHead>
                            <TableHead className="text-xs text-right">Tabela</TableHead>
                            <TableHead className="text-xs text-right">Promocional</TableHead>
                            <TableHead className="text-xs text-right">Vendido</TableHead>
                            <TableHead className="text-xs">Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(selectedHistoricalTable.units_data || []).map((u, i) => (
                            <TableRow key={i} className="text-xs">
                              <TableCell className="font-medium">
                                {u.unit_identifier || '-'}
                              </TableCell>
                              <TableCell>{u.category}</TableCell>
                              <TableCell>{u.typology || '-'}</TableCell>
                              <TableCell className="text-right">
                                {u.private_area ? `${u.private_area} m²` : '-'}
                              </TableCell>
                              <TableCell className="text-right font-medium">
                                {u.table_price ? formatCurrency(u.table_price) : '-'}
                              </TableCell>
                              <TableCell className="text-right text-amber-600">
                                {u.promotional_price ? formatCurrency(u.promotional_price) : '-'}
                              </TableCell>
                              <TableCell className="text-right text-emerald-600 font-medium">
                                {u.sold_price ? formatCurrency(u.sold_price) : '-'}
                              </TableCell>
                              <TableCell>{u.status || 'disponível'}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-500 p-8 text-center">
                    Selecione uma versão arquivada à esquerda para consultar a composição das
                    unidades naquela data.
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal de importação de arquivo Excel/CSV */}
      <SalesTableImportModal
        open={importModalOpen}
        onOpenChange={setImportModalOpen}
        onImportComplete={handleImportComplete}
        categories={categories}
      />
    </>
  )
}
