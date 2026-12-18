import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Landmark, RefreshCw, AlertTriangle, ExternalLink, Loader2 } from 'lucide-react'
import type { Geometry } from 'geojson'
import { Button } from '@/components/ui/button'
import { geoService } from '@/services/geoService'
import { loadGeoAttachmentsForLands } from '@/services/landGeoDocumentsService'
import {
  zoningService,
  currentValidQuery,
  formatSqm,
  formatQueryDate,
  ZONING_LAYER_LABELS,
  type LandZoningQuery,
  type ZoningPolygonRef,
} from '@/services/zoningService'

interface PolygonOption {
  key: string
  label: string
  ref: ZoningPolygonRef
}

const isPolygonal = (g: unknown): g is Geometry => {
  const t = (g as { type?: string } | null)?.type
  return t === 'Polygon' || t === 'MultiPolygon'
}

/** Polígonos do terreno: desenhados no mapa e de KMZ/KML anexados à ficha */
async function loadPolygonOptions(landId: string): Promise<PolygonOption[]> {
  const options: PolygonOption[] = []
  const features = await geoService.features.listByLand(landId).catch(() => [])
  for (const f of features) {
    const geom = typeof f.geometry === 'string' ? JSON.parse(f.geometry) : f.geometry
    if (!isPolygonal(geom)) continue
    const label = f.label || 'Área desenhada no mapa'
    options.push({
      key: `f:${f.id}`,
      label: `${label} (mapa)`,
      ref: { source: 'geo_feature', feature_id: f.id, label },
    })
  }
  const attachments = await loadGeoAttachmentsForLands([landId]).catch(() => [])
  for (const att of attachments) {
    att.features.forEach((f, idx) => {
      if (!isPolygonal(f.geometry)) return
      const label = `${att.fileName}${f.label ? ` — ${f.label}` : ''}`
      options.push({
        key: `a:${att.documentId}:${idx}`,
        label: `${label} (anexo)`,
        ref: {
          source: 'attachment',
          document_id: att.documentId,
          feature_index: idx,
          geometry: f.geometry,
          label,
        },
      })
    })
  }
  return options
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[11px] text-slate-700">
      {children}
    </span>
  )
}

/**
 * Card "Zoneamento (IPPUL)" da ficha do terreno. Mostra a consulta vigente
 * (zonas com % da área, macrozona, camadas especiais) e permite atualizar.
 * Nunca preenche lacuna: camada que falhou aparece como "Não foi possível
 * consultar"; sem polígono, pede o polígono.
 */
export function LandZoningCard({ landId, canQuery }: { landId: string; canQuery: boolean }) {
  const [queries, setQueries] = useState<LandZoningQuery[]>([])
  const [options, setOptions] = useState<PolygonOption[]>([])
  const [selectedKey, setSelectedKey] = useState('')
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [runError, setRunError] = useState('')

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const [list, opts] = await Promise.all([
        zoningService.listByLand(landId).catch(() => []),
        loadPolygonOptions(landId),
      ])
      setQueries(list)
      setOptions(opts)
      setSelectedKey((prev) => {
        if (prev && opts.some((o) => o.key === prev)) return prev
        // Pré-seleciona o polígono da última consulta; com um só, ele mesmo
        const last = list[0]
        const fromLast = last
          ? opts.find((o) =>
              o.ref.source === 'geo_feature'
                ? `f:${last.polygon_ref}` === o.key
                : `a:${last.polygon_ref.replace('#', ':')}` === o.key,
            )
          : undefined
        if (fromLast) return fromLast.key
        return opts.length === 1 ? opts[0].key : ''
      })
    } finally {
      setLoading(false)
    }
  }, [landId])

  useEffect(() => {
    void reload()
  }, [reload])

  const current = useMemo(() => currentValidQuery(queries), [queries])
  const latest = queries[0] || null
  const latestFailed = !!latest && latest.status === 'erro'
  const selected = options.find((o) => o.key === selectedKey) || null

  const runQuery = async () => {
    if (!selected) return
    setRunning(true)
    setRunError('')
    try {
      await zoningService.query(landId, selected.ref)
      await reload()
    } catch (e: unknown) {
      const msg =
        (e as { response?: { message?: string } })?.response?.message ||
        (e as Error)?.message ||
        'Falha ao consultar.'
      setRunError(msg)
    } finally {
      setRunning(false)
    }
  }

  const r = current?.result || null
  const errorLayers = new Set((r?.camadas_com_erro || []).map((c) => c.camada))
  const failedLabel = (key: string) =>
    errorLayers.has(key) ? <span className="text-amber-700">Não foi possível consultar</span> : null

  return (
    <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
          <Landmark className="w-3.5 h-3.5 text-blue-600" />
          Zoneamento (IPPUL)
        </h4>
        {canQuery && options.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1.5"
            onClick={runQuery}
            disabled={running || !selected}
            title={!selected ? 'Escolha o polígono do terreno' : undefined}
          >
            {running ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {current || latest ? 'Atualizar consulta' : 'Consultar'}
          </Button>
        )}
      </div>

      {loading ? (
        <p className="text-xs text-slate-500 flex items-center gap-1.5">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Carregando…
        </p>
      ) : options.length === 0 && !current ? (
        <p className="text-xs text-slate-500">
          Cadastre o polígono ou importe o KMZ para consultar.
        </p>
      ) : (
        <>
          {options.length > 1 && canQuery && (
            <div className="text-xs space-y-1">
              <label className="text-slate-500 block" htmlFor={`zoning-poly-${landId}`}>
                Polígono do terreno ({options.length} encontrados — escolha um; o sistema não junta
                polígonos):
              </label>
              <select
                id={`zoning-poly-${landId}`}
                className="w-full h-8 rounded-md border border-slate-200 bg-white px-2 text-xs"
                value={selectedKey}
                onChange={(e) => setSelectedKey(e.target.value)}
              >
                <option value="">Escolher…</option>
                {options.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {running && (
            <p className="text-xs text-slate-500 flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Consultando o IPPUL…
            </p>
          )}
          {runError && (
            <p className="text-xs text-red-700 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" /> {runError}
            </p>
          )}

          {latestFailed && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              {current
                ? `A consulta de ${formatQueryDate(latest.created)} falhou. Abaixo, a última consulta válida (${formatQueryDate(current.created)}), que pode estar desatualizada.`
                : 'Não foi possível consultar agora. Tente novamente mais tarde.'}
            </p>
          )}

          {!current && !latestFailed && options.length > 0 && !running && (
            <p className="text-xs text-slate-500">Ainda não consultado.</p>
          )}

          {current && r && (
            <div className="space-y-3 text-xs">
              {current.status === 'fora_cobertura' ? (
                <p className="font-semibold text-slate-700">
                  Fora da cobertura do IPPUL (Londrina).
                </p>
              ) : (
                <div>
                  <span className="text-slate-400 block mb-1">
                    Zoneamento 2024 — área do terreno {formatSqm(r.area_terreno_m2)}
                  </span>
                  {failedLabel('zoneamento') || (
                    <table className="w-full">
                      <tbody>
                        {r.zoneamento.map((z) => (
                          <tr
                            key={z.zona}
                            className={z.residual ? 'text-slate-400' : 'text-slate-800'}
                          >
                            <td className="py-0.5 pr-2 font-bold whitespace-nowrap">{z.zona}</td>
                            <td className="py-0.5 pr-2">
                              {z.descricao || 'Não informado'}
                              {z.residual && (
                                <span className="ml-1.5 text-[10px] px-1 rounded bg-slate-100 border border-slate-200">
                                  faixa residual
                                </span>
                              )}
                            </td>
                            <td className="py-0.5 pr-2 text-right whitespace-nowrap">
                              {formatSqm(z.area_m2)}
                            </td>
                            <td className="py-0.5 text-right font-semibold whitespace-nowrap">
                              {z.percentual.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              <div>
                <span className="text-slate-400 block mb-1">Macrozoneamento 2022</span>
                {failedLabel('macrozona') ||
                  (r.macrozona.length === 0 ? (
                    <span className="text-slate-500">Não informado</span>
                  ) : (
                    r.macrozona.map((m) => (
                      <div
                        key={m.sigla}
                        className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${m.residual ? 'text-slate-400' : 'text-slate-800'}`}
                      >
                        <span>
                          <strong>{m.sigla}</strong> · {m.nome || 'Não informado'} ·{' '}
                          {m.percentual.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%
                          {m.residual && ' (faixa residual)'}
                        </span>
                        {m.diretrizes_gerais_url && (
                          <a
                            href={m.diretrizes_gerais_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-700 hover:underline inline-flex items-center gap-0.5"
                          >
                            Diretrizes gerais <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {m.diretrizes_especificas_url && (
                          <a
                            href={m.diretrizes_especificas_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-700 hover:underline inline-flex items-center gap-0.5"
                          >
                            Diretrizes específicas <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    ))
                  ))}
              </div>

              {(r.aeis.length > 0 ||
                r.incentivo_regiao_central.length > 0 ||
                r.setores_especiais.length > 0 ||
                r.aeu_ds.length > 0 ||
                r.eixos_comerciais_aeu_ds.length > 0 ||
                r.eixos_expansao_industrial.length > 0) && (
                <div className="flex flex-wrap gap-1.5">
                  {r.aeis.map((a, i) => (
                    <Tag key={`aeis-${i}`}>
                      AEIS{a.lei ? ` · Lei ${a.lei}` : ''}
                      {a.anexo ? ` · Anexo ${a.anexo}` : ''}
                    </Tag>
                  ))}
                  {r.incentivo_regiao_central.map((z) => (
                    <Tag key={`irc-${z}`}>Incentivo Região Central · {z}</Tag>
                  ))}
                  {r.setores_especiais.map((s, i) => (
                    <Tag key={`se-${i}`}>
                      Setor Especial · {s.setor || 'Não informado'}
                      {s.quadra ? ` · quadra ${s.quadra}` : ''}
                      {s.lote ? ` · lote ${s.lote}` : ''}
                    </Tag>
                  ))}
                  {r.aeu_ds.map((z) => (
                    <Tag key={`aeu-${z}`}>AEU-DS · {z}</Tag>
                  ))}
                  {r.eixos_comerciais_aeu_ds.map((z) => (
                    <Tag key={`eca-${z}`}>Eixo Comercial AEU-DS · {z}</Tag>
                  ))}
                  {r.eixos_expansao_industrial.map((x, i) => (
                    <Tag key={`eei-${i}`}>
                      Eixo de Expansão Industrial · {x.zona || x.descricao || 'Não informado'}
                      {x.rodovia ? ` · ${x.rodovia}` : ''}
                    </Tag>
                  ))}
                </div>
              )}

              {r.camadas_com_erro.length > 0 && (
                <p className="text-amber-800">
                  Não foi possível consultar:{' '}
                  {r.camadas_com_erro
                    .map((c) => ZONING_LAYER_LABELS[c.camada] || c.camada)
                    .join(', ')}
                  .
                </p>
              )}
              {(r.avisos || []).map((a) => (
                <p key={a} className="text-slate-500">
                  {a}
                </p>
              ))}

              <div className="pt-2 border-t border-slate-100">
                <span className="text-slate-400 block">
                  Parâmetros urbanísticos (CA, TO, recuos…)
                </span>
                <span className="font-semibold text-amber-700">A CONFIRMAR — próxima fase</span>
              </div>

              <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                Polígono: {current.polygon_label || 'Não informado'}. Consultado no IPPUL em{' '}
                {formatQueryDate(current.created)}. Informativo — não substitui Consulta Prévia nem
                Certidão de Zoneamento da Prefeitura.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  )
}
