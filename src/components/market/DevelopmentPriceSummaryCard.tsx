import { TrendingUp, Home, Tag, Hash, Ruler, Landmark, AlertTriangle } from 'lucide-react'
import type { DevelopmentPriceSummary } from '@/services/developmentService'
import type { McmvClassification } from '@/lib/mcmvFaixa'
import { formatCurrency, formatCurrencyCompact } from '@/lib/formatters'
import { TABLE_VALIDITY_DAYS } from '@/lib/salesTableValidity'
import { formatMcmvVigencia } from '@/components/market/McmvFaixaBadge'

/** Enquadramento MCMV pelo preço médio (tetos da Tabela de Municípios). */
export interface McmvInfo {
  /** "Londrina/PR" */
  municipalityLabel: string
  /** null quando o município não foi encontrado na base importada */
  classification: McmvClassification | null
  loading?: boolean
  /** última tabela com mais de 90 dias: sem enquadramento */
  stale?: boolean
}

interface DevelopmentPriceSummaryCardProps {
  summary: DevelopmentPriceSummary | null
  hasTables: boolean
  mcmv?: McmvInfo | null
}

function McmvRow({ mcmv }: { mcmv: McmvInfo }) {
  const c = mcmv.classification
  let text: string
  if (mcmv.stale)
    text = `sem enquadramento — a última tabela tem mais de ${TABLE_VALIDITY_DAYS} dias.`
  else if (mcmv.loading) text = `Buscando tetos MCMV de ${mcmv.municipalityLabel}…`
  else if (!c)
    text = `Sem tetos MCMV para ${mcmv.municipalityLabel} — importe a Tabela de Municípios.`
  else if (c.faixa === 'Acima do MCMV')
    text = `Acima do MCMV: preço médio ${formatCurrency(c.precoMedio)} acima do teto da Faixa 4 em ${mcmv.municipalityLabel}.`
  else
    text = `${c.faixa}: preço médio ${formatCurrency(c.precoMedio)} ≤ teto ${formatCurrency(c.teto)} em ${mcmv.municipalityLabel}${c.porVoto28 ? ' (Voto CCFGTS 28/2026)' : ''}.`
  if (c && !mcmv.stale && !mcmv.loading && c.mudancaPrevista) {
    const m = c.mudancaPrevista
    text += ` A partir de ${formatMcmvVigencia(m.vigencia)} (Voto 28/2026): ${
      m.faixa === 'Acima do MCMV' ? 'acima do teto' : `${m.faixa}, teto ${formatCurrency(m.teto)}`
    }.`
  }
  return (
    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
      <Landmark className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
      <span className="font-semibold text-slate-700 dark:text-slate-300">Enquadramento MCMV</span>
      <span>• {text}</span>
    </div>
  )
}

/**
 * Resumo de valores do empreendimento (última tabela de preço/estoque),
 * exibido no topo da Tabela de Vendas. Médias ponderadas pelas unidades,
 * mesmo cálculo da Análise de Mercado (computeDevelopmentPriceSummary).
 * Tabela com mais de 90 dias aparece como histórico, fora dos cálculos.
 */
export function DevelopmentPriceSummaryCard({
  summary,
  hasTables,
  mcmv,
}: DevelopmentPriceSummaryCardProps) {
  // Sem tabela alguma: aviso simples
  if (!hasTables) {
    return (
      <div className="shrink-0 rounded-lg border border-amber-300/60 dark:border-amber-700/60 bg-amber-50/60 dark:bg-amber-950/30 px-4 py-2.5 flex items-center gap-2">
        <Tag className="w-4 h-4 text-amber-600 shrink-0" />
        <span className="text-xs text-amber-800 dark:text-amber-300">
          Sem tabela de preços — cadastre a primeira versão para ver os valores médios.
        </span>
      </div>
    )
  }

  // Tabela existe, mas nenhuma unidade com preço válido
  if (!summary || summary.tableCount === 0) {
    return (
      <div className="shrink-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 px-4 py-2.5 flex items-center gap-2">
        <Tag className="w-4 h-4 text-slate-400 shrink-0" />
        <span className="text-xs text-slate-600 dark:text-slate-400">
          Sem tabela — nenhuma unidade com preço na versão vigente.
        </span>
      </div>
    )
  }

  const hasSold = summary.soldCount > 0

  return (
    <div className="shrink-0 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-gradient-to-r from-indigo-50/80 to-slate-50 dark:from-indigo-950/30 dark:to-slate-900/60 p-3">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5">
          <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
            Resumo de Valores
          </span>
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Versão vigente: {summary.latestTable?.version_name || '—'} (ref.{' '}
          {summary.latestTable?.reference_date || '—'}) • {summary.unitCount} unidade(s)
        </span>
      </div>

      {summary.isStale && (
        <div className="mb-2 flex items-center gap-1.5 rounded-md border border-amber-300/70 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            Tabela vencida
            {summary.tableAgeDays !== null ? ` (${summary.tableAgeDays} dias)` : ' (sem data)'}:
            valores só como histórico. Fica fora das médias de mercado e do enquadramento MCMV até
            chegar uma tabela com no máximo {TABLE_VALIDITY_DAYS} dias.
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {/* Valor médio de tabela */}
        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2">
          <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
            <Home className="w-3 h-3" />
            Valor Médio Tabela
          </div>
          <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
            {formatCurrency(summary.tableAvg)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            de {summary.tableCount} unidade(s)
          </div>
        </div>

        {/* R$/m² médio */}
        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2">
          <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
            <Ruler className="w-3 h-3" />
            R$/m² Médio
          </div>
          <div className="text-sm font-bold text-indigo-700 dark:text-indigo-300 mt-0.5">
            {summary.tableAvgSqm > 0
              ? `${summary.tableAvgSqm.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}/m²`
              : '—'}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            de {summary.tableSqmCount} unidade(s) com área
          </div>
        </div>

        {/* Faixa mín–máx */}
        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2">
          <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
            <Hash className="w-3 h-3" />
            Faixa de Tabela
          </div>
          <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
            {formatCurrencyCompact(summary.tableMin)} – {formatCurrencyCompact(summary.tableMax)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            mínimo – máximo • {summary.tableCount} unidade(s)
          </div>
        </div>

        {/* Média de vendido (só quando há unidades vendidas) */}
        {hasSold ? (
          <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-2">
            <div className="flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 uppercase tracking-wide">
              <TrendingUp className="w-3 h-3" />
              Média Vendido
            </div>
            <div className="text-sm font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
              {formatCurrency(summary.soldAvg)}
            </div>
            <div className="text-[10px] text-emerald-600/80 dark:text-emerald-500/80 mt-0.5">
              {summary.soldAvgSqm > 0 ? `${formatCurrencyCompact(summary.soldAvgSqm)}/m² • ` : ''}
              de {summary.soldCount} unidade(s)
            </div>
          </div>
        ) : (
          <div className="rounded-lg bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 px-3 py-2 opacity-60">
            <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide">
              Média Vendido
            </div>
            <div className="text-xs text-slate-400 mt-1">Sem unidades vendidas</div>
          </div>
        )}
      </div>

      {mcmv && <McmvRow mcmv={mcmv} />}
    </div>
  )
}
