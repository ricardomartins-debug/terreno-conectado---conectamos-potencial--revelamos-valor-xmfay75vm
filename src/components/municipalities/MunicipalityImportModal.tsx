import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Loader2, FileSpreadsheet, CheckCircle2, AlertTriangle } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { formatCurrency } from '@/lib/formatters'
import { parseSpreadsheetFile } from '@/services/salesTableImportService'
import {
  buildMunicipalityPreview,
  detectMunicipalityHeaderRow,
  guessMunicipalityMapping,
  MCMV_FAIXA4_FALLBACK,
} from '@/services/municipalityImportParser'
import type { MunicipalityColumnMapping } from '@/services/municipalityImportParser'
import { importMunicipalities } from '@/services/municipalitiesService'
import type { MunicipalityImportSummary } from '@/services/municipalitiesService'

interface MunicipalityImportModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: () => void
}

/** Modal de importação da planilha de municípios (Tabela de Municípios/MCMV). */
export function MunicipalityImportModal({
  isOpen,
  onClose,
  onSuccess,
}: MunicipalityImportModalProps) {
  const [fileName, setFileName] = useState('')
  const [parsing, setParsing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [summary, setSummary] = useState<MunicipalityImportSummary | null>(null)
  const [grid, setGrid] = useState<string[][]>([])
  const [headerRowIndex, setHeaderRowIndex] = useState(0)
  const [mapping, setMapping] = useState<MunicipalityColumnMapping>({
    name: -1,
    uf: -1,
    population: -1,
    faixa2: -1,
    faixa3: -1,
    faixa4: -1,
  })
  const [preview, setPreview] = useState<ReturnType<typeof buildMunicipalityPreview> | null>(null)
  const gridRef = useRef<string[][]>([])

  const rebuildPreview = useCallback(
    (g: string[][], hIdx: number, map: MunicipalityColumnMapping) => {
      gridRef.current = g
      setPreview(buildMunicipalityPreview(g, hIdx, map))
    },
    [],
  )

  const reset = () => {
    setFileName('')
    setGrid([])
    setPreview(null)
    setSummary(null)
    setProgress(null)
    setMapping({ name: -1, uf: -1, population: -1, faixa2: -1, faixa3: -1, faixa4: -1 })
    setHeaderRowIndex(0)
  }

  // Prévia recalculada quando o mapeamento muda
  useEffect(() => {
    if (grid.length > 0 && mapping.name >= 0) {
      rebuildPreview(grid, headerRowIndex, mapping)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapping])

  const handleFile = async (file: File) => {
    setParsing(true)
    setSummary(null)
    try {
      const { rows } = await parseSpreadsheetFile(file)
      if (rows.length === 0) {
        toast({
          title: 'Planilha vazia',
          description: 'Nenhuma linha encontrada no arquivo.',
          variant: 'destructive',
        })
        return
      }
      const hIdx = detectMunicipalityHeaderRow(rows)
      const map = guessMunicipalityMapping(
        (rows[hIdx] || []).map((c) => String(c || '').trim()),
        hIdx,
        rows,
      )
      setFileName(file.name)
      setGrid(rows)
      setHeaderRowIndex(hIdx)
      setMapping(map)
      rebuildPreview(rows, hIdx, map)
      toast({
        title: 'Planilha carregada',
        description: `${rows.length} linhas lidas. Confira o mapeamento antes de importar.`,
      })
    } catch (err) {
      console.error(err)
      toast({
        title: 'Erro ao ler a planilha',
        description: 'Verifique se o arquivo é um XLSX ou CSV válido.',
        variant: 'destructive',
      })
    } finally {
      setParsing(false)
    }
  }

  const handleImport = async () => {
    if (!preview || preview.validRows.length === 0) return
    setImporting(true)
    setProgress({ done: 0, total: preview.validRows.length })
    try {
      const result = await importMunicipalities(preview.validRows, (done, total) =>
        setProgress({ done, total }),
      )
      setSummary(result)
      if (result.errors === 0) {
        toast({
          title: 'Importação concluída',
          description: `${result.created} municípios criados e ${result.updated} atualizados com os tetos MCMV da planilha.`,
        })
      } else {
        toast({
          title: 'Importação com pendências',
          description: `${result.errors} linha(s) com erro. Veja os detalhes no modal.`,
          variant: 'destructive',
        })
      }
      onSuccess()
    } catch (err) {
      console.error(err)
      toast({
        title: 'Falha na importação',
        description: 'Não foi possível concluir a importação. Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setImporting(false)
      setProgress(null)
    }
  }

  const columnOptions = (grid[headerRowIndex] || []).map((h, i) => ({
    idx: i,
    label: h && String(h).trim() ? String(h).trim() : `Coluna ${i + 1}`,
  }))

  const setField = (field: keyof MunicipalityColumnMapping, value: string) => {
    setMapping((prev) => ({ ...prev, [field]: parseInt(value, 10) }))
  }

  const fieldLabels: {
    field: keyof MunicipalityColumnMapping
    label: string
    required?: boolean
  }[] = [
    { field: 'name', label: 'Município', required: true },
    { field: 'uf', label: 'UF', required: true },
    { field: 'population', label: 'População' },
    { field: 'faixa2', label: 'Teto MCMV Faixas 1 e 2 (renda até R$ 5.000)' },
    { field: 'faixa3', label: 'Teto MCMV Faixa 3 (renda até R$ 9.600)' },
    { field: 'faixa4', label: 'Teto MCMV Faixa 4 (Classe Média)' },
  ]

  const sampleRows = preview?.rows.slice(0, 5) || []

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          reset()
          onClose()
        }
      }}
    >
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-600" />
            Importar Municípios
          </DialogTitle>
          <DialogDescription>
            Planilha oficial (TABELA MUNICÍPIOS). Colunas usadas: Município, UF, População e os
            tetos MCMV das Faixas 1/2, 3 e 4 (Classe Média). Se a planilha não trouxer a coluna da
            Faixa 4, é usado {formatCurrency(MCMV_FAIXA4_FALLBACK)}.
          </DialogDescription>
        </DialogHeader>

        {summary ? (
          <div className="space-y-3 py-2">
            <Alert variant={summary.errors > 0 ? 'destructive' : 'default'}>
              <CheckCircle2 className="h-4 w-4" />
              <AlertTitle>Importação finalizada</AlertTitle>
              <AlertDescription>
                {summary.created} criado(s), {summary.updated} atualizado(s), {summary.errors}{' '}
                erro(s) de {summary.total} linha(s).
              </AlertDescription>
            </Alert>
            {summary.errorDetails.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                {summary.errorDetails.map((d, i) => (
                  <div key={i} className="px-3 py-1.5 text-xs text-slate-600 flex gap-2">
                    <span className="font-semibold text-slate-500">Linha {d.row}:</span>
                    <span className="truncate">
                      {d.name} — {d.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : !preview ? (
          <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-xl py-10 cursor-pointer hover:border-blue-400 hover:bg-blue-50/40 transition-colors">
            {parsing ? (
              <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
            ) : (
              <FileSpreadsheet className="w-8 h-8 text-slate-400" />
            )}
            <span className="text-sm font-medium text-slate-700">
              {parsing ? 'Lendo planilha...' : 'Selecionar planilha XLSX ou CSV'}
            </span>
            <span className="text-xs text-slate-400">{fileName || 'TABELA MUNICÍPIOS'}</span>
            <input
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) handleFile(f)
                e.target.value = ''
              }}
            />
          </label>
        ) : (
          <div className="space-y-4 py-1">
            {/* Mapeamento de colunas */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {fieldLabels.map(({ field, label, required }) => (
                <div key={field} className="space-y-1">
                  <Label className="text-xs font-medium text-slate-700">
                    {label}
                    {required ? ' *' : ''}
                  </Label>
                  <Select value={String(mapping[field])} onValueChange={(v) => setField(field, v)}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="Coluna..." />
                    </SelectTrigger>
                    <SelectContent>
                      {columnOptions.map((c) => (
                        <SelectItem key={c.idx} value={String(c.idx)}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>

            {/* Prévia das primeiras linhas mapeadas */}
            <div className="rounded-lg border border-slate-200 overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="text-left px-2 py-1.5 font-medium">Município</th>
                    <th className="text-left px-2 py-1.5 font-medium">UF</th>
                    <th className="text-left px-2 py-1.5 font-medium">População</th>
                    <th className="text-left px-2 py-1.5 font-medium">Faixa 2</th>
                    <th className="text-left px-2 py-1.5 font-medium">Faixa 3</th>
                    <th className="text-left px-2 py-1.5 font-medium">Faixa 4</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sampleRows.map((row, i) => {
                    return (
                      <tr key={i}>
                        <td className="px-2 py-1 truncate max-w-[180px]">
                          {mapping.name >= 0 ? row[mapping.name] || '' : ''}
                        </td>
                        <td className="px-2 py-1">
                          {mapping.uf >= 0 ? row[mapping.uf] || '' : ''}
                        </td>
                        <td className="px-2 py-1">
                          {mapping.population >= 0 ? row[mapping.population] || '' : ''}
                        </td>
                        <td className="px-2 py-1">
                          {mapping.faixa2 >= 0 ? row[mapping.faixa2] || '' : ''}
                        </td>
                        <td className="px-2 py-1">
                          {mapping.faixa3 >= 0 ? row[mapping.faixa3] || '' : ''}
                        </td>
                        {mapping.faixa4 >= 0 ? (
                          <td className="px-2 py-1">{row[mapping.faixa4] || ''}</td>
                        ) : (
                          <td className="px-2 py-1 text-slate-400 italic">
                            {formatCurrency(MCMV_FAIXA4_FALLBACK)}
                          </td>
                        )}
                      </tr>
                    )
                  })}
                  {sampleRows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-2 py-3 text-center text-slate-400">
                        Nenhuma linha válida com o mapeamento atual.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span className="text-slate-700 font-medium">
                {preview.validRows.length} linha(s) prontas para importar
              </span>
              {preview.invalidCount > 0 && (
                <span className="flex items-center gap-1 text-amber-700">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {preview.invalidCount} linha(s) serão ignoradas (município/UF inválidos)
                </span>
              )}
            </div>

            {progress && (
              <div className="text-xs text-slate-500">
                Gravando... {progress.done}/{progress.total}
              </div>
            )}
          </div>
        )}

        <DialogFooter className="pt-2">
          <Button variant="outline" onClick={onClose} disabled={importing}>
            {summary ? 'Fechar' : 'Cancelar'}
          </Button>
          {!summary && preview && (
            <Button
              onClick={handleImport}
              disabled={importing || preview.validRows.length === 0}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              {importing ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
              Importar {preview.validRows.length} município(s)
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
