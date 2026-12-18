import React, { useState, useEffect } from 'react'
import type {
  Land,
  Stage,
  LandDocument,
  LandHistory,
  LandProposal,
  LandTask,
  OwnerItem,
  PartnerItem,
} from '@/types/crm'
import {
  documentsService,
  historyService,
  proposalsService,
  tasksService,
  landsService,
} from '@/services/crmService'
import {
  formatCurrency,
  formatArea,
  formatDateBr,
  formatDateTimeBr,
  safeJsonParse,
} from '@/lib/formatters'
import { LandDocumentsTab } from './LandDocumentsTab'
import { LandProposalsTab } from './LandProposalsTab'
import { LandHistoryTab } from './LandHistoryTab'
import { LandEmailHistoryTab } from './LandEmailHistoryTab'
import { LandTasksTab } from './LandTasksTab'
import { LandVisualizationTab } from './visualization/LandVisualizationTab'
import { LandZoningCard } from './LandZoningCard'
import { Wand2 } from 'lucide-react'
import { LandAgendaSection } from '@/components/agenda/LandAgendaSection'
import { useAuth } from '@/contexts/AuthContext'
import { useToast } from '@/hooks/use-toast'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Building2,
  MapPin,
  DollarSign,
  User,
  Handshake,
  Compass,
  FileText,
  Clock,
  CalendarCheck2,
  HandCoins,
  Edit,
  Archive,
  ExternalLink,
  AlertCircle,
  MessageSquare,
  Mail,
} from 'lucide-react'

interface LandDetailsSheetProps {
  land: Land | null
  isOpen: boolean
  onClose: () => void
  onEdit: (land: Land) => void
  onRefreshBoard: () => Promise<void>
  stages: Stage[]
  onSendEmail?: (land: Land) => void
  onNavigateToSettings?: () => void
}

// Sub-componente para comentários rápidos de parceiros e equipe no histórico
function PartnerQuickComment({
  landId,
  onCommentAdded,
}: {
  landId: string
  onCommentAdded: () => Promise<void>
}) {
  const { user } = useAuth()
  const { toast } = useToast()
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!comment.trim()) return
    setSending(true)
    try {
      await historyService.addNote(
        landId,
        `[Comentário do Parceiro]: ${comment.trim()}`,
        user?.name || 'Parceiro',
      )
      toast({ title: 'Comentário registrado' })
      setComment('')
      await onCommentAdded()
    } catch {
      toast({ variant: 'destructive', title: 'Erro ao enviar comentário' })
    } finally {
      setSending(false)
    }
  }

  return (
    <form
      onSubmit={handleSend}
      className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2"
    >
      <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
        <MessageSquare className="w-3.5 h-3.5 text-blue-600" /> Adicionar Comentário / Devolutiva
        sobre a Área
      </span>
      <div className="flex gap-2">
        <input
          type="text"
          placeholder="Escreva sua análise, interesse ou observação..."
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          className="flex-1 h-8 px-3 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        <Button
          type="submit"
          size="sm"
          disabled={sending || !comment.trim()}
          className="h-8 text-xs bg-brand-terracota hover:bg-brand-terracota-hover text-white shadow-2xs"
        >
          {sending ? 'Enviando...' : 'Comentar'}
        </Button>
      </div>
    </form>
  )
}

export function LandDetailsSheet({
  land,
  isOpen,
  onClose,
  onEdit,
  onRefreshBoard,
  stages,
  onSendEmail,
  onNavigateToSettings,
}: LandDetailsSheetProps) {
  const { user, isPartner, canEdit, canViewSensitiveDocs } = useAuth()
  const { toast } = useToast()

  const [activeTab, setActiveTab] = useState('overview')
  const [documents, setDocuments] = useState<LandDocument[]>([])
  const [history, setHistory] = useState<LandHistory[]>([])
  const [proposals, setProposals] = useState<LandProposal[]>([])
  const [tasks, setTasks] = useState<LandTask[]>([])
  const [loadingExtras, setLoadingExtras] = useState(false)

  // Carregar dados vinculados respeitando o perfil
  const loadExtras = async () => {
    if (!land) return
    setLoadingExtras(true)
    try {
      if (isPartner) {
        // Parceiro não lista propostas financeiras nem tarefas internas da equipe
        try {
          const [docsData, histData] = await Promise.all([
            documentsService.listByLand(land.id),
            historyService.listByLand(land.id),
          ])
          setDocuments(docsData)
          setHistory(histData)
        } catch (err: any) {
          // Se o backend recusar com erro de acesso
          if (err?.status === 403 || err?.status === 404) {
            toast({
              variant: 'destructive',
              title: 'Acesso negado',
              description: 'Você não tem permissão para visualizar este terreno ou seus anexos.',
            })
            onClose()
            return
          }
          setDocuments([])
          setHistory([])
        }
        setProposals([])
        setTasks([])
      } else {
        const [docsData, histData, propData, taskData] = await Promise.all([
          documentsService.listByLand(land.id),
          historyService.listByLand(land.id),
          proposalsService.listByLand(land.id),
          tasksService.list(`land_id = "${land.id}"`),
        ])
        setDocuments(docsData)
        setHistory(histData)
        setProposals(propData)
        setTasks(taskData)
      }
    } catch (e) {
      console.error(e)
    } finally {
      setLoadingExtras(false)
    }
  }

  useEffect(() => {
    if (isOpen && land) {
      loadExtras()
    }
  }, [isOpen, land])

  if (!land) return null

  const currentStage = stages.find((s) => s.id === land.stage_id)
  const ownersList = safeJsonParse<OwnerItem[]>(land.owners_data, [])
  const partnersList = safeJsonParse<PartnerItem[]>(land.partners_data, [])
  const categoriesList = safeJsonParse<string[]>(land.product_categories, [])
  const tiersList = safeJsonParse<string[]>(land.product_tiers, [])

  const handleArchive = async () => {
    const isArchived = Boolean(land.is_archived)
    if (!confirm(isArchived ? 'Deseja desarquivar este terreno?' : 'Deseja arquivar este terreno?'))
      return
    try {
      await landsService.archive(land.id, user?.name || 'Ricardo Martins', !isArchived)
      toast({
        title: isArchived ? 'Terreno desarquivado' : 'Terreno arquivado com sucesso',
      })
      await onRefreshBoard()
      onClose()
    } catch {
      toast({ variant: 'destructive', title: 'Erro ao arquivar' })
    }
  }

  return (
    <Sheet open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-2xl md:max-w-3xl lg:max-w-4xl p-0 flex flex-col bg-white overflow-hidden"
      >
        {/* Top Header com Identificação e Ações */}
        <SheetHeader className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/70">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="font-mono text-xs font-bold text-blue-700 bg-blue-100 px-2 py-0.5 rounded border border-blue-200">
                  {land.code}
                </span>
                {currentStage && (
                  <Badge
                    variant="outline"
                    className="text-xs font-semibold"
                    style={{
                      borderColor: currentStage.color,
                      color: currentStage.color,
                    }}
                  >
                    {currentStage.name}
                  </Badge>
                )}
                {land.has_pending_documents && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                    <AlertCircle className="w-3 h-3 text-amber-600" />
                    Pendência Documental
                  </span>
                )}
              </div>
              <SheetTitle className="text-xl font-bold text-slate-900 leading-snug">
                {land.name}
              </SheetTitle>
              <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-1">
                <MapPin className="w-3.5 h-3.5 text-slate-400" />
                <span>
                  {land.address ? `${land.address}, ${land.address_number || 's/n'} — ` : ''}
                  {land.neighborhood ? `${land.neighborhood}, ` : ''}
                  {land.city}/{land.state}
                </span>
                {land.maps_url && (
                  <a
                    href={land.maps_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline flex items-center gap-0.5 ml-2"
                  >
                    <ExternalLink className="w-3 h-3" /> Ver no Mapa
                  </a>
                )}
              </div>
            </div>

            {/* Botões de Ação Rápida */}
            <div className="flex items-center gap-2">
              {canEdit &&
                (user?.role === 'admin' || user?.role === 'gestor') &&
                !isPartner &&
                onSendEmail && (
                  <Button
                    size="sm"
                    onClick={() => onSendEmail(land)}
                    className="h-8 text-xs gap-1.5 bg-blue-700 hover:bg-blue-800 text-white shadow-xs font-semibold"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Enviar por e-mail
                  </Button>
                )}
              {canEdit && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onEdit(land)}
                  className="h-8 text-xs gap-1.5 text-slate-700 border-slate-300 hover:bg-slate-100"
                >
                  <Edit className="w-3.5 h-3.5 text-blue-600" />
                  Editar
                </Button>
              )}
              {canEdit && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleArchive}
                  className="h-8 text-xs gap-1 text-slate-500 hover:text-amber-700"
                  title="Arquivar/Desarquivar"
                >
                  <Archive className="w-3.5 h-3.5" />
                  {land.is_archived ? 'Desarquivar' : 'Arquivar'}
                </Button>
              )}
            </div>
          </div>
        </SheetHeader>

        {/* Abas da Ficha do Terreno */}
        <Tabs
          value={activeTab}
          onValueChange={setActiveTab}
          className="flex-1 flex flex-col overflow-hidden"
        >
          <div className="px-4 border-b border-slate-200 bg-white overflow-x-auto">
            <TabsList className="bg-transparent h-11 p-0 gap-1 justify-start">
              <TabsTrigger
                value="overview"
                className="data-[state=active]:bg-slate-100 text-xs font-semibold gap-1.5 h-8"
              >
                <Building2 className="w-3.5 h-3.5" /> Visão Geral
              </TabsTrigger>
              <TabsTrigger
                value="documents"
                className="data-[state=active]:bg-slate-100 text-xs font-semibold gap-1.5 h-8"
              >
                <FileText className="w-3.5 h-3.5" /> Anexos ({documents.length})
              </TabsTrigger>
              {!isPartner && (
                <TabsTrigger
                  value="proposals"
                  className="data-[state=active]:bg-slate-100 text-xs font-semibold gap-1.5 h-8"
                >
                  <HandCoins className="w-3.5 h-3.5" /> Propostas ({proposals.length})
                </TabsTrigger>
              )}
              {!isPartner && (
                <TabsTrigger
                  value="tasks"
                  className="data-[state=active]:bg-slate-100 text-xs font-semibold gap-1.5 h-8"
                >
                  <CalendarCheck2 className="w-3.5 h-3.5" /> Tarefas ({tasks.length})
                </TabsTrigger>
              )}
              <TabsTrigger
                value="history"
                className="data-[state=active]:bg-slate-100 text-xs font-semibold gap-1.5 h-8"
              >
                <Clock className="w-3.5 h-3.5" /> Histórico ({history.length})
              </TabsTrigger>
              {!isPartner && (
                <TabsTrigger
                  value="emails"
                  className="data-[state=active]:bg-slate-100 text-xs font-semibold gap-1.5 h-8 text-blue-700"
                >
                  <Mail className="w-3.5 h-3.5" /> Envios de E-mail
                </TabsTrigger>
              )}
              {!isPartner && (
                <TabsTrigger
                  value="visualization"
                  className="data-[state=active]:bg-slate-100 text-xs font-semibold gap-1.5 h-8"
                >
                  <Wand2 className="w-3.5 h-3.5" /> Visualização
                </TabsTrigger>
              )}
            </TabsList>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
            {/* ABA 1: VISÃO GERAL */}
            <TabsContent value="overview" className="mt-0 space-y-6">
              {/* Cards de Métricas Principais */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
                  <span className="text-[11px] font-medium text-slate-500 block">Área Total:</span>
                  <span className="text-base font-bold text-slate-900">
                    {formatArea(land.total_area)}
                  </span>
                  {land.usable_area && (
                    <span className="text-[10px] text-slate-500 block mt-0.5">
                      Aprov.: {formatArea(land.usable_area)}
                    </span>
                  )}
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
                  <span className="text-[11px] font-medium text-slate-500 block">
                    Valor Pretendido:
                  </span>
                  <span className="text-base font-bold text-slate-900">
                    {formatCurrency(land.total_price)}
                  </span>
                  {land.is_estimated_price && (
                    <span className="text-[10px] text-amber-600 block mt-0.5 font-medium">
                      * Estimativa
                    </span>
                  )}
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
                  <span className="text-[11px] font-medium text-slate-500 block">Valor do m²:</span>
                  <span className="text-base font-bold text-blue-700">
                    {land.sqm_price ? `${formatCurrency(land.sqm_price)}/m²` : '—'}
                  </span>
                  {land.regional_sqm_price && (
                    <span className="text-[10px] text-slate-500 block mt-0.5">
                      Região: {formatCurrency(land.regional_sqm_price)}/m²
                    </span>
                  )}
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
                  <span className="text-[11px] font-medium text-slate-500 block">
                    Valor Referência:
                  </span>
                  <span className="text-base font-bold text-slate-900">
                    {formatCurrency(land.reference_price)}
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
                    {land.regional_price_source || 'Pesquisa regional'}
                  </span>
                </div>
              </div>

              {/* Seção de Comentário para Parceiro */}
              {isPartner && <PartnerQuickComment landId={land.id} onCommentAdded={loadExtras} />}

              {/* Informações da Área e Documentação */}
              <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-blue-600" />
                  Características Físicas e Cartorárias
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-slate-400 block">Matrícula(s):</span>
                    <span className="font-semibold text-slate-800">
                      {land.registry_numbers || 'Não informada'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Inscrição IPTU:</span>
                    <span className="font-semibold text-slate-800">
                      {land.tax_id_iptu || 'Não informada'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Qtd. Lotes/Glebas:</span>
                    <span className="font-semibold text-slate-800">{land.lots_count || '1'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Topografia:</span>
                    <span className="font-semibold text-slate-800">
                      {land.topography || 'Não avaliada'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Formato:</span>
                    <span className="font-semibold text-slate-800">
                      {land.terrain_shape || 'Não informado'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Situação Documental:</span>
                    <span className="font-semibold text-slate-800">
                      {land.documentation_status || 'Em verificação'}
                    </span>
                  </div>
                </div>
                {land.area_features && (
                  <div className="pt-2 border-t border-slate-100 text-xs">
                    <span className="text-slate-400 block mb-0.5">Particularidades da Área:</span>
                    <p className="text-slate-700 leading-relaxed">{land.area_features}</p>
                  </div>
                )}
              </div>

              {/* Zoneamento e Parâmetros Urbanísticos */}
              <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5 text-blue-600" />
                  Zoneamento e Potencial Construtivo
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-slate-400 block">Zoneamento:</span>
                    <span className="font-bold text-blue-700">{land.zoning || 'Não definido'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">C.A. (Aproveitamento):</span>
                    <span className="font-semibold text-slate-800">
                      {land.utilization_coefficient || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Taxa de Ocupação:</span>
                    <span className="font-semibold text-slate-800">
                      {land.occupancy_rate ? `${land.occupancy_rate}%` : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Taxa Permeabilidade:</span>
                    <span className="font-semibold text-slate-800">
                      {land.permeability_rate ? `${land.permeability_rate}%` : '—'}
                    </span>
                  </div>
                </div>
                {land.estimated_building_potential && (
                  <div className="pt-2 border-t border-slate-100 text-xs">
                    <span className="text-slate-400 block mb-0.5">
                      Potencial Construtivo Estimado:
                    </span>
                    <p className="font-medium text-slate-800">
                      {land.estimated_building_potential}
                    </p>
                  </div>
                )}
                {land.environmental_restrictions && (
                  <div className="text-xs">
                    <span className="text-slate-400 block mb-0.5">Restrições Ambientais:</span>
                    <p className="text-slate-700">{land.environmental_restrictions}</p>
                  </div>
                )}
              </div>

              {/* Zoneamento oficial (IPPUL / Londrina) pelo polígono do terreno */}
              <LandZoningCard landId={land.id} canQuery={canEdit && !isPartner} />

              {/* Proprietários Cadastrados (Protegido: Parceiro NÃO vê CPF/CNPJ nem contatos sensíveis) */}
              <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-blue-600" />
                  {isPartner
                    ? 'Origem da Titularidade / Terrenistas'
                    : `Proprietários / Terrenistas (${ownersList.length})`}
                </h4>
                {ownersList.length === 0 ? (
                  <p className="text-xs text-slate-500">Nenhum proprietário detalhado.</p>
                ) : (
                  <div className="space-y-2">
                    {ownersList.map((owner, idx) => {
                      // Se for parceiro, oculta CPF/CNPJ, telefone, whatsapp e email
                      return (
                        <div
                          key={idx}
                          className="p-3 bg-slate-50 rounded-lg border border-slate-200/70 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-900">{owner.name}</span>
                            {owner.share_percent !== undefined && !isPartner && (
                              <span className="text-[11px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-100">
                                Participação: {owner.share_percent}%
                              </span>
                            )}
                          </div>
                          {!isPartner ? (
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600 text-[11px] pt-1">
                              {owner.document_id && canViewSensitiveDocs && (
                                <span>Doc: {owner.document_id}</span>
                              )}
                              {owner.phone && <span>Tel: {owner.phone}</span>}
                              {owner.whatsapp && <span>Whats: {owner.whatsapp}</span>}
                              {owner.email && <span>Email: {owner.email}</span>}
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-400 italic pt-0.5">
                              Dados documentais e de contato direto sob gestão exclusiva da SOMA
                              Inteligência Imobiliária.
                            </p>
                          )}
                          {owner.preferences && !isPartner && (
                            <p className="text-slate-600 italic text-[11px] pt-1 border-t border-slate-200/50">
                              Preferências: {owner.preferences}
                            </p>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Parceiros Cadastrados */}
              {land.has_partner && (
                <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                    <Handshake className="w-3.5 h-3.5 text-indigo-600" />
                    Parceiros Envolvidos ({partnersList.length})
                  </h4>
                  {partnersList.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Marcado com parceiro, mas sem registro detalhado.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {partnersList.map((p, idx) => (
                        <div
                          key={idx}
                          className="p-3 bg-indigo-50/50 rounded-lg border border-indigo-100 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-indigo-950">{p.partner_name}</span>
                            {p.share_percent !== undefined && (
                              <span className="text-[11px] font-semibold text-indigo-700 bg-white px-2 py-0.5 rounded border border-indigo-200">
                                {p.share_percent}% individual
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600 text-[11px]">
                            {p.contact_name && <span>Contato: {p.contact_name}</span>}
                            {p.partner_type && <span>Tipo: {p.partner_type}</span>}
                            {p.phone && <span>Tel: {p.phone}</span>}
                            {p.email && <span>Email: {p.email}</span>}
                          </div>
                          {p.commercial_terms && (
                            <p className="text-slate-600 text-[11px] pt-1">
                              Condições: {p.commercial_terms}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Próximas Ações e Pendências */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
                <h4 className="font-bold text-slate-800 uppercase tracking-wide">
                  Próxima Ação & Pendências
                </h4>
                {land.next_action && (
                  <div>
                    <span className="text-slate-500 block">Próxima Ação:</span>
                    <span className="font-semibold text-slate-900">{land.next_action}</span>
                    {land.return_date && (
                      <span className="text-slate-500 block mt-0.5">
                        Retorno previsto: {formatDateBr(land.return_date)}
                      </span>
                    )}
                  </div>
                )}
                {land.pending_issues && (
                  <div className="pt-2 border-t border-slate-200">
                    <span className="text-amber-700 font-semibold block">Pendências Ativas:</span>
                    <p className="text-slate-700">{land.pending_issues}</p>
                  </div>
                )}
              </div>

              {/* Agenda do terreno (Google Calendar do usuário conectado) */}
              {!isPartner && (
                <div className="p-4 bg-white border border-slate-200 rounded-xl">
                  <LandAgendaSection land={{ id: land.id, code: land.code, name: land.name }} />
                </div>
              )}
            </TabsContent>

            {/* ABA 2: ANEXOS E DOCUMENTOS REAIS */}
            <TabsContent value="documents" className="mt-0">
              <LandDocumentsTab
                landId={land.id}
                landName={land.name}
                documents={documents}
                onRefresh={loadExtras}
              />
            </TabsContent>

            {/* ABA 3: PROPOSTAS E NEGOCIAÇÃO (Apenas Equipe Interna) */}
            {!isPartner && (
              <TabsContent value="proposals" className="mt-0">
                <LandProposalsTab landId={land.id} proposals={proposals} onRefresh={loadExtras} />
              </TabsContent>
            )}

            {/* ABA 4: TAREFAS E AGENDA (Apenas Equipe Interna) */}
            {!isPartner && (
              <TabsContent value="tasks" className="mt-0">
                <LandTasksTab
                  landId={land.id}
                  landCodeName={`${land.code} - ${land.name}`}
                  tasks={tasks}
                  onRefresh={loadExtras}
                />
              </TabsContent>
            )}

            {/* ABA 5: HISTÓRICO E AUDITORIA */}
            <TabsContent value="history" className="mt-0">
              <LandHistoryTab landId={land.id} history={history} onRefresh={loadExtras} />
            </TabsContent>

            {/* ABA 6: HISTÓRICO DE E-MAILS (Apenas Equipe Interna) */}
            {!isPartner && (
              <TabsContent value="emails" className="mt-0">
                <LandEmailHistoryTab
                  landId={land.id}
                  canSendEmail={(user?.role === 'admin' || user?.role === 'gestor') && !isPartner}
                  onOpenSendModal={onSendEmail ? () => onSendEmail(land) : undefined}
                />
              </TabsContent>
            )}

            {/* ABA 7: KIT DE VISUALIZAÇÃO DO TERRENO (Apenas Equipe Interna) */}
            {!isPartner && (
              <TabsContent value="visualization" className="mt-0">
                <LandVisualizationTab land={land} />
              </TabsContent>
            )}
          </div>
        </Tabs>
      </SheetContent>
    </Sheet>
  )
}
