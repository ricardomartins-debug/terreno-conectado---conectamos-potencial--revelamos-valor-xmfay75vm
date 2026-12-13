import { useCallback, useEffect, useRef, useState } from 'react'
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
import { Loader2, MapPinned, Search, Upload, Database } from 'lucide-react'
import { formatCurrency } from '@/lib/formatters'
import { listMunicipalities, UF_LIST } from '@/services/municipalitiesService'
import type { MunicipalityRecord } from '@/services/municipalitiesService'
import { MunicipalityImportModal } from '@/components/municipalities/MunicipalityImportModal'
import { CleanInvalidMunicipalitiesButton } from '@/components/municipalities/CleanInvalidMunicipalitiesButton'
import { useAuth } from '@/contexts/AuthContext'

const PER_PAGE = 50

// Populações em faixas para o filtro (IBGE aproximado — apenas filtro de UI)
const POP_RANGES = [
  { label: 'Qualquer população', min: undefined, max: undefined },
  { label: 'Até 20 mil', min: undefined, max: 20000 },
  { label: '20 mil a 100 mil', min: 20000, max: 100000 },
  { label: '100 mil a 500 mil', min: 100000, max: 500000 },
  { label: '500 mil a 1 milhão', min: 500000, max: 1000000 },
  { label: 'Acima de 1 milhão', min: 1000000, max: undefined },
]

/** Área Municípios — base de dados do Brasil com teto MCMV por faixa. */
export function MunicipalitiesView() {
  const { role, isMaster } = useAuth()
  const isAdmin = role === 'admin' || isMaster

  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [uf, setUf] = useState('all')
  const [popRange, setPopRange] = useState('all')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<{ total: number; items: MunicipalityRecord[] }>({
    total: 0,
    items: [],
  })
  const [loading, setLoading] = useState(true)
  const [importOpen, setImportOpen] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const range = POP_RANGES[parseInt(popRange, 10)] || POP_RANGES[0]
      const data = await listMunicipalities({
        page,
        perPage: PER_PAGE,
        search,
        uf: uf === 'all' ? undefined : uf,
        popMin: range.min,
        popMax: range.max,
      })
      setResult({ total: data.total, items: data.items })
    } catch (err) {
      console.error('Falha ao carregar municípios:', err)
      setResult({ total: 0, items: [] })
    } finally {
      setLoading(false)
    }
  }, [page, search, uf, popRange])

  useEffect(() => {
    load()
  }, [load])

  // Debounce do campo de busca
  const handleSearchInput = (v: string) => {
    setSearchInput(v)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      setPage(1)
      setSearch(v)
    }, 350)
  }

  const totalPages = Math.max(1, Math.ceil(result.total / PER_PAGE))

  const handleImportSuccess = () => {
    setPage(1)
    load()
  }

  return (
    <div className="space-y-4">
      {/* Cabeçalho */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#1C1C1C] flex items-center gap-2">
            <MapPinned className="w-6 h-6 text-brand-terracota" />
            Municípios
          </h1>
          <p className="text-xs text-brand-grafite-muted mt-0.5">
            Base de municípios do Brasil com população e tetos MCMV por faixa, conforme a Tabela de
            Municípios oficial importada.
          </p>
        </div>
        {isAdmin && (
          <div className="flex flex-col sm:flex-row gap-2">
            <CleanInvalidMunicipalitiesButton onSuccess={handleImportSuccess} />
            <Button
              onClick={() => setImportOpen(true)}
              className="bg-[#1C1C1C] hover:bg-neutral-800 text-white font-semibold gap-2 shadow-2xs border border-neutral-800"
            >
              <Upload className="w-4 h-4 text-brand-terracota" />
              Importar Planilha
            </Button>
          </div>
        )}
      </div>

      {/* Filtros */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-brand-grafite-muted" />
          <Input
            value={searchInput}
            onChange={(e) => handleSearchInput(e.target.value)}
            placeholder="Buscar município por nome..."
            className="pl-9 h-9 bg-brand-surface border-brand-line text-[#1C1C1C]"
          />
        </div>
        <Select
          value={uf}
          onValueChange={(v) => {
            setUf(v)
            setPage(1)
          }}
        >
          <SelectTrigger className="w-full sm:w-[140px] h-9 bg-brand-surface border-brand-line text-[#1C1C1C]">
            <SelectValue placeholder="UF" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as UF</SelectItem>
            {UF_LIST.map((u) => (
              <SelectItem key={u} value={u}>
                {u}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={popRange}
          onValueChange={(v) => {
            setPopRange(v)
            setPage(1)
          }}
        >
          <SelectTrigger className="w-full sm:w-[190px] h-9 bg-brand-surface border-brand-line text-[#1C1C1C]">
            <SelectValue placeholder="População" />
          </SelectTrigger>
          <SelectContent>
            {POP_RANGES.map((r, i) => (
              <SelectItem key={i} value={String(i)}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Tabela */}
      <div className="rounded-xl border border-brand-line bg-brand-surface overflow-hidden shadow-2xs">
        <Table>
          <TableHeader>
            <TableRow className="bg-[#1C1C1C] border-b border-neutral-800 hover:bg-[#1C1C1C]">
              <TableHead className="text-xs font-semibold text-white">Município</TableHead>
              <TableHead className="text-xs font-semibold text-white w-[80px]">UF</TableHead>
              <TableHead className="text-xs font-semibold text-white text-right w-[130px]">
                População
              </TableHead>
              <TableHead className="text-xs font-semibold text-white text-right w-[140px]">
                Teto Faixa 2
              </TableHead>
              <TableHead className="text-xs font-semibold text-white text-right w-[140px]">
                Teto Faixa 3
              </TableHead>
              <TableHead className="text-xs font-semibold text-white text-right w-[140px]">
                Teto Faixa 4
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto" />
                </TableCell>
              </TableRow>
            ) : result.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center">
                  <div className="flex flex-col items-center gap-2 text-slate-400">
                    <Database className="w-8 h-8" />
                    <p className="text-sm font-medium">
                      {search || uf !== 'all' || popRange !== 'all'
                        ? 'Nenhum município encontrado com os filtros atuais.'
                        : 'Base vazia — importe a planilha de municípios para começar.'}
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              result.items.map((m) => (
                <TableRow key={m.id} className="hover:bg-slate-50/60">
                  <TableCell className="text-sm font-medium text-slate-800">{m.name}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="text-[11px] font-semibold">
                      {m.uf}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-slate-600 text-right tabular-nums">
                    {m.population > 0 ? m.population.toLocaleString('pt-BR') : '—'}
                  </TableCell>
                  <TableCell className="text-sm text-slate-600 text-right tabular-nums">
                    {m.mcmv_faixa2_limit > 0 ? formatCurrency(m.mcmv_faixa2_limit) : '—'}
                  </TableCell>
                  <TableCell className="text-sm text-slate-600 text-right tabular-nums">
                    {m.mcmv_faixa3_limit > 0 ? formatCurrency(m.mcmv_faixa3_limit) : '—'}
                  </TableCell>
                  <TableCell className="text-sm text-slate-600 text-right tabular-nums">
                    {m.mcmv_faixa4_limit > 0 ? formatCurrency(m.mcmv_faixa4_limit) : '—'}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Paginação */}
      {result.total > PER_PAGE && (
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>
            {result.total.toLocaleString('pt-BR')} município(s) — página {page} de {totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Anterior
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Próxima
            </Button>
          </div>
        </div>
      )}

      {/* Modal de importação (somente Admin) */}
      {isAdmin && (
        <MunicipalityImportModal
          isOpen={importOpen}
          onClose={() => setImportOpen(false)}
          onSuccess={handleImportSuccess}
        />
      )}
    </div>
  )
}
