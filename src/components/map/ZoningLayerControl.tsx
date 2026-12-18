import React, { useState } from 'react'
import { Landmark, Eye, EyeOff, Loader2, PlayCircle } from 'lucide-react'
import { IPPUL_MAP_LAYERS, type IppulMapLayerId } from '@/lib/ippul'
import { zoningService } from '@/services/zoningService'

interface ZoningLayerControlProps {
  visible: boolean
  onToggleVisible: () => void
  layerId: IppulMapLayerId
  onSelectLayer: (id: IppulMapLayerId) => void
  /** Administradores podem consultar em lote os terrenos ainda sem consulta */
  canBackfill: boolean
}

interface BackfillTotals {
  ok: number
  parcial: number
  fora_cobertura: number
  erro: number
  invalidos: { land_id: string; motivo: string }[]
  erros: { land_id: string; erro: string }[]
  varios: string[]
  restantes: number
}

/** Liga/desliga a camada de zoneamento do IPPUL (desligada por padrão). */
export function ZoningLayerControl({
  visible,
  onToggleVisible,
  layerId,
  onSelectLayer,
  canBackfill,
}: ZoningLayerControlProps) {
  const [open, setOpen] = useState(false)
  const [running, setRunning] = useState(false)
  const [totals, setTotals] = useState<BackfillTotals | null>(null)
  const [failure, setFailure] = useState('')

  // Lotes de 5 terrenos até acabar (o servidor pausa 1 s entre terrenos)
  const runBackfill = async () => {
    setRunning(true)
    setFailure('')
    const acc: BackfillTotals = {
      ok: 0,
      parcial: 0,
      fora_cobertura: 0,
      erro: 0,
      invalidos: [],
      erros: [],
      varios: [],
      restantes: 0,
    }
    const skip: string[] = []
    try {
      for (let round = 0; round < 200; round++) {
        const res = await zoningService.backfill(5, skip)
        const rep = res.relatorio
        acc.ok += rep.ok
        acc.parcial += rep.parcial
        acc.fora_cobertura += rep.fora_cobertura
        acc.erro += rep.erro
        acc.invalidos.push(...rep.invalidos)
        acc.erros.push(...rep.erros)
        acc.varios = res.varios_poligonos
        acc.restantes = res.restantes
        // Inválidos e com erro não entram de novo nesta rodada
        skip.push(...rep.invalidos.map((i) => i.land_id), ...rep.erros.map((i) => i.land_id))
        setTotals({ ...acc })
        if (res.processados === 0 || res.restantes === 0) break
      }
    } catch (e: unknown) {
      setFailure((e as Error)?.message || 'Falha na consulta em lote.')
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="relative">
      <div className="flex items-center h-10 p-1 rounded-xl bg-brand-papel-light/95 backdrop-blur border border-brand-line shadow-md">
        <button
          type="button"
          onClick={onToggleVisible}
          className={`h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap border ${
            visible
              ? 'bg-brand-terracota/12 border-brand-terracota/40 text-brand-terracota'
              : 'bg-white/60 border-brand-line text-brand-grafite-muted hover:text-brand-grafite'
          }`}
          title={visible ? 'Ocultar zoneamento do IPPUL' : 'Exibir zoneamento do IPPUL (Londrina)'}
        >
          <Landmark className="w-3.5 h-3.5 text-brand-terracota" />
          <span className="hidden sm:inline">Zoneamento</span>
          {visible ? (
            <Eye className="w-3 h-3 text-brand-terracota" />
          ) : (
            <EyeOff className="w-3 h-3 text-brand-grafite-muted" />
          )}
        </button>
        {(visible || canBackfill) && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="h-8 px-2 ml-1 rounded-lg text-[11px] border bg-white/60 border-brand-line text-brand-grafite hover:bg-brand-papel"
            title="Opções do zoneamento"
          >
            ▾
          </button>
        )}
      </div>

      {open && (
        <div className="absolute top-12 right-0 z-[1100] w-72 p-2.5 rounded-xl bg-brand-papel-light/98 backdrop-blur border border-brand-line shadow-2xl text-xs text-brand-grafite space-y-2">
          <div className="font-semibold pb-1 border-b border-brand-line">Camada exibida</div>
          {IPPUL_MAP_LAYERS.map((l) => (
            <label key={l.id} className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="ippul-layer"
                checked={layerId === l.id}
                onChange={() => onSelectLayer(l.id)}
              />
              {l.label}
            </label>
          ))}
          <p className="text-[10px] text-brand-grafite-muted">
            Com a camada ligada, clique no mapa para ver a zona do ponto. Fonte: IPPUL / Prefeitura
            de Londrina.
          </p>

          {canBackfill && (
            <div className="pt-2 border-t border-brand-line space-y-1.5">
              <div className="font-semibold">Terrenos sem consulta (admin)</div>
              <p className="text-[10px] text-brand-grafite-muted">
                Consulta um terreno por vez, com pausa de 1 s. Só terrenos com um único polígono
                desenhado no mapa; os demais são listados para escolher na ficha.
              </p>
              <button
                type="button"
                onClick={runBackfill}
                disabled={running}
                className="h-7 px-2 rounded-md border border-brand-line bg-white hover:bg-brand-papel flex items-center gap-1.5 disabled:opacity-60"
              >
                {running ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PlayCircle className="w-3.5 h-3.5" />
                )}
                {running ? 'Consultando…' : 'Consultar em lote'}
              </button>
              {failure && <p className="text-red-700">{failure}</p>}
              {totals && (
                <div className="text-[11px] space-y-0.5">
                  <div>
                    ok {totals.ok} · parcial {totals.parcial} · fora da cobertura{' '}
                    {totals.fora_cobertura} · erro {totals.erro}
                  </div>
                  {totals.invalidos.length > 0 && (
                    <div>Polígono inválido: {totals.invalidos.length}</div>
                  )}
                  {totals.varios.length > 0 && (
                    <div>Com vários polígonos (escolher na ficha): {totals.varios.length}</div>
                  )}
                  {!running && <div>Pendentes: {totals.restantes}</div>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
