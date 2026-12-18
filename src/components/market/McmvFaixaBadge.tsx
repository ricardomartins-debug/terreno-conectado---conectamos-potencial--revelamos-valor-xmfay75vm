import type { McmvClassification } from '@/lib/mcmvFaixa'
import { formatCurrency } from '@/lib/formatters'

/** "2027-01-01" → "01/01/2027" */
export function formatMcmvVigencia(iso: string): string {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

const STYLES: Record<McmvClassification['faixa'], string> = {
  'Faixa 2':
    'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  'Faixa 3':
    'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
  'Faixa 4':
    'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800',
  'Acima do MCMV':
    'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
}

/** Selo do enquadramento MCMV (pelo preço médio de tabela). */
export function McmvFaixaBadge({ classification }: { classification: McmvClassification }) {
  const { faixa, teto, precoMedio, porVoto28, mudancaPrevista } = classification
  const base =
    faixa === 'Acima do MCMV'
      ? `Preço médio ${formatCurrency(precoMedio)} acima do teto da Faixa 4 do município`
      : `Preço médio ${formatCurrency(precoMedio)} ≤ teto ${formatCurrency(teto)} (${
          porVoto28 ? 'Voto CCFGTS 28/2026' : 'Tabela de Municípios'
        })`
  const mudaFaixa = !!mudancaPrevista && mudancaPrevista.faixa !== faixa
  const title = mudancaPrevista
    ? `${base}. A partir de ${formatMcmvVigencia(mudancaPrevista.vigencia)} (Voto 28/2026): ${
        mudancaPrevista.faixa === 'Acima do MCMV'
          ? 'acima do teto'
          : `${mudancaPrevista.faixa}, teto ${formatCurrency(mudancaPrevista.teto)}`
      }.`
    : base
  return (
    <span
      title={title}
      className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${STYLES[faixa]}`}
    >
      MCMV {faixa === 'Acima do MCMV' ? 'acima do teto' : faixa}
      {mudaFaixa && (
        <span className="ml-1 font-normal opacity-80">
          → {mudancaPrevista!.faixa === 'Acima do MCMV' ? 'acima' : mudancaPrevista!.faixa} em{' '}
          {mudancaPrevista!.vigencia.slice(0, 4)}
        </span>
      )}
    </span>
  )
}
